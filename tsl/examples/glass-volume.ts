// Physically-motivated IBL volume refraction in TSL.
// This is the "real" glass — same algorithm shape that Three.js uses
// internally for `MeshPhysicalMaterial.transmission`, ported to TSL where
// you can read and modify it.
//
// Pair with:
//   - examples/glass-refraction.ts → cheap stylized "refraction by UV offset",
//     good for art-directed looks and vertex-displacement demos.
//   - this file → physically-motivated, supports thickness, IOR, attenuation
//     (Beer-Lambert absorption for tinted glass), per-channel IOR for
//     dispersion, and roughness-driven anisotropic blur.
//
// Algorithm overview:
//   1. Refract the view vector through the surface (Snell — `tslRefract`).
//   2. Multiply by thickness × model scale → world-space exit point.
//   3. Project that exit point through view+projection → screen UV.
//   4. Sample the already-rendered scene at that UV.
//   5. Apply Beer-Lambert attenuation along the transmission ray.
//   6. Repeat with N samples, perturbing the normal by roughness for blur.
//   7. Use slightly different IOR per RGB channel for chromatic aberration.
//
// Adapted from a tsl-glass-c experiment. Trimmed: no leva, no debug
// visualizations, no distortion noise, no grain modulation.

import * as THREE from 'three/webgpu'
import {
  Fn,
  Loop,
  vec2,
  vec3,
  vec4,
  float,
  abs,
  add,
  sub,
  pow,
  max,
  min,
  clamp,
  log,
  exp,
  mix,
  dot,
  cross,
  length,
  normalize,
  positionLocal,
  positionWorld,
  normalLocal,
  normalWorld,
  cameraPosition,
  cameraViewMatrix,
  cameraProjectionMatrix,
  modelWorldMatrix,
  viewportUV,
  viewportSharedTexture,
  refract as tslRefract,
  uniform,
  rand,
} from 'three/tsl'
import type Node from 'three/src/nodes/core/Node.js'

