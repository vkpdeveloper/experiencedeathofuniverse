import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { Color, type Group, TorusGeometry, Vector3 } from 'three'
import { CinematicEffects } from '../../engine/CinematicEffects'
import { smoothstep } from '../../engine/mapping'
import { integrateExpansion, lambdaCdm } from '../../engine/physics/cosmology'
import { formatTemperature } from '../../engine/physics/format'
import { createRng, deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import type { Readout, Scenario } from '../../engine/types'
import { makeCosmicWeb } from '../../engine/universe/cosmicWeb'
import { createDeepFieldMaterial, DeepField } from '../../engine/universe/DeepField'
import { type Shot, useShots } from '../../engine/useShots'
import { Body, type BodyState } from './Body'
import { Halo, haloModel, HALO_RADIUS } from './Halo'
import {
  blackHole,
  blackHoleRadius,
  emberColor,
  ends,
  formatMass,
  formatSize,
  formatTime,
  glowTemperature,
  halo,
  human,
  humanHeight,
  logYearsAt,
  massFraction,
  moon,
  moonRadius,
  neutronStar,
  neutronStarRadius,
  whiteDwarf,
  whiteDwarfRadius,
  whiteDwarfSurfaceT,
  whiteDwarfThermal,
  yearsAt,
} from './physics'
import { createSkyMaterial, galacticPlane, Sky } from './Sky'
import { createBodyMaterial } from './shaders'

// Everything Evaporates: a close tour of objects glowing themselves away by
// gravitational pair production (Wondrak, van Suijlekom & Falcke 2023, 2025),
// each on its published timescale.

const CH = {
  today: 0,
  starsOut: 0.06,
  glow: 0.165,
  blackHole: 0.245,
  neutronStar: 0.32,
  whiteDwarf: 0.42,
  moon: 0.535,
  you: 0.62,
  halo: 0.775,
  nothing: 0.93,
}

// Where each object floats in the scene (arbitrary units; each is framed alone).
const WD: [number, number, number] = [0, 0, 0]
const BH: [number, number, number] = [70, 12, -50]
const NS: [number, number, number] = [-60, -10, -70]
const MOON: [number, number, number] = [30, -6, 90]
const HELMET: [number, number, number] = [37.5, -5, 109.5]
const HALO_CENTER: [number, number, number] = [20, 0, 20]
const MOON_R = 7
const HELMET_R = 0.35

const add = (a: [number, number, number], b: [number, number, number]): [number, number, number] => [
  a[0] + b[0],
  a[1] + b[1],
  a[2] + b[2],
]

// The curvature glow is introduced in the third chapter and shown from then on.
const emberGain = (p: number) => smoothstep(CH.glow - 0.002, CH.glow + 0.035, p)

const NO_HEAT = new Color(0, 0, 0)

function whiteDwarfFrame(p: number, s: BodyState) {
  const y = yearsAt(p)
  const f = massFraction(whiteDwarf, y)
  const unstable = smoothstep(ends.whiteDwarf - 0.025, ends.whiteDwarf, p)
  s.radius = Math.cbrt(f)
  s.heat = 1 + 1.5 * unstable * unstable
  s.glow = 0.8 * emberGain(p) * (1 + 2 * unstable * unstable)
  s.shed = 0.55 + 0.45 * unstable
  s.burst = (p - ends.whiteDwarf) / 0.035
  if (y < 1e17) whiteDwarfThermal(y, s.thermal)
  else s.thermal.copy(NO_HEAT)
}

function runawayFrame(body: typeof blackHole, end: number, brightness: number) {
  return (p: number, s: BodyState) => {
    const f = massFraction(body, yearsAt(p))
    s.radius = f
    s.heat = f > 0 ? 1 / f : 1
    // Colour tracks the true heating; brightness is compressed so the end stays readable.
    s.glow = brightness * emberGain(p) * Math.min(s.heat, 14) ** 0.25
    s.shed = Math.min(1, 0.35 + 0.12 * s.heat)
    s.burst = (p - end) / 0.024
  }
}

const blackHoleFrame = runawayFrame(blackHole, ends.blackHole, 0.95)
const neutronStarFrame = runawayFrame(neutronStar, ends.neutronStar, 0.75)

function moonFrame(p: number, s: BodyState) {
  const f = massFraction(moon, yearsAt(p))
  s.radius = MOON_R * Math.cbrt(f)
  s.heat = 1
  s.glow = 0.55 * emberGain(p)
  s.shed = 0.7
  s.burst = (p - ends.moon) / 0.03
}

const HELMET_KEY: [number, number, number] = [0.6, 0.55, 0.55]
const ringMaterial = createBodyMaterial('metal', 3)
ringMaterial.uniforms.uKeyDir.value.set(...HELMET_KEY).normalize()
ringMaterial.uniforms.uKey.value = 0.45
const helmetRing = new TorusGeometry(0.56, 0.075, 16, 64)

function helmetFrame(p: number, s: BodyState) {
  const f = massFraction(human, yearsAt(p))
  s.radius = HELMET_R * Math.cbrt(f)
  s.heat = 1
  s.glow = 0.55 * emberGain(p)
  s.shed = 0.6
  s.burst = (p - ends.human) / 0.03
  emberColor(1, ringMaterial.uniforms.uEmber.value, s.glow)
}

// The glowing Moon behind the helmet lights its back edge, fading as the Moon shrinks.
const toMoon = new Vector3(...MOON).sub(new Vector3(...HELMET)).normalize()
function moonlight(p: number, dir: Vector3, color: Color) {
  const f = massFraction(moon, yearsAt(p))
  dir.copy(toMoon)
  emberColor(1, color, 0.9 * emberGain(p) * f ** (2 / 3))
}

// Styles (constants so effects in Body do not re-run).
const BH_GLOW = { core: 0.25, falloff: 0.18, haze: 0.08, ring: 0.9, ringRadius: 1.2, ringWidth: 0.09 }
const NS_GLOW = { core: 0.6, falloff: 0.12, haze: 0.1 }
const WD_GLOW = { core: 0.5, falloff: 0.15, haze: 0.12 }
const MOON_GLOW = { core: 0.35, falloff: 0.05, haze: 0.06 }
const HELMET_GLOW = { core: 0.3, falloff: 0.08, haze: 0.05 }
// About half of what a black hole makes falls back in (Wondrak+ 2023 capture cone).
const BH_SHED = { count: 3000, inward: 0.45, spawn: 1.2, reach: 2.6, rate: 0.09, size: 0.022 }
const NS_SHED = { count: 3000, spawn: 1.02, reach: 2.4, rate: 0.08, size: 0.022 }
const WD_SHED = { count: 3000, spawn: 1.02, reach: 2, rate: 0.05, size: 0.02 }
const MOON_SHED = { count: 4000, spawn: 1.01, reach: 0.9, rate: 0.03, size: 0.01, brightness: 1.2 }
const HELMET_SHED = { count: 1500, spawn: 1.03, reach: 1.6, rate: 0.04, size: 0.02, brightness: 1.3 }
// High-energy bursts for the compact objects, soft ones for the Moon and the helmet.
const BH_BURST = { count: 4000, reach: 9, color: [0.75, 0.85, 1] as [number, number, number], brightness: 1.1, flash: 2.5, size: 0.05 }
const NS_BURST = { count: 5000, reach: 7, color: [0.8, 0.88, 1] as [number, number, number], brightness: 0.8, flash: 2, size: 0.04 }
const WD_BURST = { count: 6000, reach: 14, color: [1, 0.92, 0.8] as [number, number, number], brightness: 0.9, flash: 2, size: 0.07 }
const MOON_BURST = { count: 3000, reach: 12, color: [1, 0.55, 0.3] as [number, number, number], brightness: 0.45, flash: 0.6, size: 0.1 }
const HELMET_BURST = { count: 1500, reach: 1.4, color: [1, 0.6, 0.35] as [number, number, number], brightness: 1, flash: 0.8, size: 0.012 }

// Turned three-quarters away from the camera, drifting.
const helmetFacing = add(HELMET, [1.5, 0.15, 0.45])

function openingShot(seed: number): Shot {
  const rng = createRng(deriveSeed(seed, 'evaporates-camera'))
  // Look along the galactic plane so the Milky Way band crosses the view.
  const { pole, u, v } = galacticPlane(seed)
  const lon = rng.range(0, Math.PI * 2)
  const lift = rng.range(-0.04, 0.06)
  const d = new Vector3(...u)
    .multiplyScalar(Math.cos(lon))
    .addScaledVector(new Vector3(...v), Math.sin(lon))
    .addScaledVector(new Vector3(...pole), lift)
    .normalize()
  // Look past the white dwarf so it sits to one side and the sky fills the frame.
  const side = new Vector3(...pole).cross(d).normalize().multiplyScalar(2.6)
  const position = d.clone().multiplyScalar(13)
  return {
    at: CH.today,
    target: add(WD, [side.x, side.y + 0.6, side.z]),
    position: add(WD, [position.x, position.y, position.z]),
    minDistance: 2,
    maxDistance: 80,
  }
}

const SHOTS: Shot[] = [
  openingShot(sessionSeed),
  { at: CH.glow, target: BH, position: add(BH, [2.6, 1.1, 6.4]), minDistance: 1.6, maxDistance: 80 },
  { at: 0.27, target: BH, position: add(BH, [1.3, 0.5, 3.1]), minDistance: 0.4, maxDistance: 80 },
  { at: CH.neutronStar, target: NS, position: add(NS, [2.4, 1.0, 6.0]), minDistance: 1.4, maxDistance: 80 },
  { at: 0.36, target: NS, position: add(NS, [0.75, 0.3, 1.8]), minDistance: 0.2, maxDistance: 80 },
  { at: CH.whiteDwarf, target: WD, position: add(WD, [-3.2, 1.2, 5.6]), minDistance: 1.4, maxDistance: 80 },
  { at: CH.moon, target: MOON, position: add(MOON, [9, 3, 26]), minDistance: 9, maxDistance: 200 },
  { at: CH.you, target: HELMET, position: add(HELMET, [0.8, 0.35, 1.3]), minDistance: 0.5, maxDistance: 60 },
  {
    at: CH.halo,
    target: HALO_CENTER,
    position: add(HALO_CENTER, [HALO_RADIUS * 1.6, HALO_RADIUS * 0.7, HALO_RADIUS * 2.2]),
    minDistance: 100,
    maxDistance: 8000,
  },
]

// Today's expansion carries distant galaxies out of sight within ~1e11 yr.
const expansion = integrateExpansion(lambdaCdm(), { untilGyr: 300, steps: 3000 })

/** Distant galaxies, kept at infinity by following the camera. Units are Mpc. */
function DistantGalaxies() {
  const galaxies = useMemo(() => makeCosmicWeb(sessionSeed), [])
  const material = useMemo(() => createDeepFieldMaterial(sessionSeed), [])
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
  const sky = useMemo(() => createSkyMaterial(), [])
  useEffect(() => () => sky.dispose(), [sky])
  useShots(SHOTS)

  return (
    <>
      <Sky seed={sessionSeed} material={sky} emberGain={emberGain} />
      <DistantGalaxies />
      <Body
        kind="white-dwarf"
        seed={deriveSeed(sessionSeed, 'wd')}
        position={WD}
        frame={whiteDwarfFrame}
        keyDir={[0.75, 0.55, 0.3]}
        keyLight={0.35}
        glowProfile={WD_GLOW}
        shed={WD_SHED}
        burstStyle={WD_BURST}
      />
      <Body
        kind="black-hole"
        seed={deriveSeed(sessionSeed, 'bh')}
        position={BH}
        frame={blackHoleFrame}
        glowProfile={BH_GLOW}
        shed={BH_SHED}
        burstStyle={BH_BURST}
      />
      <Body
        kind="neutron-star"
        seed={deriveSeed(sessionSeed, 'ns')}
        position={NS}
        frame={neutronStarFrame}
        keyDir={[-0.75, 0.55, 0.35]}
        keyLight={0.4}
        glowProfile={NS_GLOW}
        shed={NS_SHED}
        burstStyle={NS_BURST}
      />
      <Body
        kind="moon"
        seed={deriveSeed(sessionSeed, 'moon')}
        position={MOON}
        frame={moonFrame}
        keyDir={[-0.6, 0.35, 0.7]}
        keyLight={0.4}
        glowProfile={MOON_GLOW}
        shed={MOON_SHED}
        burstStyle={MOON_BURST}
      />
      <Body
        kind="helmet"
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
      <Halo seed={sessionSeed} visibleFrom={CH.halo - 0.01} center={HALO_CENTER} />
      <CinematicEffects bloom={1.0} bloomThreshold={0.1} vignette={0.6} />
    </>
  )
}

// ---------------------------------------------------------------------------
// Readouts: time, and the object we are watching.

function focusReadouts(p: number, y: number): Readout[] {
  if (p < CH.glow) {
    return [
      { label: 'White dwarf mass', value: formatMass(whiteDwarf.m0) },
      { label: 'Surface temperature', value: formatTemperature(whiteDwarfSurfaceT(y)) },
      { label: 'Size', value: formatSize(2 * whiteDwarfRadius) },
    ]
  }
  if (p < CH.neutronStar) {
    const f = massFraction(blackHole, y)
    return [
      { label: 'Black hole mass', value: formatMass(blackHole.m0 * f) },
      { label: 'Glow temperature', value: f > 0 ? formatTemperature(glowTemperature.blackHole(f)) : 'None' },
      { label: 'Size', value: formatSize(2 * blackHoleRadius * f) },
    ]
  }
  if (p < CH.whiteDwarf) {
    const f = massFraction(neutronStar, y)
    return [
      { label: 'Neutron star mass', value: formatMass(neutronStar.m0 * f) },
      { label: 'Glow temperature', value: f > 0 ? formatTemperature(glowTemperature.neutronStar(f)) : 'None' },
      // In the paper's uniform-density model the radius shrinks in step with the mass.
      { label: 'Size', value: formatSize(2 * neutronStarRadius * f) },
    ]
  }
  if (p < CH.moon) {
    const f = massFraction(whiteDwarf, y)
    return [
      { label: 'White dwarf mass', value: formatMass(whiteDwarf.m0 * f) },
      { label: 'Glow temperature', value: f > 0 ? formatTemperature(glowTemperature.whiteDwarf(f)) : 'None' },
      { label: 'Size', value: formatSize(2 * whiteDwarfRadius * Math.cbrt(f)) },
    ]
  }
  if (p < CH.you) {
    const f = massFraction(moon, y)
    return [
      { label: 'Moon mass', value: formatMass(moon.m0 * f) },
      { label: 'Glow temperature', value: f > 0 ? formatTemperature(glowTemperature.moon(f)) : 'None' },
      { label: 'Size', value: formatSize(2 * moonRadius * Math.cbrt(f)) },
    ]
  }
  if (p < CH.halo) {
    const f = massFraction(human, y)
    return [
      { label: 'Body mass', value: formatMass(human.m0 * f) },
      { label: 'Glow temperature', value: f > 0 ? formatTemperature(glowTemperature.human(f)) : 'None' },
      { label: 'Height', value: formatSize(humanHeight * Math.cbrt(f)) },
    ]
  }
  const f = haloModel(sessionSeed).massLeft(logYearsAt(p))
  const left = f > 1e-6 ? f : 0
  return [
    { label: 'Dark matter mass', value: formatMass(halo.m0 * left) },
    { label: 'Glow temperature', value: left > 0 ? formatTemperature(glowTemperature.halo(left)) : 'None' },
    { label: 'Size', value: left > 0 ? formatSize(2 * halo.radius) : 'Gone' },
  ]
}

const scenario: Scenario = {
  durationSeconds: 110,
  chapters: [
    {
      at: CH.today,
      title: 'Today',
      caption: 'The universe today, seen from a random spot in a galaxy. Beside us floats a white dwarf, the hot core left behind by a dead star.',
    },
    {
      at: CH.starsOut,
      title: 'The stars go out',
      caption: 'Over 100 trillion years every star burns out, and the white dwarf cools until it is dark. Distant galaxies drift out of sight.',
    },
    {
      at: CH.glow,
      title: 'Space itself glows',
      caption: 'In 2023 three physicists proposed that the curved space around any mass slowly makes particles, so every object leaks away. That glow is really faint radio waves, shown here in red.',
    },
    {
      at: CH.blackHole,
      title: 'Black holes',
      caption: 'Part of what a black hole makes falls back in, the rest escapes. As it shrinks it heats up and fades faster, and after about 10⁶⁷ years it is gone in a flash.',
    },
    {
      at: CH.neutronStar,
      title: 'Neutron stars',
      caption: 'A neutron star packs 1.4 Suns into a ball 26 km wide. After about 10⁶⁸ years, down to a tenth of a Sun, it explodes.',
    },
    {
      at: CH.whiteDwarf,
      title: 'The last dead stars',
      caption: 'Our white dwarf, now a cold black dwarf, is the toughest kind of dead star. It lasts about 10⁷⁸ years, then it too becomes unstable and blows apart.',
    },
    {
      at: CH.moon,
      title: 'The Moon',
      caption: 'Thinner things go slower. Rock lasts about 10⁹⁰ years, so the Moon and every planet quietly glow themselves away.',
    },
    {
      at: CH.you,
      title: 'You',
      caption: 'Anything as dense as water lasts about 10⁹⁰ years, and that includes a human body. Nothing, not even you, is permanent.',
    },
    {
      at: CH.halo,
      title: 'Dark matter',
      caption: 'Last to go are the vast clouds of dark matter that once held galaxy clusters together. Their dense middles go first, the outskirts after about 10¹³⁵ years.',
    },
    {
      at: CH.nothing,
      title: 'Nothing left',
      caption: 'No object of any kind remains. This idea is disputed: several published rebuttals argue that unchanging gravity cannot create particles at all.',
    },
  ],
  readouts: (p) => [{ label: 'Time from now', value: formatTime(yearsAt(p)) }, ...focusReadouts(p, yearsAt(p))],
  Scene,
}

export default scenario
