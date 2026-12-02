import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { Color, type Group, TorusGeometry, Vector3 } from 'three'
import { CinematicEffects } from '../../engine/CinematicEffects'
import { smoothstep } from '../../engine/mapping'
import { integrateExpansion, lambdaCdm } from '../../engine/physics/cosmology'
import { createRng, deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import type { Scenario } from '../../engine/types'
import { makeCosmicWeb } from '../../engine/universe/cosmicWeb'
import { createDeepFieldMaterial, DeepField } from '../../engine/universe/DeepField'
import type { Shot } from '../../engine/useShots'
import { useDirector } from './director'
import { Body, type BodyState } from './Body'
import { Halo, HALO_RADIUS } from './Halo'
import { Nebula } from './Nebula'
import { createNoiseTexture } from './noise'
import {
  blackHole,
  CH,
  EMBER_START,
  emberColor,
  emberGain,
  ends,
  formatTime,
  human,
  massFraction,
  moon,
  neutronStar,
  whiteDwarf,
  whiteDwarfThermal,
  yearsAt,
} from './physics'
import { createBandMaterial, createSkyMaterial, galacticPlane, type Lens, Sky } from './Sky'
import { createBodyMaterial } from './shaders'
import { sound } from './sound'

// Everything Evaporates: a close tour of objects glowing themselves away by
// gravitational pair production (Wondrak, van Suijlekom & Falcke 2023, 2025),
// each on its published timescale. It opens inside the planetary nebula of a
// newborn white dwarf, then watches the stars die before the glow begins.

type V3 = [number, number, number]
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k]
/** Turns a vector about the vertical axis, from +z towards +x. */
function yaw([x, y, z]: V3, degrees: number): V3 {
  const a = (degrees * Math.PI) / 180
  return [Math.cos(a) * x + Math.sin(a) * z, y, Math.cos(a) * z - Math.sin(a) * x]
}

// Where each object floats (arbitrary units). Each one sits a little to the
// side of the previous one, behind it as seen from that one's last shot, so
// every glide has its next subject in view (see director.ts). TURN rotates
// each object's camera offsets and key light together, keeping its look.
const WD: V3 = [0, 0, 0]
const BH: V3 = [-6, 1.8, -9.6]
const NS: V3 = [7.2, -1.8, -13.2]
const MOON: V3 = [0, -6, 40]
const TURN = { whiteDwarfGlow: -35, blackHole: -85, neutronStar: 140, whiteDwarfLast: 195, moon: 145 }
const HELMET = add(MOON, yaw([7.5, 1, 19.5], TURN.moon))
// Centred on the helmet, so the final shot pulls straight back from it.
const HALO_CENTER = HELMET
const MOON_R = 7
const HELMET_R = 0.35

const NO_HEAT = new Color(0, 0, 0)

/**
 * Bodies stay hidden until just before the camera turns to them, so they
 * never block an earlier view, then grow in over ~0.7 s.
 */
function offStage(p: number, from: number, s: BodyState) {
  if (p >= from) return false
  s.radius = 0
  s.burst = -1
  return true
}
const growIn = (p: number, from: number) => smoothstep(from, from + 0.006, p)
const APPEARS = { blackHole: 0.198, neutronStar: 0.3, moon: 0.515 }

function whiteDwarfFrame(p: number, s: BodyState) {
  const y = yearsAt(p)
  const f = massFraction(whiteDwarf, y)
  const unstable = smoothstep(ends.whiteDwarf - 0.025, ends.whiteDwarf, p)
  s.radius = Math.cbrt(f)
  s.heat = EMBER_START.whiteDwarf * (1 + 2.2 * unstable * unstable)
  s.glow = 0.9 * emberGain(p) * (1 + 2 * unstable * unstable)
  s.shed = 0.55 + 0.45 * unstable
  s.stress = unstable
  s.burst = (p - ends.whiteDwarf) / 0.035
  if (y < 1e17) whiteDwarfThermal(y, s.thermal)
  else s.thermal.copy(NO_HEAT)
}

