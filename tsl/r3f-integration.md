# TSL + React Three Fiber

TSL-specific R3F integration. General R3F best practices (instancing, asset loading, `useFrame` for any animation) belong in the react-three-fiber skill — this file covers only the patterns that involve TSL nodes specifically.

## The "frozen shader" problem

The single most common TSL+R3F bug. Symptom: shader compiles, renders, but uniforms never update — the material looks frozen at its initial values.

**Cause:** TSL `uniform()` nodes are baked into the material's node graph at first render. If React re-renders and the component recreates the node, the *new* node isn't connected to the rendered material — you're mutating a dead reference.

**Fix:** memoize the uniforms object so the same node reference survives re-renders.

```tsx
// ❌ Frozen — new uniform() per render, only the first one is wired up
function Effect() {
  const uniforms = {
    uTime: uniform(0),
    uColor: uniform(new THREE.Color('#ff0')),
  }
  // ...
}

// ✅ Stable refs across re-renders
function Effect() {
  const uniforms = useMemo(() => ({
    uTime: uniform(0),
    uColor: uniform(new THREE.Color('#ff0')),
  }), [])

  useFrame((_, delta) => {
    uniforms.uTime.value += delta
  })

  // ...
}
```

## Mutating uniforms — never setState

Per-frame uniform updates must mutate `.value` directly. `setState` triggers a React render, which is wasteful at 60fps and (without memoization) recreates the uniform nodes.

```tsx
// ❌ Re-renders every frame
useFrame(() => {
  setTime(t => t + 0.01)
})

// ✅ Pure mutation, no React render
useFrame((_, delta) => {
  uniforms.uTime.value += delta
})
```

## Wrapping React state in TSL constructors

When React state (e.g., from `useControls`) flows into TSL operations, wrap the JS value in a TSL type constructor first. Some TSL operators (`mix`, `step`, `smoothstep`) require Nodes, not numbers.

```tsx
// ❌ JS values passed directly into TSL ops
const { intensity } = useControls({ intensity: 0.5 })
useEffect(() => {
  const scaled = color.mul(intensity)        // intensity is a JS number
  const result = TSL.mix(a, b, intensity)    // ❌ mix() needs a Node
}, [intensity])

// ✅ Wrap at the top of the effect
useEffect(() => {
  const intensityTSL = float(intensity)
  const scaled = color.mul(intensityTSL)
  const result = mix(a, b, intensityTSL)
}, [intensity])
```

### Constructor reference

| React state shape         | TSL constructor                  |
| ------------------------- | -------------------------------- |
| `number`                  | `float(x)`                       |
| `boolean`                 | `float(b ? 1.0 : 0.0)`           |
| `[x, y]`                  | `vec2(x, y)`                     |
| `[x, y, z]`               | `vec3(x, y, z)`                  |
| `'#ff0000'` hex string    | `color(str)`                     |
| `THREE.Color` instance    | `color(col)`                     |

**When to wrap**

- ✅ Always when calling `mix()`, `step()`, `smoothstep()` — these expect Nodes
- ✅ Always when React state drives shader logic (thresholds, intensities, sizes)
- ⚠️ Basic ops (`.mul()`, `.add()`) often auto-convert JS numbers, but explicit wrapping is safer
- ❌ Don't wrap things already created as TSL nodes (`uniform()`, `texture()`)

## Leva — drive uniforms via `onChange`

Leva controls update via `onChange` callbacks. Mutate `uniform.value` inside the callback rather than letting Leva trigger a React re-render with a new uniform.

```tsx
const uniforms = useMemo(() => ({
  noiseScale: uniform(10),
  color: uniform(new THREE.Color('#ff0')),
}), [])

useControls({
  noiseScale: {
    value: 10, min: 1, max: 50,
    onChange: (v) => { uniforms.noiseScale.value = v },
  },
  color: {
    value: '#ff0',
    onChange: (v) => uniforms.color.value.set(v),
  },
})

material.colorNode = uniforms.color
material.positionNode = positionLocal.add(noise(positionWorld.mul(uniforms.noiseScale)))
```

### `.toInput()` — auto-Leva from a TSL uniform

TSL can generate Leva controls directly from a uniform. Skips the manual `useControls` + `onChange` plumbing.

```tsx
material.roughnessNode = uniform(0.5).toInput('range', { min: 0, max: 1 })
material.colorNode = uniform(new THREE.Color('#ff0')).toInput('color')
```

The TSL skill's wider Leva docs are in the wiki — `.toInput()` and `.toMonitor()` are TSL-side conveniences.

## Material assignment from controls

Don't pass `useControls` values into `uniform()` directly — every render makes a new uniform.

```tsx
// ❌ New uniform per render, material slot points to a dead node
const { roughness } = useControls({ roughness: 0.5 })
material.roughnessNode = uniform(roughness)

// ✅ Memoize the uniform once, drive it via onChange
const uniforms = useMemo(() => ({ roughness: uniform(0.5) }), [])
useControls({
  roughness: { value: 0.5, onChange: (v) => { uniforms.roughness.value = v } },
})
material.roughnessNode = uniforms.roughness
```

## Reuse THREE objects

For Color/Vector uniforms, mutate in place instead of allocating new instances per frame — same rule as any R3F code, but worth restating because TSL `uniform()` wraps a THREE object.

```tsx
// ✅ mutate the existing instance
uniforms.color.value.set('#ff8800')
uniforms.position.value.set(x, y, z)
```

## Quick checklist

When wiring a TSL material into an R3F component:

1. `useMemo` the uniforms object — once, with `[]` deps
2. Build node graph using `uniforms.*` references (stable across renders)
3. `useFrame` mutates `.value` only — no `setState`, no `new THREE.*`
4. Leva `onChange` mutates `.value` — or use `.toInput()` for auto-binding
5. Wrap JS state in `float()` / `vec2()` / `color()` before TSL ops
