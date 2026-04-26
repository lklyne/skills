// GPU-built binary tree via TSL compute.
// Demonstrates **inter-element reads** in a compute kernel — each child node
// reads its parent's position/data from the same storage buffer to compute
// its own position. Two-pass compute: an init kernel runs once, an update
// kernel runs per frame.
//
// Adapted from a tree-lines experiment. Trimmed: no leva, no link quads,
// nodes-only render with SpriteNodeMaterial.

import * as THREE from 'three/webgpu'
import {
  Fn,
  If,
  storage,
  instanceIndex,
  uint,
  uniform,
  vec2,
  vec3,
  time,
  deltaTime,
  hue,
  color,
  sin,
  cos,
  floor,
  log2,
  select,
} from 'three/tsl'

const MAX_DEPTH = 4
const N_NODES = (1 << (MAX_DEPTH + 1)) - 1   // full binary tree node count

export async function createTree(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGPURenderer({ canvas })
  await renderer.init()

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(60, canvas.width / canvas.height, 0.1, 100)
  camera.position.set(0, 1, 8)

  // Storage buffers — vec4 each.
  // positions: xyz = pos, w = alive flag (1.0 / 0.0)
  // data:      x = depth, y = branch length, z = angle, w = growth time (0..1+)
  const positions = storage(new THREE.StorageInstancedBufferAttribute(N_NODES, 4), 'vec4', N_NODES)
  const data = storage(new THREE.StorageInstancedBufferAttribute(N_NODES, 4), 'vec4', N_NODES)

  const uBranchAngle = uniform(Math.PI / 4)        // 45°
  const uLengthRatio = uniform(0.7)
  const uGrowthSpeed = uniform(0.3)

  // INIT — runs once. Build tree topology by reading parent positions.
  const initKernel = Fn(() => {
    const i = instanceIndex
    const iF = i.toFloat()
    const depth = floor(log2(iF.add(1.0)))
    const isRoot = i.equal(uint(0))

    If(isRoot, () => {
      positions.element(i).xyz.assign(vec3(0, -1, 0))
      positions.element(i).w.assign(1.0)
      data.element(i).assign(vec3(depth, 1.0, 0.0).toVec4(0.0))    // depth, length, angle, growth=0
    }).Else(() => {
      // Parent index in heap layout: floor((i - 1) / 2)
      const parentI = floor(iF.sub(1.0).div(2.0)).toUint()
      const isLeft = i.mod(uint(2)).equal(uint(1))

      // Read parent (filled by an earlier invocation; init ordering is sequential by index)
      const parentPos = positions.element(parentI).xyz
      const parentData = data.element(parentI)
      const branchLen = parentData.y.mul(uLengthRatio)
      const angleOffset = select(isLeft, uBranchAngle.negate(), uBranchAngle)
      const angle = parentData.z.add(angleOffset)

      const dir = vec3(sin(angle).mul(branchLen), cos(angle).mul(branchLen), 0)
      positions.element(i).xyz.assign(parentPos.add(dir))
      positions.element(i).w.assign(1.0)
      data.element(i).assign(vec3(depth, branchLen, angle).toVec4(0.0))
    })
  })().compute(N_NODES)

  await renderer.computeAsync(initKernel)

  // UPDATE — runs every frame. Animates growth.
  const updateKernel = Fn(() => {
    const i = instanceIndex
    const alive = positions.element(i).w.greaterThan(0.5)
    If(alive, () => {
      data.element(i).w.addAssign(deltaTime.mul(uGrowthSpeed))
    })
  })().compute(N_NODES)

  // RENDER — sprite per node, position from storage, color by depth + animated.
  const material = new THREE.SpriteNodeMaterial()
  material.blending = THREE.AdditiveBlending
  material.depthWrite = false
  material.sizeAttenuation = false

  material.positionNode = positions.toAttribute()
  material.scaleNode = vec2(0.08)

  material.colorNode = Fn(() => {
    const d = data.toAttribute()
    const depthN = d.x.div(MAX_DEPTH)                       // 0..1
    const baseHue = depthN.mul(0.6)
    const c = hue(color(0x0080ff), baseHue)
    const pulse = sin(time.mul(2.0).add(instanceIndex.toFloat())).mul(0.5).add(0.5)
    const brightness = d.w.min(1.0).mul(pulse.mul(0.5).add(0.5))
    return c.mul(brightness)
  })()

  material.opacityNode = data.toAttribute().w.min(1.0)

  const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.05, 8, 8), material, N_NODES)
  mesh.frustumCulled = false
  scene.add(mesh)

  function loop() {
    renderer.compute(updateKernel)
    renderer.render(scene, camera)
    requestAnimationFrame(loop)
  }
  loop()

  return { renderer, scene, camera, uniforms: { uBranchAngle, uLengthRatio, uGrowthSpeed } }
}

// Key takeaway: storage().element(otherIndex) reads any element, not just
// the one matching instanceIndex. That's how each compute invocation can
// reference its parent / neighbors. For init kernels that depend on read
// ordering (parent before child), the heap layout (i=0 root, children at
// 2i+1 and 2i+2) ensures children always have higher indices than parents.