function runawayFrame(body: typeof blackHole, from: number, end: number, brightness: number, start: number) {
  return (p: number, s: BodyState) => {
    if (offStage(p, from, s)) return
    const f = massFraction(body, yearsAt(p))
    s.stress = smoothstep(0.12, 0.75, 1 - f)
    s.radius = f * growIn(p, from)
    const heating = f > 0 ? 1 / f : 1
    s.heat = start * heating
    // Colour tracks the true heating; brightness is compressed so the end stays readable.
    s.glow = brightness * emberGain(p) * Math.min(heating, 14) ** 0.25
    s.shed = Math.min(1, 0.35 + 0.12 * heating)
    s.burst = (p - end) / 0.024
  }
}

const blackHoleFrame = runawayFrame(blackHole, APPEARS.blackHole, ends.blackHole, 0.95, EMBER_START.blackHole)
const neutronStarFrame = runawayFrame(neutronStar, APPEARS.neutronStar, ends.neutronStar, 1.1, EMBER_START.neutronStar)

function moonFrame(p: number, s: BodyState) {
  if (offStage(p, APPEARS.moon, s)) return
  const f = massFraction(moon, yearsAt(p))
  s.radius = MOON_R * Math.cbrt(f) * growIn(p, APPEARS.moon)
  s.heat = EMBER_START.cold
  s.glow = 0.55 * emberGain(p)
  s.shed = 0.7
  s.burst = (p - ends.moon) / 0.03
}

const HELMET_KEY = yaw([0.6, 0.55, 0.55], TURN.moon)
const ringMaterial = createBodyMaterial('metal', 3)
ringMaterial.uniforms.uKeyDir.value.set(...HELMET_KEY).normalize()
ringMaterial.uniforms.uKey.value = 0.45
const helmetRing = new TorusGeometry(0.56, 0.075, 16, 64)

function helmetFrame(p: number, s: BodyState) {
  if (offStage(p, APPEARS.moon, s)) return
  const f = massFraction(human, yearsAt(p))
  s.radius = HELMET_R * Math.cbrt(f) * growIn(p, APPEARS.moon)
  s.heat = EMBER_START.cold
  s.glow = 0.55 * emberGain(p)
  s.shed = 0.6
  s.burst = (p - ends.human) / 0.03
  emberColor(EMBER_START.cold, ringMaterial.uniforms.uEmber.value, s.glow)
}

// The glowing Moon behind the helmet lights its back edge, fading as the Moon shrinks.
const toMoon = new Vector3(...MOON).sub(new Vector3(...HELMET)).normalize()
function moonlight(p: number, dir: Vector3, color: Color) {
  const f = massFraction(moon, yearsAt(p))
  dir.copy(toMoon)
  emberColor(EMBER_START.cold, color, 0.9 * emberGain(p) * f ** (2 / 3))
}

// Styles (constants so effects in Body do not re-run). Each body glows and
// sheds in its own way: the black hole is a razor-thin ring of light around
// a shadow, the neutron star a bare shining surface in a fast wind, the white
// dwarf a dim crystal in slow mist, the Moon and the helmet cold, shedding dust.
const BH_GLOW = { edge: 2.4, edgeWidth: 0.014, core: 0.45, falloff: 0.11, haze: 0.07, wisps: 0.75, flow: 0.06 }
const NS_GLOW = { edge: 0.5, edgeWidth: 0.02, core: 0.3, falloff: 0.07, haze: 0.05, wisps: 0.5, flow: 0.09 }
const WD_GLOW = { core: 0.16, falloff: 0.1, haze: 0.05, wisps: 0.5, flow: 0.03, thermal: 3 }
const MOON_GLOW = { core: 0.1, falloff: 0.03, haze: 0.02, wisps: 0.8, flow: 0.02 }
const HELMET_GLOW = { core: 0.09, falloff: 0.05, haze: 0.015, wisps: 0.8, flow: 0.02 }
// About half of what a black hole makes falls back in (Wondrak+ 2023 capture cone).
const BH_SHED = { count: 3000, inward: 0.45, spawn: 1.18, reach: 2.6, rate: 0.09, size: 0.02 }
const NS_SHED = { count: 3000, spawn: 1.01, reach: 3.2, rate: 0.14, ease: 1.7, size: 0.016, brightness: 1.8 }
const WD_SHED = { count: 3000, spawn: 1.01, reach: 1.6, rate: 0.035, ease: 0.7, size: 0.018 }
const MOON_SHED = { count: 4000, spawn: 1.005, reach: 0.5, rate: 0.02, ease: 0.6, size: 0.008, brightness: 1 }
const HELMET_SHED = { count: 1500, spawn: 1.02, reach: 1.2, rate: 0.03, ease: 0.6, size: 0.016, brightness: 1.1 }
// Compact objects end in a flash of high-energy particles with a blast wave
// (Falcke+ 2025). The Moon and the helmet never explode: they thin out.
type Rgb = [number, number, number]
const BH_BURST = { count: 4000, reach: 9, color: [0.75, 0.85, 1] as Rgb, brightness: 1.1, flash: 8, ring: 0.9, size: 0.05 }
const NS_BURST = { count: 5000, reach: 7, color: [0.8, 0.88, 1] as Rgb, brightness: 0.8, flash: 4, ring: 1.2, size: 0.04 }
const WD_BURST = { count: 6000, reach: 14, color: [1, 0.92, 0.8] as Rgb, brightness: 0.9, flash: 10, ring: 1.5, size: 0.07 }
const MOON_BURST = { count: 3000, reach: 12, color: [1, 0.55, 0.3] as Rgb, brightness: 0.3, flash: 0.2, ring: 0, size: 0.1 }
const HELMET_BURST = { count: 1500, reach: 1.4, color: [1, 0.6, 0.35] as Rgb, brightness: 0.8, flash: 0.15, ring: 0, size: 0.012 }

