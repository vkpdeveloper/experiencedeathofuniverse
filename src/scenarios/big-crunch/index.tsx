import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { type Group, type Mesh, type Points, Vector3 } from 'three'
import { clamp, keyframes, smoothstep } from '../../engine/mapping'
import { relativeLuminance } from '../../engine/physics/blackbody'
import { formatTemperature, formatYears, powerOfTen } from '../../engine/physics/format'
import { createRng, deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import type { Scenario } from '../../engine/types'
import { makeCosmicWeb } from '../../engine/universe/cosmicWeb'
import { DeepField } from '../../engine/universe/DeepField'
import { type Shot, useShots } from '../../engine/useShots'
import { Effects } from './Effects'
import { createGalaxyMaterial } from './galaxies'
import { brightnessSlope, screenBrightness } from './light'
import { buildLocalGroup } from './localGroup'
import { cosmicState, facts, progressAtTemperature, progressAtYearsFromNow, T_CMB } from './model'
import { createSkyMaterial, Sky } from './Sky'
import { createStar, createStarSea } from './star'

/** The close-up star is drawn this many scene units per stellar radius. */
const STAR_SCALE = 0.01
const STAR_PHASE = 0.415

/** Timeline moments, placed where the physics puts them. */
const at = {
  accelerationEnds: progressAtYearsFromNow(facts.accelerationEndsYears),
  turnaround: progressAtYearsFromNow(facts.turnaroundYears),
  fallingBack: progressAtYearsFromNow(facts.turnaroundYears + 2.2e9),
  clustersMerge: progressAtTemperature(T_CMB / 0.2),
  freezing: progressAtTemperature(273.15),
  sunSurface: progressAtTemperature(5772),
  matterBreaks: progressAtTemperature(1e6),
  quarks: progressAtTemperature(1.7e12),
  end: progressAtTemperature(1.9e15),
}

function Scene() {
  const web = useMemo(() => makeCosmicWeb(sessionSeed), [])
  const galaxies = useMemo(() => createGalaxyMaterial(sessionSeed, web), [web])
  const local = useMemo(() => buildLocalGroup(sessionSeed), [])
  const skyMaterial = useMemo(() => createSkyMaterial(), [])
  const star = useMemo(() => createStar(skyMaterial.uniforms.uLut.value), [skyMaterial])
  const sea = useMemo(() => createStarSea(sessionSeed), [])
  // A random ordinary star to stand next to at the end (G and K types).
  const starTemp = useMemo(() => createRng(deriveSeed(sessionSeed, 'our-star')).range(4900, 6400), [])

  useEffect(() => () => galaxies.dispose(), [galaxies])
  useEffect(() => () => local.dispose(), [local])
  useEffect(
    () => () => {
      star.geometry.dispose()
      star.material.dispose()
      sea.geometry.dispose()
      sea.material.dispose()
    },
    [star, sea],
  )

  const shots = useMemo<Shot[]>(() => {
    // Look down at an angle onto the plane of Andromeda's orbit.
    const normal = new Vector3().crossVectors(local.side, local.direction).normalize()
    if (normal.y < 0) normal.negate()
    // Wide while Andromeda falls in, then close for the collision.
    const infallTarget = local.direction.clone().multiplyScalar(0.2).addScaledVector(local.side, 0.07)
    const infallCamera = infallTarget.clone().addScaledVector(normal, 0.62).addScaledVector(local.side, 0.1)
    const mergerTarget = local.side.clone().multiplyScalar(0.03)
    const mergerCamera = mergerTarget.clone().addScaledVector(normal, 0.21).addScaledVector(local.side, 0.05)
    return [
      { at: 0, target: [0, 0, 0], position: [0.017, 0.011, 0.038], minDistance: 0.003, maxDistance: 80 },
      { at: 0.035, target: infallTarget.toArray(), position: infallCamera.toArray(), minDistance: 0.003, maxDistance: 80 },
      { at: 0.058, target: mergerTarget.toArray(), position: mergerCamera.toArray(), minDistance: 0.003, maxDistance: 80 },
      { at: 0.115, target: [0, 0, 0], position: [13, 6, 21], minDistance: 0.5, maxDistance: 500 },
      { at: 0.3, target: [0, 0, 0], position: [0.03, 0.012, 0.06], minDistance: 0.003, maxDistance: 60 },
      { at: STAR_PHASE, target: [0, 0, 0], position: [0.024, 0.009, 0.05], minDistance: 0.013, maxDistance: 1 },
      { at: 0.62, target: [0, 0, 0], position: [-0.036, 0.016, 0.04], minDistance: 0.013, maxDistance: 1 },
      { at: 0.8, target: [0, 0, 0], position: [0.01, 0.05, -0.03], minDistance: 0.013, maxDistance: 1 },
    ]
  }, [local])
  useShots(shots)

  const deepGroup = useRef<Group>(null)
  const localPoints = useRef<Points>(null)
  const seaPoints = useRef<Points>(null)
  const starMesh = useRef<Mesh>(null)
  const skyGroup = useRef<Group>(null)
  const glow = useRef(0)

  useFrame((state) => {
    const p = getProgress()
    const s = cosmicState(p)
    const sky = s.temperature
    const skyBrightness = screenBrightness(sky)
    const time = state.clock.elapsedTime
    glow.current = smoothstep(0.004, 0.06, skyBrightness)

    // Galaxies: the cosmic web and our Local Group, until we dive in among the stars.
    const galaxyFade = 1 - smoothstep(0.405, 0.432, p)
    if (deepGroup.current) deepGroup.current.visible = galaxyFade > 0
    if (localPoints.current) localPoints.current.visible = galaxyFade > 0
    if (galaxyFade > 0) {
      galaxies.update(s)
      const u = galaxies.material.uniforms
      u.uOpacity.value = galaxyFade
      u.uSizeScale.value = webSize(p)
      local.update(s.yearsFromNow)
      local.material.uniforms.uOpacity.value = galaxyFade
    }

    // The sea of stars galaxies dissolve into. It fades like stars at dawn once
    // the sky itself starts to glow.
    const seaOpacity = smoothstep(0.395, 0.43, p) * (1 - smoothstep(0.004, 0.04, skyBrightness))
    if (seaPoints.current) seaPoints.current.visible = seaOpacity > 0
    const su = sea.material.uniforms
    su.uOpacity.value = seaOpacity
    su.uReveal.value = 0.2 + 0.85 * smoothstep(0.4, 0.47, p)
    su.uBoost.value = 1 + 1.5 * smoothstep(0.42, 0.47, p)
    su.uPixelRatio.value = state.viewport.dpr

    // Our star, cooked by the sky.
    const starFade = smoothstep(STAR_PHASE + 0.003, STAR_PHASE + 0.02, p)
    const look = starLook(starTemp, sky, skyBrightness)
    const mesh = starMesh.current
    if (mesh) {
      mesh.visible = starFade * look.opacity > 0
      mesh.scale.setScalar(STAR_SCALE * look.radius)
    }
    const st = star.material.uniforms
    st.uLogT.value = Math.log10(look.temperature)
    st.uBrightness.value = look.brightness
    st.uSlope.value = clamp(brightnessSlope(look.temperature), 1.2, 6)
    st.uOpacity.value = starFade * look.opacity
    st.uBoil.value = look.boil
    st.uTime.value = time

    // The sky: the Big Bang's afterglow, heated by the collapse.
    const iris = p < 0.985 ? 2 : 1 - (p - 0.985) / 0.015
    if (skyGroup.current) skyGroup.current.visible = skyBrightness > 0
    const k = skyMaterial.uniforms
    k.uLogT.value = Math.log10(sky)
    k.uBrightness.value = skyBrightness
    k.uSlope.value = clamp(brightnessSlope(sky), 3.2, 9)
    k.uRipple.value = rippleAt(p)
    k.uZoom.value = 0.25 * Math.log2(1 / s.a)
    k.uFilaments.value = smoothstep(0.84, 0.95, p)
    k.uIris.value = iris
    k.uTime.value = time
  })

  return (
    <>
      <group ref={skyGroup}>
        <Sky material={skyMaterial} />
      </group>
      <points ref={seaPoints} geometry={sea.geometry} material={sea.material} frustumCulled={false} renderOrder={-999} />
      <group ref={deepGroup}>
        <DeepField galaxies={web} material={galaxies.material} />
      </group>
      <points ref={localPoints} geometry={local.geometry} material={local.material} frustumCulled={false} />
      <mesh ref={starMesh} geometry={star.geometry} material={star.material} frustumCulled={false} />
      <Effects glow={() => glow.current} />
    </>
  )
}

/** Galaxies are drawn larger in the wide view of the cosmic web so they read. */
const webSize = keyframes([
  [0, 1],
  [0.11, 1],
  [0.125, 22],
  [0.29, 22],
  [0.31, 1],
])

/** Temperature ripples on the sky grow as the collapse gets more violent. */
const rippleAt = keyframes([
  [0.42, 0.12],
  [0.55, 0.13],
  [0.62, 0.15],
  [0.8, 0.15],
  [0.95, 0.19],
  [1, 0.22],
])

/**
 * How the star looks against a sky at temperature `sky` (Rees 1969): it swells
 * as the sky reaches its surface temperature, then its outer layers boil off
 * and the surface is pushed inward. It stays cooler than the sky, so it shows
 * as a dark disc, until the sky reaches stellar-core temperatures (~1.5e7 K)
 * and the leftover nuclear fuel ignites.
 */
function starLook(starTemp: number, sky: number, skyBrightness: number) {
  const swell = sky < starTemp ? 1 + 0.25 * smoothstep(0.7 * starTemp, starTemp, sky) : 1.25 * (starTemp / sky) ** 0.2
  const logSky = Math.log10(sky)
  const ignite = smoothstep(6.9, 7.18, logSky)
  const gone = smoothstep(7.18, 7.55, logSky)
  let temperature = sky <= starTemp ? starTemp : Math.max(starTemp, 0.6 * sky)
  let brightness: number
  if (temperature >= sky) {
    // Hotter than the sky: it shines on top of the glow, more so the cooler the sky.
    brightness = screenBrightness(temperature) * (1 + 1.2 * smoothstep(0, 0.6, 1 - sky / temperature))
  } else {
    // Cooler than its surroundings: darker than the sky by its luminance ratio,
    // on the eye's local-contrast scale.
    brightness = skyBrightness * Math.sqrt(relativeLuminance(temperature, sky))
  }
  if (ignite > 0) {
    temperature *= 1 + 3 * ignite
    brightness = Math.max(brightness, skyBrightness * (1 + 1.6 * ignite))
  }
  return {
    temperature,
    brightness,
    radius: swell * (1 + 6 * gone),
    opacity: 1 - gone,
    boil: smoothstep(0.8 * starTemp, 2 * starTemp, sky),
  }
}

/** Seconds for tiny durations, in words where possible. */
function formatTimeLeft(years: number) {
  const seconds = years * 3.15576e7
  if (seconds >= 1) return formatYears(years)
  if (seconds >= 0.01) return `${Number(seconds.toPrecision(2))} seconds`
  if (seconds >= 1e-3) return `${Number((seconds * 1e3).toPrecision(2))} thousandths of a second`
  if (seconds >= 1e-6) return `${Number((seconds * 1e6).toPrecision(2))} millionths of a second`
  if (seconds >= 1e-9) return `${Number((seconds * 1e9).toPrecision(2))} billionths of a second`
  return `${powerOfTen(seconds)} seconds`
}

function formatSize(a: number) {
  if (a >= 0.1) return `${a.toFixed(2)}× today`
  const fraction = 1 / a
  return `1/${fraction < 1e6 ? Math.round(fraction).toLocaleString('en-US') : powerOfTen(fraction)} of today`
}

function formatRate(hubble: number) {
  const sign = hubble < 0 ? '−' : ''
  const magnitude = Math.abs(hubble)
  const value = magnitude < 1e4 ? magnitude.toFixed(magnitude < 10 ? 1 : 0) : powerOfTen(magnitude)
  return `${sign}${value} km/s per Mpc`
}

function formatSky(kelvin: number) {
  const base = formatTemperature(kelvin)
  if (kelvin < 150 || kelvin > 2000) return base
  return `${base} (${Math.round(kelvin - 273.15)} °C)`
}

const scenario: Scenario = {
  durationSeconds: 110,
  chapters: [
    {
      at: 0,
      title: 'Today',
      caption: 'Our universe as it looks now, from a random corner of space. Galaxies are flying apart, faster and faster.',
    },
    {
      at: at.accelerationEnds,
      title: 'The push fades',
      caption: 'Dark energy, the push that speeds up the expansion, keeps weakening. Nearby, our galaxy and Andromeda merge.',
    },
    {
      at: at.turnaround,
      title: 'The turning point',
      caption: 'About 12 billion years from now the universe reaches its largest size, 1.7 times today. For a moment, nothing moves apart.',
    },
    {
      at: at.fallingBack,
      title: 'Falling back',
      caption: 'Dark energy now pulls instead of pushing. Galaxies fall back toward us, and their light shifts from red to blue, nearest first.',
    },
    {
      at: at.clustersMerge,
      title: 'Galaxies collide',
      caption: 'Clusters of galaxies crash into each other. Light from every direction is squeezed bluer and brighter.',
    },
    {
      at: at.freezing,
      title: 'The sky heats up',
      caption: 'Galaxies have melted into one sea of stars. The Big Bang’s faint afterglow is squeezed hotter: the night sky warms past 0 °C, then glows red.',
    },
    {
      at: at.sunSurface,
      title: 'Hotter than the Sun',
      caption: 'A month before the end, the whole sky is as hot as the Sun’s surface. Stars can’t cool off: they fade into the glare, then darken and boil away.',
    },
    {
      at: at.matterBreaks,
      title: 'Matter comes apart',
      caption: 'In the last second, star cores explode, atoms are stripped bare, and then the nuclei at their hearts are smashed apart.',
    },
    {
      at: at.quarks,
      title: 'Quark soup',
      caption: 'Protons and neutrons melt into quarks and gluons, less than a billionth of a billionth of a second before the end.',
    },
    {
      at: at.end,
      title: 'The end',
      caption: 'All of space is crushed toward infinite density, about 19 billion years from today. Our laws of physics stop here.',
    },
  ],
  readouts: (p) => {
    const s = cosmicState(p)
    return [
      { label: 'Time to the crunch', value: formatTimeLeft(s.yearsLeft) },
      { label: 'Size of the universe', value: formatSize(s.a) },
      { label: 'Expansion rate', value: formatRate(s.hubble) },
      { label: 'Sky temperature', value: formatSky(s.temperature) },
    ]
  },
  Scene,
}

export default scenario
