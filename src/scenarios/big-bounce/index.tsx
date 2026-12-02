import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { type Group, PerspectiveCamera } from 'three'
import { CinematicEffects } from '../../engine/CinematicEffects'
import { planckTime } from '../../engine/physics/constants'
import { formatSeconds } from '../../engine/physics/format'
import { deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { keyframes } from '../../engine/mapping'
import { getProgress } from '../../engine/timeline'
import type { Scenario } from '../../engine/types'
import { type GalaxyInstances, makeCosmicWeb } from '../../engine/universe/cosmicWeb'
import { createDeepFieldMaterial, DeepField } from '../../engine/universe/DeepField'
import { makeSpiralGalaxy } from '../../engine/universe/makeGalaxy'
import { createSkyStarsMaterial, SkyStars } from '../../engine/universe/SkyStars'
import { StarCloudPoints } from '../../engine/universe/StarCloudPoints'
import { createStarMaterial } from '../../engine/universe/starMaterial'
import { useShots } from '../../engine/useShots'
import { Flow } from './Flow'
import { FirstStars } from './FirstStars'
import { Gas } from './Gas'
import { Lens } from './Lens'
import { getLook } from './look'
import { Network } from './Network'
import { BOUNCE_END, BOUNCE_START, DURATION, createState, stateAt, timeAt } from './physics'
import { Sky } from './Sky'
import { sound } from './sound'

const nextSeed = deriveSeed(sessionSeed, 'the next universe')

/** The galaxy cluster nearest the middle of the web: home sits in it, like ours sits near Virgo. */
const homeCluster = (web: GalaxyInstances) =>
  web.clusters.reduce((best, c) => (Math.hypot(...c) < Math.hypot(...best) ? c : best))

/** Moves the web so the home cluster stays centred while space shrinks or grows. */
function centreOn(group: Group | null, cluster: [number, number, number], spacing: number) {
  group?.position.set(-cluster[0] * spacing, -cluster[1] * spacing, -cluster[2] * spacing)
}

/** Our universe: home galaxy, its night sky, and the cosmic web around it. */
function OldUniverse() {
  const group = useRef<Group>(null)
  const home = useRef<Group>(null)
  // Stars drawn ~3x their default size: each point stands for a crowd of stars, so the disk glows.
  const galaxy = useMemo(() => makeSpiralGalaxy({ seed: sessionSeed, stars: 70_000, scaleLength: 0.004, starSize: 0.000045 }), [])
  const galaxyMaterial = useMemo(() => createStarMaterial(), [])
  const webGroup = useRef<Group>(null)
  // ~0.017 galaxies per cubic Mpc, close to the real density of bright galaxies,
  // so the fall shows a crowd rather than a scatter.
  const web = useMemo(() => makeCosmicWeb(sessionSeed, { count: 24_000, radius: 70 }), [])
  const cluster = useMemo(() => homeCluster(web), [web])
  const webMaterial = useMemo(() => createDeepFieldMaterial(sessionSeed), [])
  const skyMaterial = useMemo(() => createSkyStarsMaterial(), [])

  useEffect(
    () => () => {
      webMaterial.uniforms.uAtlas.value.dispose()
      webMaterial.dispose()
      skyMaterial.dispose()
    },
    [webMaterial, skyMaterial],
  )

  useFrame(() => {
    const look = getLook(getProgress())
    if (group.current) group.current.visible = look.oldVisible
    if (!look.oldVisible) return
    const u = webMaterial.uniforms
    u.uExpansion.value = look.webSpacing
    u.uSizeScale.value = look.webSize
    u.uOpacity.value = look.webOpacity
    u.uTint.value.setScalar(look.webTint)
    centreOn(webGroup.current, cluster, look.webSpacing)
    // Once faded out, the crowd is still thousands of huge overlapping sprites: skip drawing them.
    if (webGroup.current) webGroup.current.visible = look.webOpacity > 0.002
    if (home.current) home.current.visible = look.homeOpacity > 0.004
    galaxyMaterial.uniforms.uOpacity.value = look.homeOpacity
    home.current?.scale.setScalar(look.homeScale)
    // The galaxy turns ~50 times before the turnaround; shown as one slow turn.
    home.current?.rotation.set(0, -look.p * 4, 0)
    skyMaterial.uniforms.uOpacity.value = look.skyStarsOpacity
  })

  return (
    <group ref={group}>
      <SkyStars seed={sessionSeed} material={skyMaterial} />
      <group ref={home}>
        <StarCloudPoints cloud={galaxy} material={galaxyMaterial} />
      </group>
      <group ref={webGroup}>
        <DeepField galaxies={web} material={webMaterial} />
      </group>
    </group>
  )
}

/** The universe after the bounce: first stars, then a new cosmic web and a new home. */
function NewUniverse() {
  const group = useRef<Group>(null)
  const home = useRef<Group>(null)
  const webGroup = useRef<Group>(null)
  const web = useMemo(() => makeCosmicWeb(nextSeed), [])
  const cluster = useMemo(() => homeCluster(web), [web])
  const webMaterial = useMemo(() => createDeepFieldMaterial(nextSeed), [])
  const galaxy = useMemo(
    () => makeSpiralGalaxy({ seed: nextSeed, stars: 70_000, scaleLength: 0.0035, arms: 3, starSize: 0.00004 }),
    [],
  )
  const galaxyMaterial = useMemo(() => createStarMaterial(), [])
  const skyMaterial = useMemo(() => createSkyStarsMaterial(), [])

  useEffect(
    () => () => {
      webMaterial.uniforms.uAtlas.value.dispose()
      webMaterial.dispose()
      skyMaterial.dispose()
    },
    [webMaterial, skyMaterial],
  )

  useFrame(() => {
    const look = getLook(getProgress())
    if (group.current) group.current.visible = look.newVisible
    if (!look.newVisible) return
    const u = webMaterial.uniforms
    u.uExpansion.value = look.newWebSpacing
    u.uSizeScale.value = look.newWebSize
    u.uOpacity.value = look.newWebOpacity
    u.uTint.value.setRGB(...look.newTint)
    centreOn(webGroup.current, cluster, look.newWebSpacing)
    galaxyMaterial.uniforms.uOpacity.value = look.newHomeOpacity
    home.current?.scale.setScalar(look.newHomeScale)
    if (home.current) home.current.visible = look.newHomeOpacity > 0.002
    skyMaterial.uniforms.uOpacity.value = look.newHomeOpacity
  })

  return (
    <group ref={group}>
      <SkyStars seed={nextSeed} material={skyMaterial} />
      <group ref={home} rotation={[0.5, 0.3, -0.25]}>
        <StarCloudPoints cloud={galaxy} material={galaxyMaterial} />
      </group>
      <group ref={webGroup}>
        <Gas web={web} seed={nextSeed} />
        <FirstStars web={web} seed={nextSeed} />
        <DeepField galaxies={web} material={webMaterial} />
      </group>
    </group>
  )
}

type Drift = { autoRotate: boolean; autoRotateSpeed: number }

/** How fast the camera drifts around its target at each moment (orbit speed units). */
const driftSpeed = keyframes([
  [0, 1.2],
  [0.085, 0.5],
  [0.28, 0.4],
  [0.44, 0.8],
  // Time stands still at the bounce, and the camera stops dead with it.
  [BOUNCE_START - 0.003, 0.8],
  [BOUNCE_START, 0],
  [BOUNCE_END, 0],
  [0.52, 0.9],
  [0.565, 2.4], // inflation: the view swings round as space explodes
  [0.607, 0.6],
  [0.76, 0.5],
  [0.9, 0.8],
  [1, 0.6],
])

function CameraWork() {
  const controls = useThree((s) => s.controls) as Drift | null
  const camera = useThree((s) => s.camera)
  useFrame(() => {
    const p = getProgress()
    if (controls) controls.autoRotateSpeed = driftSpeed(p)
    const { fov } = getLook(p)
    if (camera instanceof PerspectiveCamera && camera.fov !== fov) {
      camera.fov = fov
      camera.updateProjectionMatrix()
    }
  })
  return null
}

function Scene() {
  useShots([
    // Our home galaxy, today, close enough to fill the view.
    { at: 0, target: [0, 0, 0], position: [0.017, 0.011, 0.029], minDistance: 0.004, maxDistance: 300 },
    // Pull back: our galaxy and its neighbours.
    { at: 0.0425, target: [0, 0, 0], position: [0.032, 0.017, 0.058], minDistance: 0.004, maxDistance: 300 },
    // The fall: back out to the home cluster to watch it pull together.
    { at: 0.085, target: [0, 0, 0], position: [1.5, 0.75, 2.7], minDistance: 0.004, maxDistance: 300 },
    // The sky catches fire: closer, as galaxies crowd in.
    { at: 0.17, target: [0, 0, 0], position: [3.5, 1.6, 6.5], minDistance: 0.004, maxDistance: 300 },
    // Inside the fireball.
    { at: 0.254, target: [0, 0, 0], position: [0.6, 0.9, 5.2], minDistance: 0.2, maxDistance: 20 },
    // Space turns grainy, then the bounce, up close.
    { at: 0.325, target: [0, 0, 0], position: [1.2, 1.1, 6.4], minDistance: 0.2, maxDistance: 20 },
    // Our whole visible universe is now a ball of quantum geometry a few thousand km across.
    { at: 0.414, target: [0, 0, 0], position: [3.2, 2.0, 8.2], minDistance: 0.2, maxDistance: 20 },
    // The squeeze: a slow push in while the view widens around it.
    { at: 0.445, target: [0, 0, 0], position: [2.9, 1.8, 7.3], minDistance: 0.2, maxDistance: 20 },
    // Thrown back out, the new fire, first light.
    { at: 0.502, target: [0, 0, 0], position: [-0.8, 0.5, 5.4], minDistance: 0.2, maxDistance: 20 },
    { at: 0.607, target: [0, 0, 0], position: [1.6, -0.6, 5.0], minDistance: 0.2, maxDistance: 20 },
    { at: 0.69, target: [0, 0, 0], position: [0.4, 0.4, 4.2], minDistance: 0.2, maxDistance: 20 },
    // A new cosmic web, then a new home galaxy.
    { at: 0.765, target: [0, 0, 0], position: [3.3, 1.45, 5.8], minDistance: 0.004, maxDistance: 300 },
    { at: 0.9, target: [0, 0, 0], position: [0.022, 0.016, 0.037], minDistance: 0.004, maxDistance: 300 },
  ])

  return (
    <>
      <CameraWork />
      <Sky seed={sessionSeed} />
      <OldUniverse />
      <Flow seed={sessionSeed} />
      <Network seed={sessionSeed} />
      <NewUniverse />
      <CinematicEffects bloom={0.9} bloomThreshold={0.2}>
        <Lens />
      </CinematicEffects>
    </>
  )
}

// --- Clock ------------------------------------------------------------------

const clockState = createState()

function formatSpan(t: number) {
  const abs = Math.abs(t)
  if (abs < 1000 * planckTime) return `${Number((abs / planckTime).toPrecision(2))} Planck times`
  return formatSeconds(abs)
}

const scenario: Scenario = {
  durationSeconds: DURATION,
  chapters: [
    // DESI 2025 hints that dark energy is weakening (DESI DR2, arXiv:2503.14738).
    { at: 0, title: 'Today', fact: 'Dark energy may be running out.' },
    // In a shrinking universe every distant galaxy is blueshifted, coming closer.
    { at: 0.085, title: 'The fall', fact: 'Every galaxy is now falling toward us.' },
    // The background radiation passes the Sun's 5,772 K surface temperature.
    { at: 0.19, title: 'The sky catches fire', fact: 'Soon the whole sky outshines the Sun.' },
    // The crunch sequence of 04 research: stars, atoms, nuclei and nucleons dissolve in turn.
    { at: 0.262, title: 'Everything melts', fact: 'Stars, atoms, then protons come apart.' },
    { at: 0.33, title: 'Space turns grainy', fact: 'Here, space itself comes in pieces.' },
    // 5 ml at 0.41 Planck densities is ~1e91 kg; today's visible universe holds ~1e54 kg.
    // Early enough that the words are gone before the held instant: that one is shown bare.
    { at: 0.405, title: 'The bounce', fact: "A teaspoon outweighs today's visible universe." },
    { at: BOUNCE_END, title: 'Rebound', fact: 'Gravity turns into a push.' },
    // ~60 e-folds (Ashtekar & Sloan 2011), over until ~8e-37 s.
    { at: 0.565, title: 'Inflation', fact: 'Space grows 10²⁶ times in 10⁻³⁶ seconds.' },
    { at: 0.715, title: 'First light', fact: 'The fog clears, 380,000 years after the bounce.' },
    // Population III stars: tens to hundreds of solar masses (Bromm & Larson 2004).
    { at: 0.79, title: 'First stars', fact: 'The first stars weigh hundreds of Suns.' },
    { at: 0.9, title: 'Full circle', fact: 'Maybe our own Big Bang was a bounce.' },
  ],
  clock: (p) => {
    const { t } = stateAt(timeAt(p), clockState)
    if (t === 0) return 'The bounce'
    return t < 0 ? `${formatSpan(t)} to the bounce` : `${formatSpan(t)} after the bounce`
  },
  sound,
  // The last of the squeeze, the held instant, the rebound. Its middle frame (the
  // tile's still image) lands on the lattice being thrown back out.
  preview: { from: 0.462, to: 0.568 },
  Scene,
}

export default scenario