// The black hole and the neutron star bend the light of the sky behind them.
// The black sphere we draw is the hole's shadow, 2.6 Schwarzschild radii
// wide; the neutron star is 3 of its own across (R = 6 GM/c^2).
const scratch: BodyState = { radius: 0, heat: 1, glow: 0, shed: 0, burst: -1, stress: 0, thermal: new Color() }
function radiusAt(frame: (p: number, s: BodyState) => void, p: number) {
  frame(p, scratch)
  return scratch.radius
}

// Turned three-quarters away from the camera, drifting.
const helmetFacing = add(HELMET, yaw([1.5, 0.15, 0.45], TURN.moon))
// Lit from beside the opening camera, so the cooling dwarf reads as a sphere
// while the last stars go out behind it (later it glows by itself).
const opening = planeView(sessionSeed)
const WD_KEY = opening.d.add(opening.side.multiplyScalar(0.6)).addScaledVector(opening.pole, 0.5).toArray()
const NS_KEY = yaw([-0.75, 0.55, 0.35], TURN.neutronStar)
const MOON_KEY = yaw([-0.6, 0.35, 0.7], TURN.moon)

/** Where the opening camera sits, seen from the white dwarf: along the galactic plane, so the Milky Way crosses the view. */
function planeView(seed: number) {
  const rng = createRng(deriveSeed(seed, 'evaporates-camera'))
  const { pole, u, v } = galacticPlane(seed)
  const lon = rng.range(0, Math.PI * 2)
  const lift = rng.range(0.02, 0.08)
  const d = new Vector3(...u)
    .multiplyScalar(Math.cos(lon))
    .addScaledVector(new Vector3(...v), Math.sin(lon))
    .addScaledVector(new Vector3(...pole), lift)
    .normalize()
  const side = new Vector3(...pole).cross(d).normalize()
  return { d, side, pole: new Vector3(...pole) }
}

/** A view along the galactic plane, `distance` from the white dwarf, the star set to one side. */
function planeShot(seed: number, at: number, distance: number, sideways: number): Shot {
  const { d, side: across } = planeView(seed)
  const side = across.multiplyScalar(sideways)
  const position = d.clone().multiplyScalar(distance)
  return {
    at,
    target: add(WD, [side.x, side.y + 0.1 * distance, side.z]),
    position: add(WD, [position.x, position.y, position.z]),
    minDistance: 2,
    maxDistance: 120,
  }
}

const HELMET_VIEW = yaw([0.8, 0.35, 1.3], TURN.moon)

const LENSES: Lens[] = [
  { position: BH, rs: (p) => radiusAt(blackHoleFrame, p) / 2.6 },
  { position: NS, rs: (p) => radiusAt(neutronStarFrame, p) / 3 },
]

