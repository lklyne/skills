// Post-processing with the r183+ RenderPipeline API.
//
// Pre-r183 used `new PostProcessing(renderer)`. That class is renamed:
//   ❌ new PostProcessing(renderer)
//   ✅ new RenderPipeline(renderer)
//
// Pattern: build a `pass()` of the scene, get the output texture, compose
// effects (bloom, etc.) into an outputNode, render via `renderPipeline.render()`.

import * as THREE from 'three/webgpu'
import { pass, mrt, output, emissive } from 'three/tsl'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'

export async function createPostProcessing(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGPURenderer({ canvas })
  await renderer.init()

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(60, canvas.width / canvas.height, 0.1, 100)
  camera.position.set(0, 0, 6)

  // Demo geometry with an emissive material so bloom has something to bloom.
  const material = new THREE.MeshStandardNodeMaterial()
  material.colorNode = new THREE.Color('#222')
  material.emissiveNode = new THREE.Color('#ff5577')
  scene.add(new THREE.Mesh(new THREE.TorusKnotGeometry(1, 0.3, 200, 32), material))

  // Build the pipeline.
  const renderPipeline = new THREE.RenderPipeline(renderer)

  const scenePass = pass(scene, camera)
  // Optional MRT — request emissive in a separate texture so bloom acts on it only.
  scenePass.setMRT(
    mrt({
      output,
      emissive,
    }),
  )

  const colorOut = scenePass.getTextureNode('output')
  const emissiveOut = scenePass.getTextureNode('emissive')

  const bloomPass = bloom(emissiveOut, 0.8, 0.4, 0.1)

  renderPipeline.outputNode = colorOut.add(bloomPass)

  function loop() {
    renderPipeline.render()
    requestAnimationFrame(loop)
  }
  loop()

  return { renderer, renderPipeline, scene, camera }
}
