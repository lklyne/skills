# Common Errors & Solutions

Quick reference for common TSL errors and how to fix them. R3F-specific failure modes (frozen shaders from un-memoized uniforms, `useFrame` setState loops, controls-driven uniform recreation) live in the **react-three-fiber** skill.

## ⚠️ Deprecated APIs (r181+)

These cause warnings or silent failures.

| ❌ Deprecated | ✅ Replacement | Notes |
|---------------|----------------|-------|
| `timerGlobal` | `time` | Elapsed seconds |
| `timerLocal` | `time` | Same as above |
| `timerDelta` | `deltaTime` | Frame delta |
| `import from 'three/nodes'` | `import from 'three/tsl'` | Import path changed |
| `import * as THREE from 'three'` | `import * as THREE from 'three/webgpu'` | Must use WebGPU bundle |
| `oscSine(timerGlobal)` | `oscSine(time)` or `oscSine()` | Oscillators use `time` by default |

## ⚠️ r183 Breaking Changes

| ❌ Deprecated | ✅ Replacement | Notes |
|---------------|----------------|-------|
| `new PostProcessing(renderer)` | `new RenderPipeline(renderer)` | Class renamed |
| `Line2NodeMaterial.useColor` | `Line2NodeMaterial.vertexColors` | Property renamed |
| `scriptable` node | `Fn()` | Node removed entirely |
| `THREE.Clock` | `THREE.Timer` | Clock deprecated |

> Version-pinned info ages quickly. WebFetch the wiki for the current deprecation list.

## Import Errors

### "Cannot find module 'three/nodes'"

```ts
// ❌ WRONG
import { vec3 } from 'three/nodes'

// ✅ CORRECT
import { vec3 } from 'three/tsl'
```

### "WebGPURenderer is not defined" / TSL not working

```ts
// ❌ WRONG: WebGL bundle doesn't include TSL
import * as THREE from 'three'

// ✅ CORRECT: WebGPU bundle includes TSL
import * as THREE from 'three/webgpu'
```

## Render Errors

### Nothing renders / Black screen

```ts
// ❌ WRONG: Rendering before initialization
const renderer = new THREE.WebGPURenderer()
renderer.render(scene, camera)  // Fails silently!

// ✅ CORRECT: Always await init first
const renderer = new THREE.WebGPURenderer()
await renderer.init()
renderer.render(scene, camera)
```

## Syntax Errors

### "If is not defined"

```ts
// ❌ WRONG: lowercase 'if'
if(condition, () => {})

// ✅ CORRECT: capital 'If'
If(condition, () => {})
```

### "Cannot assign to read-only property"

```ts
// ❌ WRONG: TSL nodes are immutable
const pos = positionLocal
pos.y = pos.y.add(1)  // ERROR!

// ✅ CORRECT: Use .toVar() for mutable variable
const pos = positionLocal.toVar()
pos.y.assign(pos.y.add(1))
```

### "x.assign is not a function"

Same as above — you're trying to assign to an immutable node. Use `.toVar()` first.

## Type Errors

### "Expected float, got int" / Type mismatch

```ts
// ❌ WRONG: sqrt expects float, got int
sqrt(intValue)

// ✅ CORRECT: Convert type first
sqrt(intValue.toFloat())
```

### "Cannot read property 'x' of undefined"

Usually means a node is being used incorrectly:

```ts
// ❌ WRONG: Accessing before it exists
const x = uniform().value.x

// ✅ CORRECT: Initialize uniform properly
const u = uniform(new THREE.Vector3())
const x = u.value.x
```

## Uniform Errors

### Uniform value not changing

```ts
// ❌ WRONG: Reassigning the uniform itself
myUniform = newValue

// ✅ CORRECT: Mutate .value
myUniform.value = newValue
```

## Compute Shader Errors

### Compute data not visible in render shader

```ts
// ❌ WRONG: Using storage() in render material
material.positionNode = storage(attr, 'vec4', count).element(idx).xyz

// ✅ CORRECT: Use attribute() to read in render shaders
geometry.setAttribute('myData', attr)
material.positionNode = attribute('myData', 'vec4').xyz
```

### "Buffer not found" in compute

Use `StorageBufferAttribute`, not `BufferAttribute`:

```ts
// ❌ WRONG
const attr = new THREE.BufferAttribute(array, 4)

// ✅ CORRECT
const attr = new THREE.StorageBufferAttribute(array, 4)
```

## Control Flow Errors

### "Cannot use If outside Fn()"

`If/ElseIf/Else/Loop/Switch` require an `Fn()` wrapper:

```ts
// ❌ WRONG: If at top level
material.colorNode = If(condition, () => red).Else(() => blue)

// ✅ CORRECT: Wrap in Fn()
material.colorNode = Fn(() => {
  const result = vec3(0).toVar()
  If(condition, () => { result.assign(red) })
    .Else(() => { result.assign(blue) })
  return result
})()

// ✅ BETTER: select() works outside Fn()
material.colorNode = select(condition, red, blue)
```

## WebGPU vs WebGL

### "Feature not supported"

WebGPU-only TSL features:

- Compute shaders (`renderer.compute()`)
- Storage buffers (`StorageBufferAttribute`)
- Storage textures (`StorageTexture`)

```ts
const isWebGPU = navigator.gpu !== undefined

const renderer = isWebGPU
  ? new THREE.WebGPURenderer()
  : new THREE.WebGLRenderer()
```

## Debugging Tips

### Inspect the generated shader

```ts
// Name vars for easier reading in the generated WGSL/GLSL
const noise = fbm(pos).toVar('debugNoise')

console.log(material.fragmentNode)
```

### Check node type

```ts
console.log(myNode.nodeType)  // 'float', 'vec3', etc.
```