const SHOTS: Shot[] = [
  // Close on the newborn white dwarf inside its nebula, then back to see the
  // sky, then in again as the stars die behind it.
  planeShot(sessionSeed, CH.today, 10, 0.7),
  planeShot(sessionSeed, 0.028, 16, 1.6),
  planeShot(sessionSeed, 0.075, 6.5, 0.3),
  // Swings round as the ember lights, so the dwarf's dark side is never seen unlit.
  { at: 0.145, target: WD, position: add(WD, yaw([4.6, -0.9, 3.9], TURN.whiteDwarfGlow)), minDistance: 1.4, maxDistance: 80 },
  { at: 0.205, target: BH, position: add(BH, yaw([2.6, 1.1, 6.4], TURN.blackHole)), minDistance: 1.6, maxDistance: 80 },
  { at: 0.262, target: BH, position: add(BH, yaw([1.3, 0.5, 3.1], TURN.blackHole)), minDistance: 0.4, maxDistance: 80 },
  // Each next glide starts while the last burst is still bright.
  { at: 0.313, target: NS, position: add(NS, yaw([2.4, 1.0, 6.0], TURN.neutronStar)), minDistance: 1.4, maxDistance: 80 },
  { at: 0.36, target: NS, position: add(NS, yaw([0.75, 0.3, 1.8], TURN.neutronStar)), minDistance: 0.2, maxDistance: 80 },
  { at: 0.401, target: WD, position: add(WD, yaw([-3.2, 1.2, 5.6], TURN.whiteDwarfLast)), minDistance: 1.4, maxDistance: 80 },
  { at: 0.522, target: MOON, position: add(MOON, yaw([9, 3, 26], TURN.moon)), minDistance: 9, maxDistance: 200 },
  { at: CH.you, target: HELMET, position: add(HELMET, HELMET_VIEW), minDistance: 0.2, maxDistance: 60 },
  // Closer as the helmet shrinks, so it stays the subject.
  { at: 0.705, target: HELMET, position: add(HELMET, scale(HELMET_VIEW, 0.6)), minDistance: 0.2, maxDistance: 60 },
  { at: 0.735, target: HELMET, position: add(HELMET, scale(HELMET_VIEW, 0.4)), minDistance: 0.2, maxDistance: 60 },
  {
    at: 0.761,
    target: HALO_CENTER,
    position: add(HALO_CENTER, [HALO_RADIUS * 1.3, HALO_RADIUS * 0.6, HALO_RADIUS * 1.8]),
    minDistance: 100,
    maxDistance: 8000,
  },
]

// Today's expansion carries distant galaxies out of sight within ~1e11 yr.
const expansion = integrateExpansion(lambdaCdm(), { untilGyr: 300, steps: 3000 })

/** Distant galaxies, kept at infinity by following the camera. Units are Mpc. */
function DistantGalaxies() {
  const galaxies = useMemo(() => makeCosmicWeb(sessionSeed), [])
  const material = useMemo(() => {
    const m = createDeepFieldMaterial(sessionSeed)
    // Larger than true size so the distant galaxies read on a phone.
    m.uniforms.uSizeScale.value = 1.8
    return m
  }, [])
  const group = useRef<Group>(null)
  useEffect(
    () => () => {
      material.uniforms.uAtlas.value.dispose()
      material.dispose()
    },
    [material],
  )
  useFrame(({ camera }) => {
    const y = yearsAt(getProgress())
    const opacity = 1 - smoothstep(10.2, 11.4, Math.log10(1 + y))
    if (!group.current) return
    group.current.visible = opacity > 0
    group.current.position.copy(camera.position)
    material.uniforms.uExpansion.value = expansion.aAt(y / 1e9)
    material.uniforms.uOpacity.value = opacity
  })
  return (
    <group ref={group}>
      <DeepField galaxies={galaxies} material={material} />
    </group>
  )
}

