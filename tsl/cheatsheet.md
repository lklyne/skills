# TSL cheatsheet

Fast lookup, **not exhaustive**. WebFetch the [wiki](https://raw.githubusercontent.com/wiki/mrdoob/three.js/Three.js-Shading-Language.md) for the full API and current signatures.

## Operators

| Op           | TSL                  | GLSL  |
| ------------ | -------------------- | ----- |
| Add          | `a.add(b)`           | `+`   |
| Subtract     | `a.sub(b)`           | `-`   |
| Multiply     | `a.mul(b)`           | `*`   |
| Divide       | `a.div(b)`           | `/`   |
| Modulo       | `a.mod(b)`           | `mod` |
| Negate       | `a.negate()`         | `-a`  |
| Less than    | `a.lessThan(b)`      | `<`   |
| Greater than | `a.greaterThan(b)`   | `>`   |
| Equal        | `a.equal(b)`         | `==`  |
| And          | `a.and(b)`           | `&&`  |
| Or           | `a.or(b)`            | `\|\|` |
| Assign       | `a.assign(b)`        | `=`   |
| Add assign   | `a.addAssign(b)`     | `+=`  |
| Mul assign   | `a.mulAssign(b)`     | `*=`  |

Swizzles work as in GLSL: `v.xyz`, `v.rgb`, `v.zyx`, etc.

## Math

`abs · sign · floor · ceil · round · fract · min · max · clamp · saturate · mix · step · smoothstep · sin · cos · tan · asin · acos · atan · atan2 · pow · exp · log · sqrt · inverseSqrt · length · distance · dot · cross · normalize · reflect · refract · faceforward · transformDirection · fwidth`

All available as methods (`x.sin()`, `a.dot(b)`) or free functions.

## Type constructors

| TSL              | Type        | Notes                              |
| ---------------- | ----------- | ---------------------------------- |
| `float(x)`       | f32         | scalar                             |
| `int(x)`         | i32         | signed integer                     |
| `uint(x)`        | u32         | unsigned                           |
| `bool(x)`        | bool        |                                    |
| `vec2/3/4(...)`  | vecN<f32>   |                                    |
| `ivec2/3/4`      | vecN<i32>   |                                    |
| `uvec2/3/4`      | vecN<u32>   |                                    |
| `bvec2/3/4`      | vecN<bool>  |                                    |
| `color(0xff0000)`| vec3        | hex number, hex string, or Color   |
| `mat2/3/4`       | matNxN      | from numbers or `THREE.Matrix*`    |
| `uniform(value)` | dynamic     | wraps a JS value, mutable via `.value` |

## Geometry / vertex inputs

| Node            | What                          |
| --------------- | ----------------------------- |
| `positionGeometry` | raw vertex position (model space, untransformed) |
| `positionLocal` | model-space position (writable via `material.positionNode`) |
| `positionWorld` | after model matrix            |
| `positionView`  | after view matrix             |
| `normalLocal`   | model-space normal            |
| `normalWorld`   | world-space normal            |
| `normalView`    | view-space normal             |
| `tangentLocal`  | requires `geometry.computeTangents()` |
| `uv()` / `uv(1)`| primary / secondary UVs       |
| `vertexColor()` | vertex colors                 |
| `vertexIndex`   | gl_VertexID                   |
| `instanceIndex` | gl_InstanceID                 |

## Camera & screen

| Node                       | What                            |
| -------------------------- | ------------------------------- |
| `cameraPosition`           | world-space camera position     |
| `cameraNear` / `cameraFar` |                                 |
| `cameraViewMatrix`         |                                 |
| `cameraProjectionMatrix`   |                                 |
| `cameraWorldMatrix`        |                                 |
| `screenUV`                 | 0..1 framebuffer UV             |
| `screenCoordinate`         | gl_FragCoord                    |
| `screenSize`               |                                 |
| `viewportUV` / `viewportCoordinate` | respect `setViewport()` |

## Time & oscillators

| Node            | What                              |
| --------------- | --------------------------------- |
| `time`          | elapsed seconds since first frame |
| `deltaTime`     | seconds since last frame          |
| `oscSine(t?)`   | 0..1 sine; `t` defaults to `time` |
| `oscSquare(t?)` | 0..1 square                       |
| `oscTriangle(t?)` | 0..1 triangle                   |
| `oscSawtooth(t?)` | 0..1 sawtooth                   |

## Material slots (most common)

```ts
const m = new THREE.MeshStandardNodeMaterial()
m.colorNode      // base color
m.opacityNode    // alpha (0..1)
m.alphaTestNode  // discard threshold
m.roughnessNode
m.metalnessNode
m.emissiveNode
m.normalNode     // normal-map node
m.aoNode
m.envNode
m.positionNode   // vertex displacement
m.fragmentNode   // total fragment override
m.outputNode     // post-tonemap override
```

`MeshPhysicalNodeMaterial` adds: `transmissionNode, thicknessNode, iorNode, clearcoatNode, sheenNode, anisotropyNode, iridescenceNode, dispersionNode`.

Material classes: `MeshBasicNodeMaterial · MeshStandardNodeMaterial · MeshPhysicalNodeMaterial · MeshPhongNodeMaterial · MeshToonNodeMaterial · PointsNodeMaterial · LineBasicNodeMaterial · SpriteNodeMaterial`.

## Control flow

```ts
// Inside Fn() only
If(cond, () => { /* ... */ })
  .ElseIf(other, () => { /* ... */ })
  .Else(() => { /* ... */ })

Loop(10, ({ i }) => { /* i: 0..9 */ })
Loop({ start: int(0), end: int(10) }, ({ i }) => {})
Break()
Continue()
Discard()                              // fragment shader only

Switch(mode).Case(0, () => {}).Default(() => {})

// Works outside Fn() too:
const r = select(cond, a, b)           // ternary
```

## Functions

```ts
const fresnel = Fn(([power = 2.0]) => {
  const ndotv = normalWorld.dot(viewDir).saturate()
  return float(1).sub(ndotv).pow(power)
})

fresnel(3.0)
fresnel()                              // uses default
```

Inline arrow functions (no control flow) are also valid and slightly faster — use `Fn()` only when you need `If`/`Loop` etc.

## Texture sampling

```ts
texture(map, uv())                     // bilinear
textureLoad(map, ivec2(x, y))          // raw texel, no filtering
textureSize(map)                       // ivec2 dimensions
textureBicubic(map, uv())              // higher-quality
cubeTexture(envMap, reflectVec)
triplanarTexture(map, positionWorld, normalWorld)
```

## Compute (WebGPU only)

```ts
const positions = instancedArray(COUNT, 'vec3')

const kernel = Fn(() => {
  const p = positions.element(instanceIndex)
  p.addAssign(vec3(0.01, 0, 0))
})().compute(COUNT)

renderer.compute(kernel)               // per-frame
await renderer.computeAsync(kernel)    // one-shot init
```

For reading compute output in render, use `attribute('myData', 'vec4')` after `geometry.setAttribute(...)`, not `storage()` directly.

## GLSL → TSL migration

| GLSL                  | TSL                       |
| --------------------- | ------------------------- |
| `position`            | `positionGeometry`        |
| `transformed`         | `positionLocal`           |
| `vWorldPosition`      | `positionWorld`           |
| `vNormal`             | `normalView`              |
| `viewMatrix`          | `cameraViewMatrix`        |
| `modelMatrix`         | `modelWorldMatrix`        |
| `projectionMatrix`    | `cameraProjectionMatrix`  |
| `texture2D(t, uv)`    | `texture(t, uv)`          |
| `gl_FragCoord`        | `screenCoordinate`        |
| `gl_InstanceID`       | `instanceIndex`           |
| `vUv`                 | `uv()`                    |
| `gl_FragColor`        | `material.fragmentNode`   |

## Common one-liners

```ts
// Fresnel
const fres = float(1).sub(normalWorld.dot(viewDir).saturate()).pow(3)

// Animated UV
const animUV = uv().add(vec2(time.mul(0.1), 0))

// Hash noise
const h = positionLocal.dot(vec3(12.9898, 78.233, 45.543)).sin().mul(43758.5453).fract()

// Soft circle (sprite/point)
const c = smoothstep(1, 0.85, uv().sub(0.5).mul(2).length())

// Vignette
const vig = smoothstep(0.7, 0.3, screenUV.sub(0.5).length())
```

More recipes: [patterns.md](patterns.md).