export async function createGlassVolume(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGPURenderer({ canvas })
  await renderer.init()

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(40, canvas.width / canvas.height, 0.1, 100)
  camera.position.set(0, 0, 2.5)

  // Something behind the glass to refract.
  const back = new THREE.Mesh(
    new THREE.BoxGeometry(0.5, 0.5, 0.5),
    new THREE.MeshBasicNodeMaterial({ color: 0xff3344 }),
  )
  back.position.set(0, 0, -1.5)
  scene.add(back)
  const checker = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 10, 10, 10),
    new THREE.MeshBasicNodeMaterial({ color: 0x222244, wireframe: true }),
  )
  checker.position.z = -2
  scene.add(checker)

  scene.add(new THREE.AmbientLight(0xffffff, 1.0))

  // --- Glass parameters ---------------------------------------------------
  const uIor = uniform(1.5)
  const uThickness = uniform(0.5)
  const uRoughness = uniform(0.1)
  const uChromaticAberration = uniform(0.05)
  const uAttenuationDistance = uniform(2.0)
  const uAttenuationColor = uniform(new THREE.Color('#ffffff'))      // 1,1,1 = no tint
  const uSamples = uniform(10)
  const uBlurRadius = uniform(0.05)
  const uAnisotropicBlur = uniform(0.1)

  // --- Helper functions ---------------------------------------------------

  // Stronger blur when the IOR is far from 1 (more bending = more spread).
  const applyIorToRoughness = Fn(([roughness, ior]: [Node, Node]) => {
    return roughness.mul(clamp(ior.mul(2.0).sub(2.0), 0.0, 1.0))
  })

  // Volume transmission ray (Snell). Returns a world-space displacement to
  // add to the entry position to get the exit position.
  const getVolumeTransmissionRay = Fn(
    ([n, v, thickness, ior, modelMatrix]: [Node, Node, Node, Node, Node]) => {
      const refractionVector = tslRefract(v.negate(), normalize(n), float(1.0).div(ior))

      // Read model scale out of the world matrix columns.
      const wx = vec3(modelMatrix.mul(vec4(1, 0, 0, 0)).xyz)
      const wy = vec3(modelMatrix.mul(vec4(0, 1, 0, 0)).xyz)
      const wz = vec3(modelMatrix.mul(vec4(0, 0, 1, 0)).xyz)
      const modelScale = vec3(length(wx), length(wy), length(wz))

      return normalize(refractionVector).mul(thickness).mul(modelScale)
    },
  )

  // Beer-Lambert: light passing through a medium loses energy with distance.
  // Setting attenuationColor < (1,1,1) tints the glass.
  const applyVolumeAttenuation = Fn(
    ([radiance, distance, attenuationColor, attenuationDistance]: [Node, Node, Node, Node]) => {
      const k = log(attenuationColor).negate().div(attenuationDistance)
      const transmittance = exp(k.negate().mul(distance))
      return transmittance.mul(radiance)
    },
  )

  // Single screen-space sample with roughness blur.
  const getTransmissionSample = Fn(
    ([fragCoord, roughness, ior, sampleOffset]: [Node, Node, Node, Node]) => {
      const blur = applyIorToRoughness(roughness, ior).mul(uBlurRadius)
      const uv = vec2(
        clamp(fragCoord.x.add(sampleOffset.x.mul(blur)), 0.0, 1.0),
        clamp(fragCoord.y.add(sampleOffset.y.mul(blur)), 0.0, 1.0),
      )
      return viewportSharedTexture(uv)
    },
  )

  // The full IBL volume refraction lookup for one channel.
  const getIBLVolumeRefraction = Fn(
    ([n, v, roughness, position, modelMatrix, viewMatrix, projMatrix, ior, thickness, attenuationColor, attenuationDistance, sampleOffset]: Node[]) => {
      const ray = getVolumeTransmissionRay(n, v, thickness, ior, modelMatrix)
      const exitWorld = position.add(ray)

      // World → clip → NDC → 0..1 UV.
      const clip = projMatrix.mul(viewMatrix.mul(vec4(exitWorld, 1.0)))
      const ndcXY = clip.xy.div(clip.w)
      const refractUV = ndcXY.add(1.0).div(2.0)
      const clamped = vec2(clamp(refractUV.x, 0.0, 1.0), clamp(refractUV.y, 0.0, 1.0))
      // Behind the camera → fall back to viewportUV.
      const sampleUV = clip.w.lessThan(0.0).select(viewportUV, clamped)

      const lit = getTransmissionSample(sampleUV, roughness, ior, sampleOffset)
      const attenuated = applyVolumeAttenuation(
        lit.rgb,
        length(ray),
        attenuationColor,
        attenuationDistance,
      )
      return vec4(attenuated, lit.a)
    },
  )

  // --- Main color node ----------------------------------------------------
  const material = new THREE.MeshPhysicalNodeMaterial()
  material.transparent = true
  material.depthWrite = false
  material.side = THREE.FrontSide

  material.colorNode = Fn(() => {
    const pos = positionWorld
    const v = normalize(cameraPosition.sub(pos))
    const n = normalize(normalWorld)

    const transmission = vec3(0).toVar()
    // Multiply thickness by roughness for "smear" — matches the Three.js model.
    const thicknessSmear = uThickness.mul(max(pow(uRoughness, 0.33), uAnisotropicBlur))

    Loop({ end: uSamples }, ({ i }: { i: any }) => {
      const idx = float(i)

      // Roughness perturbation of normal (random vec scaled by roughness²).
      const r = rand(viewportUV.add(idx))
      const rndVec = vec3(
        rand(viewportUV.add(idx).mul(1.7)).sub(0.5),
        rand(viewportUV.add(idx).mul(2.3)).sub(0.5),
        rand(viewportUV.add(idx).mul(3.1)).sub(0.5),
      )
      const sampleNorm = normalize(
        n.add(uRoughness.mul(uRoughness).mul(2.0).mul(normalize(rndVec)).mul(pow(r, 0.33))),
      )

      // Vary thickness across samples for soft transmission.
      const sampleThickness = uThickness.add(thicknessSmear.mul(idx).div(uSamples))

      // Per-channel IOR = chromatic aberration (dispersion).
      const iorR = uIor
      const iorG = uIor.mul(float(1.0).add(uChromaticAberration))
      const iorB = uIor.mul(float(1.0).add(uChromaticAberration.mul(2.0)))

      // Random sample offset for the screen-space blur.
      const offset = vec2(
        rand(viewportUV.add(idx).mul(5.7)).sub(0.5).mul(2.0),
        rand(viewportUV.add(idx).mul(7.3)).sub(0.5).mul(2.0),
      )

      const args = [sampleNorm, v, uRoughness, pos, modelWorldMatrix, cameraViewMatrix, cameraProjectionMatrix] as Node[]
      transmission.r.addAssign(getIBLVolumeRefraction(...args, iorR, sampleThickness, uAttenuationColor, uAttenuationDistance, offset).r)
      transmission.g.addAssign(getIBLVolumeRefraction(...args, iorG, sampleThickness, uAttenuationColor, uAttenuationDistance, offset).g)
      transmission.b.addAssign(getIBLVolumeRefraction(...args, iorB, sampleThickness, uAttenuationColor, uAttenuationDistance, offset).b)
    })

    return transmission.div(uSamples)
  })()

  const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.6, 64, 64), material)
  scene.add(sphere)

  function loop() {
    sphere.rotation.y += 0.005
    renderer.render(scene, camera)
    requestAnimationFrame(loop)
  }
  loop()

  return {
    renderer,
    scene,
    camera,
    uniforms: {
      uIor, uThickness, uRoughness, uChromaticAberration,
      uAttenuationDistance, uAttenuationColor, uSamples,
    },
  }
}

// Notes:
// - `tslRefract(v, n, eta)` is Snell's law: refracts vector `v` through
//   surface normal `n` with refraction ratio `eta = n1/n2`. Returns a
//   zero-length vec3 in cases of total internal reflection.
// - `viewportSharedTexture(uv)` reads the already-rendered scene back-buffer.
//   Means transparent objects sampling it must render *after* opaque scene
//   content — set `depthWrite = false` and rely on default render order, or
//   use `renderOrder = 999`.
// - The Three.js `MeshPhysicalMaterial.transmission` does this same algorithm
//   in compiled GLSL; reading this TSL version is the easiest way to
//   understand what it's doing under the hood.
// - Set `uAttenuationColor` to e.g. `'#ff8800'` to get an orange-tinted glass
//   (Beer-Lambert means farther-traveled rays come out more tinted).
