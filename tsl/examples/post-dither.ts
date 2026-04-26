// Custom post-processing pass: ordered dithering with a Bayer matrix.
//
// Demonstrates building your *own* full-screen effect (vs. dropping in the
// prebuilt bloom node like `post-processing.ts`). Useful for stylized looks
// (retro, halftone, posterize, custom toon). Uses the r183+ `RenderPipeline`
// API — the older `PostProcessing` class is renamed.
//
// Pipeline:
//   pass(scene, camera) → texture node → custom Fn(uv) → outputNode
//
// Adapted from a dither experiment. Trimmed: no leva, 4×4 Bayer (instead of
// 8×8), grayscale-only, white-noise dither variant removed.

import * as THREE from 'three/webgpu'
import {
  Fn,
  If,
  pass,
  mrt,
  output,
  screenSize,
  screenUV,
  uniform,
  float,
  vec2,
  vec3,
  vec4,
  dot,
  step,
  mix,
  color,
} from 'three/tsl'

export async function createDither(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGPURenderer({ canvas })
  await renderer.init()

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(40, canvas.width / canvas.height, 0.1, 100)
  camera.position.set(2, 2, 4)
  camera.lookAt(0, 0, 0)

  scene.add(new THREE.AmbientLight(0xffffff, 1.5))
  const sun = new THREE.DirectionalLight(0xffffff, 5)
  sun.position.set(5, 5, 5)
  scene.add(sun)

  // A demo object with some shading for dither to bite into.
  const matBase = new THREE.MeshStandardNodeMaterial()
  matBase.colorNode = color(0xff3344)
  matBase.roughnessNode = float(0.85)
  matBase.metalnessNode = float(0.4)
  scene.add(new THREE.Mesh(new THREE.TorusKnotGeometry(1, 0.3, 200, 32), matBase))

  // --- Dither effect -------------------------------------------------------
  const uPixelSize = uniform(2)             // chunkiness in pixels
  const uBias = uniform(0.5)                // shifts the dither threshold
  const uFg = uniform(new THREE.Color('#ffffff'))
  const uBg = uniform(new THREE.Color('#000000'))

  // 4×4 Bayer threshold lookup. Compile-time constant matrix; the runtime
  // selection uses nested If on (x mod 4, y mod 4).
  const BAYER_4: number[][] = [
    [0,  8,  2, 10],
    [12, 4, 14,  6],
    [3, 11,  1,  9],
    [15, 7, 13,  5],
  ]

  const bayer = Fn(([coord]: [any]) => {
    const x = coord.x.floor().toInt().mod(4)
    const y = coord.y.floor().toInt().mod(4)
    const result = float(0).toVar()
    for (let i = 0; i < 4; i++) {
      If(y.equal(i), () => {
        for (let j = 0; j < 4; j++) {
          If(x.equal(j), () => {
            result.assign(BAYER_4[i][j] / 16.0)
          })
        }
      })
    }
    return result
  })

  const luminance = Fn(([c]: [any]) => dot(c, vec3(0.2126, 0.7152, 0.0722)))

  const ditherPass = Fn(({ tex, uv }: { tex: any; uv: any }) => {
    // Snap UV to pixel grid (chunky-pixel effect).
    const cell = uPixelSize.div(screenSize)
    const snappedUV = cell.mul(uv.div(cell).floor())

    const sceneColor = tex.sample(snappedUV)
    const screenCoord = snappedUV.mul(screenSize).floor()

    const threshold = bayer(screenCoord).sub(uBias)
    const lum = luminance(sceneColor.rgb)
    const lit = step(0.5, lum.add(threshold))      // 0 or 1

    return vec4(mix(uBg, uFg, lit), 1.0)
  })

  // --- Pipeline ------------------------------------------------------------
  const pipeline = new THREE.RenderPipeline(renderer)
  const scenePass = pass(scene, camera)
  scenePass.setMRT(mrt({ output }))
  const sceneTex = scenePass.getTextureNode('output')

  pipeline.outputNode = ditherPass({ tex: sceneTex, uv: screenUV })

  function loop() {
    pipeline.render()
    requestAnimationFrame(loop)
  }
  loop()

  return { renderer, pipeline, scene, camera, uniforms: { uPixelSize, uBias, uFg, uBg } }
}

// Notes:
// - `pass(scene, camera)` runs a render pass and exposes its outputs as
//   texture nodes. `getTextureNode('output')` is the color buffer; `'depth'`,
//   `'emissive'`, etc. require setMRT to enable the corresponding attachments.
// - `tex.sample(uv)` reads a texture node at a UV. For a screen-space pass,
//   pass `screenUV` (or a snapped version, as above).
// - Mutate the uniforms (`uPixelSize.value = 4`, `uFg.value.set('#0f0')`)
//   from outside without rebuilding the pipeline — the node graph is fixed,
//   uniform values are not.
