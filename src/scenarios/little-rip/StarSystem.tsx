import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Line,
  LineBasicMaterial,
  LineLoop,
  Mesh,
  MeshStandardMaterial,
  PointLight,
  SphereGeometry,
} from 'three'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { createRng, deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import { buildEscapeGeometries, createEscapePointsMaterial, createEscapeTrailsMaterial, stageTransition, updateEscape } from './escape'
import { dwarf, planetOmega, planets, progressAt, progressAtK, pullRatio, releaseTime, stretchK, swell, timeAt } from './model'
import { createGlowSprite, createStarSurfaceMaterial } from './starSurface'

// Stage B, in units of 0.01 AU: a red dwarf and its seven close-packed planets
// around 9 trillion years from now. Orbits are to scale; the star (x2) and the
// planets (x30) are drawn larger than life so they can be seen at all.

export const SYSTEM_WINDOW = [0.392, 0.41, 0.515, 0.525] as const

const AU_UNITS = 100
const EARTH_RADIUS_AU = 4.2635e-5
const STAR_RADIUS = dwarf.radiusSun * 0.0046505 * AU_UNITS * 2
const PLANET_SCALE = 30
/** Innermost planet's on-screen orbital rate (radians per unit progress); the others follow Kepler's ratios. */
const PHASE_RATE = 100
/** Stretch e-folds per unit progress during this chapter (see STRETCH_RATES in model.ts). */
const STRETCH_RATE = 45
const TRAIL_POINTS = 48
const DUST_GRAINS = 14_000
const PLANET_COLORS = ['#6d5d51', '#7b6a5b', '#8a7765', '#7d8794', '#a3adb8', '#b3b8bf', '#c9ccd0']

// A thin zodiacal dust disk, like the warm dust around many real red dwarfs.
// Each grain is on its own Kepler orbit, so the outer grains let go first and
// the disk unwinds from the outside in. Shown turning at the same slowed rate as the planets.
const DUST_GLSL = /* glsl */ `
  attribute float aRate;
  vec3 orbitDust(vec3 p) {
    float a = aRate * min(uProgress, aRelease);
    float c = cos(a), s = sin(a);
    return vec3(c * p.x - s * p.z, p.y, s * p.x + c * p.z);
  }
`

function makeDust(seed: number, color: Color) {
  const rng = createRng(deriveSeed(seed, 'dust'))
  const a1 = planets[0].aAu * AU_UNITS
  const positions = new Float32Array(DUST_GRAINS * 3)
  const colors = new Float32Array(DUST_GRAINS * 3)
  const sizes = new Float32Array(DUST_GRAINS)
  const omegas = new Float64Array(DUST_GRAINS)
  const rates = new Float32Array(DUST_GRAINS)
  const w1 = planetOmega(planets[0].periodDays)
  for (let i = 0; i < DUST_GRAINS; i++) {
    // Surface density falling as 1/r between 0.7 and 14 units, with a few dense lanes.
    let r = 0.7 * (14 / 0.7) ** rng.next()
    if (rng.next() < 0.35) r = rng.pick([2.6, 4.3, 8.8]) * Math.exp(rng.normal() * 0.04)
    const phi = rng.range(0, Math.PI * 2)
    positions.set([r * Math.cos(phi), rng.normal() * 0.025 * r, r * Math.sin(phi)], i * 3)
    const kepler = (a1 / r) ** 1.5
    omegas[i] = w1 * kepler
    rates[i] = PHASE_RATE * kepler
    // Starlight falls off as 1/r^2; a grain's glow is drawn softer than that so the outer disk still shows.
    const light = 0.4 * Math.min(1, (2.5 / r) ** 0.9) * Math.exp(rng.normal() * 0.35)
    colors.set([color.r * light, color.g * light * 0.92, color.b * light * 0.85], i * 3)
    sizes[i] = 0.012
  }
  return { positions, colors, sizes, omegas, rates, count: DUST_GRAINS }
}

type PlanetState = { a: number; omega: number; release: number; phase0: number; rate: number }

/** Planet position at a progress, as polar (r, phi) in the orbital plane. Pure in p. */
function polar(pl: PlanetState, p: number): [number, number] {
  if (p < pl.release) return [pl.a * swell(pullRatio(timeAt(p), pl.omega)), pl.phase0 + pl.rate * p]
  const dk = Math.min(stretchK(p) - stretchK(pl.release), 30)
  // Angular momentum is kept, so the planet spirals out as its distance grows.
  const spin = (pl.rate * (9 / 16) * (1 - Math.exp(-2 * dk))) / (2 * STRETCH_RATE)
  return [pl.a * (4 / 3) * Math.exp(dk), pl.phase0 + pl.rate * pl.release + spin]
}

export function StarSystem() {
  const group = useRef<Group>(null)
  const light = useRef<PointLight>(null)
  const planetRefs = useRef<(Mesh | null)[]>([])

  const starColor = useMemo(() => new Color(...blackbodyRgb(dwarf.temperature)), [])
  const state = useMemo<PlanetState[]>(() => {
    const rng = createRng(deriveSeed(sessionSeed, 'planets'))
    return planets.map((pl) => {
      const omega = planetOmega(pl.periodDays)
      return {
        a: pl.aAu * AU_UNITS,
        omega,
        release: progressAt(releaseTime(omega)),
        phase0: rng.range(0, Math.PI * 2),
        rate: PHASE_RATE * (planets[0].periodDays / pl.periodDays),
      }
    })
  }, [])

  const res = useMemo(() => {
    const star = createStarSurfaceMaterial()
    star.uniforms.uIntensity.value = 1.4
    ;(star.uniforms.uColor.value as Color).copy(starColor)
    const sphere = new SphereGeometry(1, 64, 48)
    const planetMaterials = PLANET_COLORS.map((c) => new MeshStandardMaterial({ color: c, roughness: 0.95, metalness: 0, transparent: true }))
    const ringGeometry = new BufferGeometry()
    const ring = new Float32Array(256 * 3)
    for (let i = 0; i < 256; i++) {
      const a = (i / 256) * Math.PI * 2
      ring.set([Math.cos(a), 0, Math.sin(a)], i * 3)
    }
    ringGeometry.setAttribute('position', new BufferAttribute(ring, 3))
    const ringMaterials = planets.map(
      () => new LineBasicMaterial({ color: starColor.clone().multiplyScalar(0.55), transparent: true, blending: AdditiveBlending, depthWrite: false }),
    )
    const trails = planets.map(() => {
      const g = new BufferGeometry()
      g.setAttribute('position', new BufferAttribute(new Float32Array(TRAIL_POINTS * 3), 3))
      g.setAttribute('color', new BufferAttribute(new Float32Array(TRAIL_POINTS * 3), 3))
      return g
    })
    const trailMaterial = new LineBasicMaterial({ vertexColors: true, transparent: true, blending: AdditiveBlending, depthWrite: false })
    const dustCloud = makeDust(sessionSeed, starColor)
    const dust = buildEscapeGeometries(dustCloud, { aRate: { array: dustCloud.rates, size: 1 } })
    const dustOptions = { attributes: DUST_GLSL, positionChunk: 'base = orbitDust(base);' }
    const dustPoints = createEscapePointsMaterial({ ...dustOptions, fade: 0.5, minPixels: 1.3 })
    const dustTrails = createEscapeTrailsMaterial({ ...dustOptions, fade: 0.6, trailBrightness: 0.95 })
    const glowSprite = createGlowSprite()
    glowSprite.material.color.copy(starColor)
    return { star, sphere, planetMaterials, ringGeometry, ringMaterials, trails, trailMaterial, glowSprite, dust, dustPoints, dustTrails }
  }, [starColor])

  const lines = useMemo(
    () => ({
      rings: planets.map((_, i) => new LineLoop(res.ringGeometry, res.ringMaterials[i])),
      trails: planets.map((_, i) => new Line(res.trails[i], res.trailMaterial)),
    }),
    [res],
  )

  useEffect(
    () => () => {
      res.star.dispose()
      res.sphere.dispose()
      res.planetMaterials.forEach((m) => m.dispose())
      res.ringGeometry.dispose()
      res.ringMaterials.forEach((m) => m.dispose())
      res.trails.forEach((g) => g.dispose())
      res.trailMaterial.dispose()
      res.glowSprite.texture.dispose()
      res.glowSprite.material.dispose()
      res.dust.points.dispose()
      res.dust.lines.dispose()
      res.dustPoints.dispose()
      res.dustTrails.dispose()
    },
    [res],
  )

  useFrame((three) => {
    const p = getProgress()
    const g = group.current
    if (!g) return
    const stage = stageTransition(p, ...SYSTEM_WINDOW)
    g.visible = stage.visible
    if (!stage.visible) return
    g.scale.setScalar(stage.scale)
    const o = stage.opacity

    res.star.uniforms.uOpacity.value = o
    res.star.uniforms.uFlow.value = p * 40
    res.glowSprite.material.opacity = 0.9 * o
    if (light.current) light.current.intensity = 3.5 * o

    updateEscape(p, res.dustPoints, res.dustTrails)
    const du = res.dustPoints.uniforms
    du.uOpacity.value = o
    du.uSizeScale.value = stage.scale
    du.uViewportHeight.value = three.size.height * three.viewport.dpr
    du.uPixelRatio.value = three.viewport.dpr
    res.dustTrails.uniforms.uOpacity.value = o

    state.forEach((pl, i) => {
      const [r, phi] = polar(pl, p)
      const mesh = planetRefs.current[i]
      if (mesh) mesh.position.set(r * Math.cos(phi), 0, r * Math.sin(phi))
      res.planetMaterials[i].opacity = o

      const released = p >= pl.release
      {
        const ring = lines.rings[i]
        const ringScale = released ? (4 / 3) * Math.exp(Math.min(stretchK(p) - stretchK(pl.release), 3)) : r / pl.a
        ring.scale.setScalar(pl.a * ringScale)
        // A swelling orbit brightens slightly; a broken one fades out as it disperses.
        const fadeAfter = released ? Math.exp(-3 * (stretchK(p) - stretchK(pl.release))) : 1
        res.ringMaterials[i].opacity = o * fadeAfter * (0.45 + 1.6 * (ringScale - 1))
      }

      {
        const trail = lines.trails[i]
        trail.visible = released
        if (released) {
          const pos = res.trails[i].getAttribute('position') as BufferAttribute
          const col = res.trails[i].getAttribute('color') as BufferAttribute
          const kNow = stretchK(p)
          const kRel = stretchK(pl.release)
          for (let j = 0; j < TRAIL_POINTS; j++) {
            const f = j / (TRAIL_POINTS - 1)
            // Sample the path evenly in stretch, from release (f = 0) to now (f = 1).
            const [rj, pj] = polar(pl, Math.max(pl.release, progressAtK(kRel + (kNow - kRel) * f)))
            pos.setXYZ(j, rj * Math.cos(pj), 0, rj * Math.sin(pj))
            const fade = f ** 2 * 0.6
            col.setXYZ(j, starColor.r * fade, starColor.g * fade, starColor.b * fade)
          }
          pos.needsUpdate = true
          col.needsUpdate = true
        }
      }
    })
  })

  return (
    <group ref={group}>
      <mesh geometry={res.sphere} material={res.star} scale={STAR_RADIUS} />
      <sprite material={res.glowSprite.material} scale={STAR_RADIUS * 28} />
      <points geometry={res.dust.points} material={res.dustPoints} frustumCulled={false} />
      <lineSegments geometry={res.dust.lines} material={res.dustTrails} frustumCulled={false} />
      <pointLight ref={light} color={starColor} decay={0} intensity={2.6} />
      <ambientLight intensity={0.015} />
      {planets.map((pl, i) => (
        <mesh
          key={i}
          ref={(m) => {
            planetRefs.current[i] = m
          }}
          geometry={res.sphere}
          material={res.planetMaterials[i]}
          scale={pl.radiusEarth * EARTH_RADIUS_AU * AU_UNITS * PLANET_SCALE}
        />
      ))}
      {lines.rings.map((ring, i) => (
        <primitive key={`ring-${i}`} object={ring} />
      ))}
      {lines.trails.map((trail, i) => (
        <primitive key={`trail-${i}`} object={trail} />
      ))}
    </group>
  )
}
