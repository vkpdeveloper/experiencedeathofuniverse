import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { type Group, type Mesh, type Points, Vector3 } from 'three'
import { clamp, keyframes, smoothstep } from '../../engine/mapping'
import { relativeLuminance } from '../../engine/physics/blackbody'
import { formatYears, powerOfTen } from '../../engine/physics/format'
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
import { at, CRUSH_START, STAR_PHASE } from './moments'
import { cosmicState } from './model'
import { createSkyMaterial, Sky } from './Sky'
import { soundtrack } from './sound'
import { createStar, createStarSea } from './star'

/** The close-up star is drawn this many scene units per stellar radius. */
const STAR_SCALE = 0.01
function Scene() {
  // Real galaxy density (~0.01 per cubic Mpc, bright galaxies) in a 100 Mpc ball.
  const web = useMemo(() => makeCosmicWeb(sessionSeed, { count: 40_000, radius: 100 }), [])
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

  // A portrait screen is narrow, so the merger is shot from farther back there.
  const portrait = useThree((s) => s.size.width < s.size.height)
  const shots = useMemo<Shot[]>(() => {
    const { direction, side } = local
    // Looking down at an angle onto the plane of Andromeda's orbit.
    const normal = new Vector3().crossVectors(side, direction).normalize()
    if (normal.y < 0) normal.negate()
    // Behind and above our galaxy, looking past its core toward Andromeda as it
    // falls in: the Milky Way sits mid-frame, Andromeda above it. The target stays
    // near our galaxy so it stays in view through the glides in and out.
    const homeCamera = direction.clone().multiplyScalar(-0.05).add(new Vector3(0, 0.017, 0))
    const homeTarget = direction.clone().multiplyScalar(0.012)
    // The merger is shot around the pair's midpoint (see `following` below), from
    // the side that puts their widest separation (orbit phase ~2.4, see
    // localGroup.ts) along the screen's height, so both fit a phone too.
    const widest = direction.clone().multiplyScalar(Math.cos(2.4)).addScaledVector(side, Math.sin(2.4))
    const mergerDistance = portrait ? 0.2 : 0.14
    const mergerCamera = widest
      .multiplyScalar(-mergerDistance * Math.cos(0.9))
      .addScaledVector(normal, mergerDistance * Math.sin(0.9))
    return [
      { at: 0, target: [0, 0, 0], position: [0.009, 0.007, 0.021], minDistance: 0.003, maxDistance: 80 },
      { at: 0.03, target: homeTarget.toArray(), position: homeCamera.toArray(), minDistance: 0.003, maxDistance: 80 },
      { at: 0.056, target: [0, 0, 0], position: mergerCamera.toArray(), minDistance: 0.003, maxDistance: 80 },
      // Closing in on the newborn elliptical.
      {
        at: 0.1,
        target: [0, 0, 0],
        position: mergerCamera.clone().setLength(portrait ? 0.07 : 0.05).toArray(),
        minDistance: 0.003,
        maxDistance: 80,
      },
      // Pull far out to see the whole web breathe: it swells, stops and falls back.
      // Colours stay what we see from home (the Milky Way, at the centre).
      { at: 0.13, target: [0, 0, 0], position: [105, 55, 230], minDistance: 0.5, maxDistance: 1500 },
      { at: 0.3, target: [0, 0, 0], position: [0.017, 0.008, 0.033], minDistance: 0.003, maxDistance: 60 },
      { at: STAR_PHASE, target: [0, 0, 0], position: [0.024, 0.009, 0.05], minDistance: 0.013, maxDistance: 1 },
      { at: 0.62, target: [0, 0, 0], position: [-0.036, 0.016, 0.04], minDistance: 0.013, maxDistance: 1 },
      { at: 0.8, target: [0, 0, 0], position: [0.01, 0.05, -0.03], minDistance: 0.013, maxDistance: 1 },
    ]
  }, [local, portrait])
  useShots(shots)

  const deepGroup = useRef<Group>(null)
  const localPoints = useRef<Points>(null)
  const seaPoints = useRef<Points>(null)
  const starMesh = useRef<Mesh>(null)
  const skyGroup = useRef<Group>(null)
  const glow = useRef(0)
  const controls = useThree((s) => s.controls) as { autoRotateSpeed: number } | null

  useFrame((state) => {
    const p = getProgress()
    if (controls) controls.autoRotateSpeed = driftAt(p)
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
      // Brighter in the wide view so the far, dimmed galaxies read (exaggerated).
      u.uOpacity.value = galaxyFade * (1 + 1.5 * wideView(p))
      u.uSizeScale.value = webSize(p)
      // From outside the web, nothing should fade with distance from the camera.
      u.uFadeDistance.value *= 1 + 50 * wideView(p)
      local.update(s.yearsFromNow)
      // During the merger shot the pair is drawn around its midpoint, so both
      // stay in frame as Andromeda swings past and back.
      const lu = local.material.uniforms
      const follow = following(p)
      localPoints.current?.position.copy(local.centre).multiplyScalar(-0.5 * follow * (1 - lu.uMerge.value))
      // Brighter up close so the tidal streams read (exaggerated).
      lu.uOpacity.value = galaxyFade * (1 + 1.2 * follow)
      lu.uViewportHeight.value = state.size.height * state.viewport.dpr
      lu.uPixelRatio.value = state.viewport.dpr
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
    st.uHeated.value = look.heated
    st.uSkyLogT.value = Math.log10(sky)
    st.uSkyBrightness.value = skyBrightness
    st.uTime.value = time

    // The sky: the Big Bang's afterglow, heated by the collapse.
    const iris = p < CRUSH_START ? 2 : 1 - (p - CRUSH_START) / (1 - CRUSH_START)
    if (skyGroup.current) skyGroup.current.visible = skyBrightness > 0
    const k = skyMaterial.uniforms
    k.uLogT.value = Math.log10(sky)
    k.uBrightness.value = skyBrightness * (1 + 0.2 * whiteHot(p))
    // The white-hot sky shows little colour change, so its temperature
    // ripples are shown with extra contrast there (exaggerated for form).
    k.uSlope.value = Math.max(clamp(brightnessSlope(sky), 3.2, 9), 3.2 + 2.3 * whiteHot(p))
    k.uRipple.value = rippleAt(p)
    k.uHue.value = 1 + 3 * whiteHot(p)
    k.uFocus.value = smoothstep(0.778, 0.84, p)
    k.uSurge.value = smoothstep(0.86, CRUSH_START, p) ** 1.5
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

/**
 * Galaxies are drawn larger in the wide view of the cosmic web so they read,
 * kept large while the camera dives back in, and somewhat larger as they crowd
 * in around us afterwards (exaggerated).
 */
const webSize = keyframes([
  [0, 1],
  [0.108, 1],
  [0.125, 10],
  [0.31, 10],
  [0.335, 4],
  [0.41, 4],
])

/** How fast the camera drifts round its target. Still while Andromeda falls in, faster in the web. */
const driftAt = keyframes([
  [0, 0.35],
  [0.028, 0.35],
  [0.032, 0],
  [0.054, 0],
  [0.058, 0.15],
  [0.13, 0.15],
  [0.14, 0.9],
  [0.29, 0.9],
  [0.31, 0.6],
  [0.42, 0.6],
  [0.45, 0.25],
])

const following = (p: number) => smoothstep(0.062, 0.078, p) * (1 - smoothstep(0.124, 0.132, p))

const wideView = (p: number) => smoothstep(0.11, 0.125, p) * (1 - smoothstep(0.31, 0.33, p))

const whiteHot = (p: number) => smoothstep(0.55, 0.6, p) * (1 - smoothstep(0.67, 0.73, p))

/** Temperature ripples on the sky grow as the collapse gets more violent. */
const rippleAt = keyframes([
  [0.42, 0.12],
  [0.55, 0.14],
  [0.6, 0.19],
  [0.68, 0.17],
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
    // so it shows as a black disc against the blazing sky.
    brightness = skyBrightness * relativeLuminance(temperature, sky)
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
    // How far the sky has heated the star's outer layers from outside.
    heated: smoothstep(starTemp, 2.5 * starTemp, sky) * (1 - gone),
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

const scenario: Scenario = {
  durationSeconds: 110,
  chapters: [
    { at: 0, title: 'Today', fact: 'Everything could end in 19 billion years.' },
    { at: at.accelerationEnds, title: 'The push fades', fact: 'Andromeda is falling toward us at 110 km/s.' },
    { at: at.turnaround, title: 'The turning point', fact: 'The universe stops growing at 1.7 times today.' },
    { at: at.fallingBack, title: 'Falling back', fact: 'Dark energy flips, and starts pulling us back.' },
    { at: at.clustersMerge, title: 'Galaxies collide', fact: 'Galaxy clusters collide with 7 million years left.' },
    { at: at.freezing, title: 'The sky heats up', fact: 'The night sky is now warmer than ice.' },
    { at: at.sunSurface, title: 'Hotter than the Sun', fact: 'Now the whole sky shines like the Sun.' },
    { at: at.matterBreaks, title: 'Matter comes apart', fact: 'Stars explode in the final millisecond.' },
    { at: at.quarks, title: 'Quark soup', fact: 'Protons melt into quarks and gluons.' },
    { at: at.end, title: 'The end', fact: "Every galaxy we see fits inside Jupiter's orbit." },
  ],
  clock: (p) => (p >= 1 ? 'The end' : `${formatTimeLeft(cosmicState(p).yearsLeft)} left`),
  sound: soundtrack,
  preview: { from: 0.49, to: 0.545 },
  Scene,
}

export default scenario
