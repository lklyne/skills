// Screen-space refraction with chromatic aberration via `viewportSharedTexture`.
// Two TSL patterns worth studying:
//
//   1. **Vertex displacement with recomputed normals.** When you push verts
//      with `positionNode`, the original `normalLocal` no longer matches the
//      surface. Sample two tangent neighbors, compute the cross product of
//      the displaced offsets, pass through a `varying` to the fragment.
//
//   2. **Manual refraction via `viewportSharedTexture`.** Rather than using
//      `material.backdropNode` (single-sample refraction), sample the scene
//      texture multiple times at slightly offset UVs per channel for a
//      chromatic-aberration effect. `viewportSharedTexture` gives you the
//      already-rendered scene as a texture node.
//
// Adapted from a glass experiment. Trimmed: no leva, no environment map,
// minimal lighting, fixed parameters.

import * as THREE from 'three/webgpu'
import {
  Fn,
  vec3,
  vec4,
  float,
  abs,
  add,
  sub,
  cross,
  dot,
  pow,
  max,
  mix,
  normalize,
  positionLocal,
  positionWorld,
  normalLocal,
  normalWorld,
  cameraPosition,
  viewportUV,
  viewportSharedTexture,
  varying,
  transformNormalToView,
  uniform,
  rand,
} from 'three/tsl'
import { mx_noise_float } from 'three/tsl'

const LIGHT = [10, 10, 10] as const

export async function createGlass(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGPURenderer({ canvas })
  await renderer.init()

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(50, canvas.width / canvas.height, 0.1, 100)
  camera.position.set(0, 0, 4)

  // Background sphere — gives the refraction something to bend.
  const bg = new THREE.MeshBasicNodeMaterial()
  bg.colorNode = Fn(() => {
    const t = positionLocal.y.mul(0.5).add(0.5)
    return mix(vec3(0.01, 0.22, 0.98), vec3(0.36, 0.68, 1.0), t)
  })()
  bg.side = THREE.BackSide
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 16, 16), bg))

  scene.add(new THREE.AmbientLight(0xffffff, 2.5))
  const dir = new THREE.DirectionalLight(0xffffff, 5.0)
  dir.position.set(...LIGHT)
  scene.add(dir)

  const uTime = uniform(0)

  // --- Glass material -----------------------------------------------------
  const material = new THREE.MeshStandardNodeMaterial()
  material.transparent = true
  material.depthWrite = false

  // Carry the displaced normal from vertex to fragment.
  const vNormal = varying(vec3(), 'vNormal')

  // Local displacement: noise along the position.
  const displace = Fn(([p, t]: [any, any]) => {
    const n = mx_noise_float(p.add(t.mul(1.1))).mul(0.15)
    return p.add(n)
  })

  // Pick a vector perpendicular to normalLocal — used to sample tangent neighbors.
  const orthogonal = Fn(() => {
    return abs(normalLocal.x).greaterThan(abs(normalLocal.z)).select(
      normalize(vec3(normalLocal.y.negate(), normalLocal.x, 0)),
      normalize(vec3(0, normalLocal.z.negate(), normalLocal.y)),
    )
  })

  material.positionNode = Fn(() => {
    const p = positionLocal
    const eps = float(0.001)
    const tangent = orthogonal()
    const bitangent = normalize(cross(normalLocal, tangent))

    const center = displace(p, uTime)
    const nbT = displace(p.add(tangent.mul(eps)), uTime)
    const nbB = displace(p.add(bitangent.mul(eps)), uTime)

    // Normal of the displaced surface = cross of tangent/bitangent offsets.
    let n = normalize(cross(nbT.sub(center), nbB.sub(center)))
    // Flip if the recomputed normal points inward.
    n = n.dot(normalLocal).lessThan(0).select(n.negate(), n)
    vNormal.assign(n)

    return center
  })()

  material.normalNode = Fn(() => transformNormalToView(vNormal))()

  // --- Color: chromatic-aberrated refraction ------------------------------
  const fresnel = Fn(([viewDir, n, power]: [any, any, any]) => {
    const c = abs(dot(viewDir, n))
    return pow(sub(1.0, c), power)
  })

  material.colorNode = Fn(() => {
    const ABSORPTION = 0.1
    const REFRACT = 0.25
    const SHININESS = 100.0
    const SAMPLES = 8
    const NOISE = 0.015

    // Drive UV offset by the world-space normal (cheap fake refraction).
    const nUV = normalWorld.xy.mul(sub(1.0, normalWorld.z.mul(0.85))).add(0.05)

    const acc = vec3(0).toVar()
    for (let i = 0; i < SAMPLES; i++) {
      const noise = rand(viewportUV).mul(NOISE)
      const slide = float(i).div(SAMPLES).mul(0.18).add(noise)

      // Slightly different offset per channel = chromatic aberration.
      const uvR = viewportUV.sub(nUV.mul(slide.mul(1.0).add(REFRACT)).mul(ABSORPTION))
      const uvG = viewportUV.sub(nUV.mul(slide.mul(2.5).add(REFRACT)).mul(ABSORPTION))
      const uvB = viewportUV.sub(nUV.mul(slide.mul(4.0).add(REFRACT)).mul(ABSORPTION))

      const r = viewportSharedTexture(uvR).r
      const g = viewportSharedTexture(uvG).g
      const b = viewportSharedTexture(uvB).b
      acc.assign(acc.add(vec3(r, g, b)))
    }
    acc.assign(acc.div(SAMPLES))

    // Phong-ish highlights on top of the refracted color.
    const lightVec = vec3(...LIGHT)
    const viewVec = normalize(cameraPosition.sub(positionWorld))
    const halfVec = normalize(viewVec.add(lightVec))
    const ndotl = max(0, dot(normalWorld, lightVec))
    const ndoth = dot(normalWorld, halfVec)
    const spec = pow(ndoth.mul(ndoth), SHININESS)
    const f = fresnel(viewVec, normalize(normalWorld), 5.0)

    return acc.add(spec.add(ndotl).mul(0.01).add(f))
  })()

  const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1.5, 64), material)
  scene.add(mesh)

  function loop() {
    uTime.value = performance.now() * 0.0005
    mesh.rotation.y += 0.003
    renderer.render(scene, camera)
    requestAnimationFrame(loop)
  }
  loop()

  return { renderer, scene, camera }
}

// Notes:
// - `viewportSharedTexture(uv)` requires the scene to have been rendered
//   already; it samples the shared back-buffer. Works in standard render
//   pipelines automatically.
// - For simpler refraction, `material.backdropNode = viewportSharedTexture(...)`
//   does the screen-space sampling without needing your own colorNode.
//   The custom colorNode here is only needed for chromatic aberration.
// - For physically-motivated glass (proper Snell refraction, thickness,
//   Beer-Lambert attenuation, dispersion), see `glass-volume.ts`. This file
//   is the cheap art-directed version; that file is the "real" version.
// - `varying(vec3(), 'name')` in the vertex stage gets interpolated to the
//   fragment stage. Use it whenever positionNode/normalNode dependencies
//   need to flow forward.
