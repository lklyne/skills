// Reynolds boids in TSL compute.
// The unique pattern: **all-to-all neighbor reads**. Each agent's update
// loops over every other agent, reading their position/velocity to compute
// separation, alignment, and cohesion forces. O(N²) — fine for ~10k agents
// on the GPU; for 100k+ you'd want spatial hashing.
//
// Compute patterns at a glance:
//   - compute-particles.ts → single-element update, no neighbor reads
//   - compute-tree.ts      → one neighbor read per element (parent)
//   - this file            → N neighbor reads per element (all others)
//
// Adapted from a tsl-boids experiment. Trimmed: no leva, no mouse
// interaction, no bloom, no per-agent size variation.

import * as THREE from 'three/webgpu'
import {
  Fn,
  If,
  Loop,
  Continue,
  PI,
  cos,
  uint,
  float,
  vec2,
  vec3,
  vec4,
  instancedArray,
  instanceIndex,
  uniform,
  hash,
  normalize,
  length,
  abs,
  dot,
  pow,
  mix,
  color,
} from 'three/tsl'

const COUNT = 1 << 13   // 8192 agents

export async function createBoids(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGPURenderer({ canvas })
  await renderer.init()

  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#000')
  const camera = new THREE.PerspectiveCamera(50, canvas.width / canvas.height, 1, 5000)
  camera.position.set(0, 0, 1000)

  // --- Storage buffers ----------------------------------------------------
  // Initialize on the CPU so the simulation has variety from the first frame.
  const positionArray = new Float32Array(COUNT * 3)
  const velocityArray = new Float32Array(COUNT * 3)
  for (let i = 0; i < COUNT; i++) {
    positionArray[i * 3 + 0] = (Math.random() - 0.5) * 800
    positionArray[i * 3 + 1] = (Math.random() - 0.5) * 800
    positionArray[i * 3 + 2] = (Math.random() - 0.5) * 800
    velocityArray[i * 3 + 0] = (Math.random() - 0.5) * 10
    velocityArray[i * 3 + 1] = (Math.random() - 0.5) * 10
    velocityArray[i * 3 + 2] = (Math.random() - 0.5) * 10
  }
  const positions = instancedArray(positionArray, 'vec3')
  const velocities = instancedArray(velocityArray, 'vec3')

  // --- Behavior uniforms --------------------------------------------------
  const uSeparation = uniform(15.0)    // radius for "too close, push apart"
  const uAlignment = uniform(20.0)     // radius for "match neighbor heading"
  const uCohesion = uniform(20.0)      // radius for "drift toward neighbors"
  const uMaxSpeed = uniform(9.0)
  const uTimeScale = uniform(1.0)

  // --- Update kernel ------------------------------------------------------
  const updateKernel = Fn(() => {
    const dt = float(1 / 60).mul(uTimeScale).toVar()
    const i = instanceIndex.toConst()
    const pos = positions.element(i).toVar()
    const vel = velocities.element(i).toVar()

    // The three behavior radii nest: separation < alignment < cohesion.
    // Express them as fractions of the total influence radius.
    const zoneRadius = uSeparation.add(uAlignment).add(uCohesion).toConst()
    const sepThresh = uSeparation.div(zoneRadius).toConst()
    const aliThresh = uSeparation.add(uAlignment).div(zoneRadius).toConst()
    const zoneR2 = zoneRadius.mul(zoneRadius).toConst()

    // Gentle pull toward origin so the swarm doesn't drift off-screen.
    const toCenter = pos.toVar()
    toCenter.y.mulAssign(2.5)                                       // squash vertically
    vel.subAssign(toCenter.normalize().mul(dt).mul(5.0))

    // *** The all-to-all loop. ***
    // Each agent reads every other agent's position (and sometimes velocity)
    // and accumulates a force based on which behavior zone they're in.
    Loop({ start: uint(0), end: uint(COUNT), type: 'uint', condition: '<' }, ({ i: j }: any) => {
      If(j.equal(i), () => { Continue() })

      const otherPos = positions.element(j)
      const toOther = otherPos.sub(pos)
      const dist = toOther.length()

      If(dist.lessThan(0.0001), () => { Continue() })

      const dist2 = dist.mul(dist)
      If(dist2.greaterThan(zoneR2), () => { Continue() })

      // percent: 0 = right on top of us, 1 = at zone edge.
      const percent = dist2.div(zoneR2)

      If(percent.lessThan(sepThresh), () => {
        // SEPARATION — push away. Stronger as we get closer.
        const adjust = sepThresh.div(percent).sub(1.0).mul(dt)
        vel.subAssign(toOther.normalize().mul(adjust))
      }).ElseIf(percent.lessThan(aliThresh), () => {
        // ALIGNMENT — match neighbor's heading.
        const range = aliThresh.sub(sepThresh)
        const local = percent.sub(sepThresh).div(range)
        const otherVel = velocities.element(j)
        // Smooth bell-shaped weight peaking in the middle of the alignment zone.
        const weight = float(0.5).sub(cos(local.mul(PI).mul(2)).mul(0.5)).add(0.5)
        vel.addAssign(otherVel.normalize().mul(weight.mul(dt)))
      }).Else(() => {
        // COHESION — drift toward neighbors at the far edge of influence.
        const range = aliThresh.oneMinus()
        const local = percent.sub(aliThresh).div(range)
        const cosR = cos(local.mul(PI).mul(2))
        const weight = float(0.5).sub(cosR.mul(-0.5).add(0.5))
        vel.addAssign(toOther.normalize().mul(weight.mul(dt)))
      })
    })

    // Cap the velocity magnitude.
    const speed = vel.length()
    If(speed.greaterThan(uMaxSpeed), () => {
      vel.assign(vel.normalize().mul(uMaxSpeed))
    })

    // Write back, integrate position.
    velocities.element(i).assign(vel)
    pos.addAssign(vel.mul(dt).mul(15.0))
    positions.element(i).assign(pos)
  })().compute(COUNT)

  // --- Render -------------------------------------------------------------
  // Sprites for cheap volumetric look. The mass multiplier gives variety.
  const massMul = hash(instanceIndex.add(uint(Math.random() * 0xffffff)))
    .remap(0.5, 1.5)
    .toVar()

  const material = new THREE.SpriteNodeMaterial()
  material.depthWrite = false
  material.blending = THREE.AdditiveBlending
  material.positionNode = positions.toAttribute()
  material.scaleNode = vec2(massMul.mul(2.0))
  material.colorNode = Fn(() => {
    // Color the agent by alignment with the camera-to-agent direction.
    const v = velocities.element(instanceIndex)
    const p = positions.element(instanceIndex)
    const viewDir = normalize(p.negate())                          // camera at origin
    const heading = normalize(v)
    const a = abs(dot(heading, viewDir))
    return vec4(mix(color(0x223355), color(0xffffff), pow(a, 2.0)), 1.0)
  })()

  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), material, COUNT)
  mesh.frustumCulled = false
  scene.add(mesh)

  // --- Loop ---------------------------------------------------------------
  function frame() {
    renderer.compute(updateKernel)
    renderer.render(scene, camera)
    requestAnimationFrame(frame)
  }
  frame()

  return {
    renderer, scene, camera,
    uniforms: { uSeparation, uAlignment, uCohesion, uMaxSpeed, uTimeScale },
  }
}

// Notes:
// - O(N²) compute is fine on a GPU up to ~10k–20k agents at 60fps. Beyond
//   that, switch to spatial hashing: bin agents into a grid, only loop over
//   agents in the same and adjacent cells. That requires a separate compute
//   pass to build the grid (clear bins, scatter agents) before the update.
// - The three nested behavior zones (separation < alignment < cohesion) are
//   the standard Reynolds boids shape — the bell-shaped weights smooth the
//   transitions between zones. Tweak the radii to get different flocking
//   character: high separation = sparse swarm, high cohesion = tight ball.
// - `Loop({ start, end, type: 'uint', condition: '<' })` is the explicit form
//   needed when you want a `uint` counter (matches the buffer index type).
//   The shorter `Loop(N, ({ i }) => ...)` form gives an `int` counter.
