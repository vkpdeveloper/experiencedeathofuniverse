import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { Color, Group, Mesh, SphereGeometry, Sprite } from 'three'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { createRng, deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import {
  buildEscapeGeometries,
  createEscapePointsMaterial,
  createEscapeTrailsMaterial,
  stageTransition,
  updateEscape,
} from './escape'
import { dwarf, dwarfCoreRadius, dwarfOmegaAt, dwarfSurfaceOmega, pullRatio, swell, timeAt } from './model'
import { createGlowSprite, createStarSurfaceMaterial } from './starSurface'

// Stage C, in units of the star's radius: the red dwarf's own gravity loses to
// the pull around 11.4 trillion years. Each shell lets go when a''/a reaches
// (27/256) G M(<r) / r^3, so the thin outer layers go first and the dense core
// last, about 300 billion years later.

export const STAR_WINDOW = [0.515, 0.525, 0.628, 0.645] as const

const GAS = 32_000
const FILAMENTS = 520

/** Colour temperature of gas exposed from depth x (1 = surface). Deeper layers are hotter. */
const exposedTemperature = (x: number) => dwarf.temperature + 3600 * (1 - x) ** 1.3

function makeGas(seed: number) {
  const rng = createRng(deriveSeed(seed, 'dwarf-gas'))
  // Convection cells and magnetic loops make the outflow clumpy, so gas leaves
  // in threads along a few hundred directions instead of a smooth haze.
  const roots = Array.from({ length: FILAMENTS }, () => rng.direction())
  const positions = new Float32Array(GAS * 3)
  const colors = new Float32Array(GAS * 3)
  const sizes = new Float32Array(GAS)
  const omegas = new Float64Array(GAS)
  for (let i = 0; i < GAS; i++) {
    const [rx, ry, rz] = rng.pick(roots)
    const j = 0.05
    let dx = rx + rng.normal() * j
    let dy = ry + rng.normal() * j
    let dz = rz + rng.normal() * j
    const l = Math.hypot(dx, dy, dz)
    dx /= l
    dy /= l
    dz /= l
    // Start just under the surface so unreleased gas stays hidden behind it.
    const x = 0.97 - 0.9 * rng.next() ** 1.7
    positions.set([dx * x, dy * x, dz * x], i * 3)
    omegas[i] = dwarfOmegaAt(x)
    const [r, g, b] = blackbodyRgb(exposedTemperature(x))
    const k = 1.1 * rng.range(0.6, 1.2)
    colors.set([r * k, g * k, b * k], i * 3)
    sizes[i] = rng.range(0.008, 0.02)
  }
  return { positions, colors, sizes, omegas, count: GAS }
}

export function StarDeath() {
  const group = useRef<Group>(null)
  const star = useRef<Mesh>(null)
  const glow = useRef<Sprite>(null)

  const res = useMemo(() => {
    const gas = buildEscapeGeometries(makeGas(sessionSeed))
    const surface = createStarSurfaceMaterial()
    surface.uniforms.uCells.value = 9
    const glowSprite = createGlowSprite()
    return {
      gas,
      points: createEscapePointsMaterial({ fade: 0.45, minPixels: 1.4 }),
      trails: createEscapeTrailsMaterial({ fade: 0.5, trailBrightness: 0.16 }),
      surface,
      sphere: new SphereGeometry(1, 96, 64),
      glowSprite,
      color: new Color(),
    }
  }, [])

  useEffect(
    () => () => {
      res.gas.points.dispose()
      res.gas.lines.dispose()
      res.points.dispose()
      res.trails.dispose()
      res.surface.dispose()
      res.sphere.dispose()
      res.glowSprite.texture.dispose()
      res.glowSprite.material.dispose()
    },
    [res],
  )

  useFrame((state) => {
    const p = getProgress()
    const g = group.current
    if (!g) return
    const stage = stageTransition(p, ...STAR_WINDOW)
    g.visible = stage.visible
    if (!stage.visible) return
    g.scale.setScalar(stage.scale)
    const o = stage.opacity
    const t = timeAt(p)

    // The surface swells toward 4/3 of its radius; once it lets go, what is left
    // is the still-bound core, each shell sitting at 4/3 of where it started.
    const surfaceRatio = pullRatio(t, dwarfSurfaceOmega)
    const core = dwarfCoreRadius(surfaceRatio)
    const radius = surfaceRatio < 1 ? swell(surfaceRatio) : (4 / 3) * core
    const [r, gr, b] = blackbodyRgb(exposedTemperature(core))
    res.color.setRGB(r, gr, b)
    ;(res.surface.uniforms.uColor.value as Color).copy(res.color)
    res.surface.uniforms.uIntensity.value = 0.62 + 1.2 * (1 - core)
    res.surface.uniforms.uOpacity.value = o
    res.surface.uniforms.uFlow.value = p * 30
    if (star.current) {
      star.current.scale.setScalar(Math.max(radius, 1e-4))
      star.current.visible = core > 0.02
    }
    if (glow.current) {
      glow.current.scale.setScalar(radius * 9)
      res.glowSprite.material.color.copy(res.color)
      res.glowSprite.material.opacity = o * 0.3 * Math.min(1, core * 3)
    }

    updateEscape(p, res.points, res.trails)
    res.points.uniforms.uOpacity.value = o
    res.trails.uniforms.uOpacity.value = o
    res.points.uniforms.uViewportHeight.value = state.size.height * state.viewport.dpr
    res.points.uniforms.uPixelRatio.value = state.viewport.dpr
  })

  return (
    <group ref={group}>
      <mesh ref={star} geometry={res.sphere} material={res.surface} />
      <sprite ref={glow} material={res.glowSprite.material} />
      <points geometry={res.gas.points} material={res.points} frustumCulled={false} />
      <lineSegments geometry={res.gas.lines} material={res.trails} frustumCulled={false} />
    </group>
  )
}
