// GPU compute particles via TSL.
// Pattern: allocate two `instancedArray` storage buffers (positions, velocities),
// run a compute kernel each frame to integrate motion, render with a
// PointsNodeMaterial that reads the same buffer.
//
// WebGPU only — `instancedArray` and compute kernels don't run on WebGL.

import * as THREE from 'three/webgpu'
import {
  Fn,
  instancedArray,
  instanceIndex,
  vec3,
  vec4,
  positionLocal,
  uniform,
  deltaTime,
  time,
  hash,
} from 'three/tsl'

const COUNT = 100_000

export async function createParticles(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGPURenderer({ canvas })
  await renderer.init()

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(60, canvas.width / canvas.height, 0.1, 200)
  camera.position.set(0, 0, 30)

  // Storage buffers (read-write on the GPU).
  const positions = instancedArray(COUNT, 'vec3')
  const velocities = instancedArray(COUNT, 'vec3')

  // Init kernel — runs once to seed positions/velocities deterministically.
  const initKernel = Fn(() => {
    const i = instanceIndex
    const seed = hash(i.toFloat())                    // 0..1
    const p = positions.element(i)
    const v = velocities.element(i)

    p.assign(vec3(seed.mul(40).sub(20), seed.mul(40).sub(20), seed.mul(40).sub(20)))
    v.assign(vec3(0, 0, 0))
  })().compute(COUNT)

  await renderer.computeAsync(initKernel)

  // Per-frame update kernel — gravity-like attractor at the origin.
  const uAttract = uniform(2.0)

  const updateKernel = Fn(() => {
    const i = instanceIndex
    const p = positions.element(i)
    const v = velocities.element(i)

    const toCenter = p.negate().normalize()
    const accel = toCenter.mul(uAttract)

    v.addAssign(accel.mul(deltaTime))
    v.mulAssign(0.99)                                  // damping
    p.addAssign(v.mul(deltaTime))
  })().compute(COUNT)

  // Render — point material reads positions buffer directly.
  const material = new THREE.PointsNodeMaterial()
  material.positionNode = positions.element(instanceIndex).add(positionLocal)
  material.colorNode = vec4(0.6, 0.8, 1.0, 1.0)
  material.size = 1.5

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3))
  const points = new THREE.Points(geometry, material)
  points.frustumCulled = false
  // Tell three to draw COUNT instances of the (single-vertex) geometry.
  ;(points as unknown as { count: number }).count = COUNT
  scene.add(points)

  function loop() {
    renderer.compute(updateKernel)
    renderer.render(scene, camera)
    requestAnimationFrame(loop)
  }
  loop()

  return { renderer, scene, camera, uAttract }
}