function Scene() {
  const noise = useMemo(() => createNoiseTexture(deriveSeed(sessionSeed, 'evaporates-noise')), [])
  const sky = useMemo(() => createSkyMaterial(), [])
  const band = useMemo(() => createBandMaterial(noise), [noise])
  useEffect(
    () => () => {
      for (const m of [sky, band]) m.dispose()
      noise.dispose()
    },
    [sky, band, noise],
  )
  useDirector(SHOTS)

  return (
    <>
      <Sky seed={sessionSeed} material={sky} band={band} emberGain={emberGain} lenses={LENSES} />
      <DistantGalaxies />
      <Nebula seed={sessionSeed} center={WD} noise={noise} />
      <Body
        kind="white-dwarf"
        noise={noise}
        seed={deriveSeed(sessionSeed, 'wd')}
        position={WD}
        frame={whiteDwarfFrame}
        keyDir={WD_KEY}
        keyLight={0.35}
        glowProfile={WD_GLOW}
        shed={WD_SHED}
        burstStyle={WD_BURST}
      />
      <Body
        kind="black-hole"
        noise={noise}
        seed={deriveSeed(sessionSeed, 'bh')}
        position={BH}
        frame={blackHoleFrame}
        glowProfile={BH_GLOW}
        shed={BH_SHED}
        burstStyle={BH_BURST}
      />
      <Body
        kind="neutron-star"
        noise={noise}
        seed={deriveSeed(sessionSeed, 'ns')}
        position={NS}
        frame={neutronStarFrame}
        keyDir={NS_KEY}
        keyLight={0.4}
        glowProfile={NS_GLOW}
        shed={NS_SHED}
        burstStyle={NS_BURST}
      />
      <Body
        kind="moon"
        noise={noise}
        seed={deriveSeed(sessionSeed, 'moon')}
        position={MOON}
        frame={moonFrame}
        keyDir={MOON_KEY}
        keyLight={0.4}
        glowProfile={MOON_GLOW}
        shed={MOON_SHED}
        burstStyle={MOON_BURST}
      />
      <Body
        kind="helmet"
        noise={noise}
        seed={deriveSeed(sessionSeed, 'helmet')}
        position={HELMET}
        frame={helmetFrame}
        keyDir={HELMET_KEY}
        keyLight={0.45}
        glowProfile={HELMET_GLOW}
        shed={HELMET_SHED}
        burstStyle={HELMET_BURST}
        faceTowards={helmetFacing}
        backLight={moonlight}
      >
        <mesh geometry={helmetRing} material={ringMaterial} position={[0, -0.8, 0]} rotation={[Math.PI / 2, 0, 0]} />
      </Body>
      <Halo seed={sessionSeed} visibleFrom={0.758} center={HALO_CENTER} />
      <CinematicEffects bloom={1.0} bloomThreshold={0.1} vignette={0.6} />
    </>
  )
}

const scenario: Scenario = {
  durationSeconds: 110,
  chapters: [
    { at: CH.today, title: 'Today', fact: 'Everything that exists may slowly evaporate.' },
    // Red dwarfs live up to ~1e13 yr; star formation ends by ~1e14 yr (Adams & Laughlin 1997).
    { at: CH.starsOut, title: 'The stars go out', fact: 'The last star dies in 100 trillion years.' },
    // Wondrak, van Suijlekom & Falcke 2023: curvature alone makes particle pairs.
    { at: CH.glow, title: 'Space itself glows', fact: 'Bent space makes particles out of nothing.' },
    { at: CH.blackHole, title: 'Black holes', fact: 'Black holes last 10⁶⁷ years, then flash.' },
    // 1.44 Suns in a 12.8 km radius is ~3e17 kg/m^3: 5 ml weighs ~1.6e12 kg.
    { at: CH.neutronStar, title: 'Neutron stars', fact: 'A teaspoon of it weighs a billion tonnes.' },
    // 3.3e78 yr against 1e67 yr for a stellar black hole (Falcke+ 2025).
    { at: CH.whiteDwarf, title: 'The last dead stars', fact: 'White dwarfs outlive small black holes 300 billion times.' },
    // ~1e90 yr against ~1e67 yr for a stellar black hole: thinner things
    // evaporate more slowly. Supermassive ones (~1e96 yr) still outlast it.
    { at: CH.moon, title: 'The Moon', fact: 'The Moon outlives star-sized black holes.' },
    { at: CH.you, title: 'You', fact: 'Your body would glow away in 10⁹⁰ years.' },
    { at: CH.halo, title: 'Dark matter', fact: 'Dark matter is the very last to go.' },
    // Several published rebuttals argue a static field cannot create particles.
    { at: CH.nothing, title: 'Nothing left', fact: 'Many physicists doubt this ever happens.' },
  ],
  clock: (p) => formatTime(yearsAt(p)),
  sound,
  Scene,
  preview: { from: 0.258, to: 0.3125 },
}

export default scenario
