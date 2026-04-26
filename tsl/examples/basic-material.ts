// Minimal TSL material — vanilla Three.js (no R3F).
// MeshStandardNodeMaterial with a few TSL slots driven by uniforms and time.
//
// Run context: WebGPU renderer required. `await renderer.init()` before rendering.

import * as THREE from 'three/webgpu'
import {
  uniform,
  uv,
  texture,
  time,
  positionLocal,
  normalLocal,
  mx_noise_float,
  mix,
  color,
} from 'three/tsl'

export async function createScene(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGPURenderer({ canvas })
  await renderer.init()

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(50, canvas.width / canvas.height, 0.1, 100)
  camera.position.set(0, 0, 4)

  scene.add(new THREE.AmbientLight(0xffffff, 0.4))
  const dir = new THREE.DirectionalLight(0xffffff, 1.2)
  dir.position.set(2, 3, 2)
  scene.add(dir)

  // Optional texture — pass `null` when running without one
  const map: THREE.Texture | null = null

  const material = new THREE.MeshStandardNodeMaterial()

  // Uniforms — values mutable from outside the graph
  const uColorA = uniform(new THREE.Color('#1166ff'))
  const uColorB = uniform(new THREE.Color('#ff7733'))
  const uNoiseScale = uniform(2.0)

  // Color: blend two colors based on animated noise.
  const noise = mx_noise_float(positionLocal.mul(uNoiseScale).add(time.mul(0.3)))
  const blended = mix(uColorA, uColorB, noise.mul(0.5).add(0.5))
  material.colorNode = map ? texture(map, uv()).mul(blended) : blended

  // Roughness: scalar uniform.
  material.roughnessNode = uniform(0.45)

  // Vertex displacement: push along the normal by the noise field.
  const displaced = positionLocal.add(normalLocal.mul(noise.mul(0.08)))
  material.positionNode = displaced

  // Subtle emissive rim — color tied to the same blend.
  material.emissiveNode = color(0x000000).mul(blended).mul(0.0)

  const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 32), material)
  scene.add(mesh)

  function loop() {
    mesh.rotation.y += 0.005
    renderer.render(scene, camera)
    requestAnimationFrame(loop)
  }
  loop()

  // Expose uniforms for external mutation (e.g. dat.gui, dev console)
  return { renderer, scene, camera, uniforms: { uColorA, uColorB, uNoiseScale } }
}
