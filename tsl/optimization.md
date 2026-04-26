# TSL Performance Optimization

TSL-layer performance: caching, vertex/fragment placement, compute hygiene. R3F-side concerns (uniform memoization, `useFrame` mutation, Leva `onChange`) live in the **react-three-fiber** skill — they sit above TSL and apply equally to non-TSL Three.js shaders.

## `.toVar()` — manual caching

Cache expensive operations that are reused.

```ts
// ❌ Without toVar — computed 3 times in the generated shader
const noise = noise3D(positionWorld.mul(10))
material.colorNode = noise.mul(0.5)
material.roughnessNode = noise.mul(0.3)
material.opacityNode = noise

// ✅ With toVar — computed once, written to a local variable
const noise = noise3D(positionWorld.mul(10)).toVar()
material.colorNode = noise.mul(0.5)
material.roughnessNode = noise.mul(0.3)
material.opacityNode = noise
```

### Named vars for debugging

```ts
const noise = noise3D(positionWorld.mul(10)).toVar('cachedNoise')
// Generated shader contains: float cachedNoise = noise3D(...);
```

### When to use `.toVar()`

- ✅ Expensive ops (noise, fbm, complex math)
- ✅ Used in multiple material slots
- ✅ Used multiple times in the same `Fn()`
- ❌ Trivial ops (add, mul, swizzle)
- ❌ Used only once — TSL inlines it anyway

## `.toConst()` — inline constant

```ts
const scale = float(2.5).toConst()
const offset = vec3(1, 0, 0).toConst()
```

Compile-time constants that won't change. Inlined into the shader, no variable created.

## `vertexStage()` — move work to vertex shader

Force expensive fragment work into the vertex shader; the result is interpolated across the triangle.

```ts
const cheap = vertexStage(expensiveCalc)
```

Good when the value varies smoothly across the surface (lighting terms on dense meshes, slow-varying noise). Bad when high-frequency detail is needed per-pixel.

## TSL auto-optimizations (free)

- Reuses varyings across slots
- Deduplicates uniforms
- Polyfills WGSL/GLSL quirks per backend

You don't need to hand-optimize the things TSL already handles — focus `.toVar()` on the genuinely expensive shared subexpressions.

## Cached + reused example

```ts
const worldNoise = noise3D(positionWorld.mul(5)).toVar('worldNoise')
const fbmValue = fbm(positionWorld).toVar('fbmValue')

const displacement = worldNoise.add(fbmValue).mul(0.5)
const colorVariation = worldNoise.mul(0.3)
const roughnessVar = fbmValue.oneMinus()

material.positionNode = positionLocal.add(normalLocal.mul(displacement))
material.colorNode = baseColor.add(colorVariation)
material.roughnessNode = roughnessVar
```

## WebGPU compute hygiene

- Batch compute calls — minimize threadgroup divergence
- Use half-res textures for post-processing when acceptable
- Cap DPR on mobile (max 2x, prefer 1.5x)
