# WebGPU operational concerns

TSL ships on WebGPU. These are runtime concerns at the `WebGPURenderer` layer — not TSL syntax — but they bite real applications and don't live in the TSL wiki.

## Renderer init

```ts
const renderer = new THREE.WebGPURenderer({ canvas })
await renderer.init()                          // required — silent failure otherwise
renderer.setSize(window.innerWidth, window.innerHeight)
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
renderer.render(scene, camera)
```

`init()` is async because WebGPU adapter/device requests are async. Calling `render()` before init resolves does nothing visible — no error, just a black canvas.

## WebGPU availability

```ts
const hasWebGPU = typeof navigator !== 'undefined' && 'gpu' in navigator

const renderer = hasWebGPU
  ? new THREE.WebGPURenderer({ canvas })
  : new THREE.WebGLRenderer({ canvas })       // fallback
```

WebGPU-only features (will fail on the WebGL fallback):

- `renderer.compute(kernel)` and `renderer.computeAsync(kernel)`
- `instancedArray()` storage buffers
- `StorageBufferAttribute`, `StorageTexture`
- Some MRT configurations

Most TSL render-side code (materials, node graphs, post-processing) works under both backends — TSL transpiles to GLSL or WGSL as needed.

## Device loss

The GPU device can be lost at runtime: driver crashes, OS sleep/wake, tab backgrounded for too long, another tab exhausting resources. Production apps need to handle this.

```ts
renderer.backend.device?.lost.then((info) => {
  // info.reason: 'destroyed' (intentional) or 'unknown' (unexpected)
  if (info.reason === 'unknown') {
    renderer.dispose()
    // Re-init from scratch — your scene/material/uniform refs are dead.
    initScene()
  }
})
```

Force a loss for testing:

```ts
renderer.backend.device.destroy()
```

After loss, all GPU resources (buffers, textures, materials' compiled state) are gone. You must rebuild them — keeping the same JS objects won't work because their underlying device handles are invalid.

## Limits and features

WebGPU exposes adapter-specific limits (max buffer size, max workgroup size, max texture dimensions) and optional features (timestamp queries, depth32float-stencil8, etc.).

```ts
await renderer.init()

const device = renderer.backend.device
console.log(device.limits.maxBufferSize)
console.log(device.limits.maxComputeWorkgroupSizeX)
console.log([...device.features])             // Set of optional features
```

If you need a specific feature (e.g. `timestamp-query` for profiling), request it before init via the renderer's adapter options. For most apps, default limits are fine — but compute-heavy work (large `instancedArray`s, big workgroups) can hit them.

## DPR cap

High-DPI displays can multiply your fragment work 4–9×. Cap pixel ratio:

```ts
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))     // desktop
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5))   // mobile
```

## Resize

```ts
window.addEventListener('resize', () => {
  renderer.setSize(window.innerWidth, window.innerHeight)
  camera.aspect = window.innerWidth / window.innerHeight
  camera.updateProjectionMatrix()
})
```

For RenderPipeline / post-processing, the pipeline picks up the renderer's size automatically — no extra resize call needed.
