import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import type { Group } from 'three'
import { CinematicEffects } from '../../engine/CinematicEffects'
import { planckDensity, planckTime } from '../../engine/physics/constants'
import { formatDistance, formatSeconds, formatTemperature, powerOfTen } from '../../engine/physics/format'
import { deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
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
import { getLook } from './look'
import { Network } from './Network'
import { createState, stateAt, timeAt, visibleUniverseDiameter } from './physics'
import { Sky } from './Sky'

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
  const galaxy = useMemo(() => makeSpiralGalaxy({ seed: sessionSeed, stars: 60_000, scaleLength: 0.004 }), [])
  const galaxyMaterial = useMemo(() => createStarMaterial(), [])
  const webGroup = useRef<Group>(null)
  const web = useMemo(() => makeCosmicWeb(sessionSeed), [])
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
    galaxyMaterial.uniforms.uOpacity.value = look.homeOpacity
    home.current?.scale.setScalar(look.homeScale)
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
  const galaxy = useMemo(() => makeSpiralGalaxy({ seed: nextSeed, stars: 60_000, scaleLength: 0.0035, arms: 3 }), [])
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
        <FirstStars web={web} seed={nextSeed} />
        <DeepField galaxies={web} material={webMaterial} />
      </group>
    </group>
  )
}

function Scene() {
  useShots([
    // Our home galaxy, today.
    { at: 0, target: [0, 0, 0], position: [0.032, 0.016, 0.05], minDistance: 0.004, maxDistance: 300 },
    // The fall: back out to watch the cosmic web pull together.
    { at: 0.09, target: [0, 0, 0], position: [5.5, 2.4, 9.5], minDistance: 0.004, maxDistance: 300 },
    // The sky catches fire: closer, as galaxies crowd in.
    { at: 0.18, target: [0, 0, 0], position: [3.5, 1.6, 6.5], minDistance: 0.004, maxDistance: 300 },
    // Inside the fireball.
    { at: 0.265, target: [0, 0, 0], position: [0.6, 0.9, 5.2], minDistance: 0.2, maxDistance: 20 },
    // Space turns grainy, then the bounce, up close.
    { at: 0.345, target: [0, 0, 0], position: [1.2, 1.1, 6.4], minDistance: 0.2, maxDistance: 20 },
    // Our whole visible universe is now a ball of quantum geometry a few thousand km across.
    { at: 0.43, target: [0, 0, 0], position: [3.2, 2.0, 8.2], minDistance: 0.2, maxDistance: 20 },
    // Thrown back out, the new fire, first light.
    { at: 0.52, target: [0, 0, 0], position: [-0.8, 0.5, 5.4], minDistance: 0.2, maxDistance: 20 },
    { at: 0.6, target: [0, 0, 0], position: [1.6, -0.6, 5.0], minDistance: 0.2, maxDistance: 20 },
    { at: 0.69, target: [0, 0, 0], position: [0.4, 0.4, 4.2], minDistance: 0.2, maxDistance: 20 },
    // A new cosmic web, then a new home galaxy.
    { at: 0.765, target: [0, 0, 0], position: [5, 2.2, 8.8], minDistance: 0.004, maxDistance: 300 },
    { at: 0.9, target: [0, 0, 0], position: [0.03, 0.022, 0.05], minDistance: 0.004, maxDistance: 300 },
  ])

  return (
    <>
      <Sky seed={sessionSeed} />
      <OldUniverse />
      <Flow seed={sessionSeed} />
      <Network seed={sessionSeed} />
      <NewUniverse />
      <CinematicEffects bloom={0.9} bloomThreshold={0.2} />
    </>
  )
}

// --- HUD numbers -----------------------------------------------------------

const readoutState = createState()

function formatTime(t: number) {
  const abs = Math.abs(t)
  if (abs === 0) return 'Now'
  if (abs < 1000 * planckTime) return `${Number((abs / planckTime).toPrecision(2))} Planck times`
  return formatSeconds(abs)
}

function formatDensity(rho: number) {
  const x = rho / planckDensity
  return x >= 0.01 ? x.toFixed(2) : powerOfTen(x)
}

function formatSize(meters: number) {
  const ly = meters / 9.4607304725808e15
  return ly >= 1e12 ? `${powerOfTen(ly)} light-years` : formatDistance(meters)
}

const scenario: Scenario = {
  durationSeconds: 110,
  chapters: [
    {
      at: 0,
      title: 'Today',
      caption: 'Our universe today, from a random corner of space. In one recent fit to the data, dark energy is fading and the expansion will stop.',
    },
    {
      at: 0.09,
      title: 'The fall',
      caption: '12.5 billion years from now, space stops growing and starts to shrink. Galaxies fall back toward each other, faster and faster.',
    },
    {
      at: 0.195,
      title: 'The sky catches fire',
      caption: 'The afterglow of the Big Bang is squeezed hotter and hotter. The sky turns red, then brighter than the Sun, and stars are cooked from outside.',
    },
    {
      at: 0.265,
      title: 'Everything melts',
      caption: 'Atoms, then atomic nuclei, then protons are torn apart. In the last instant, everything is one smooth, blinding fluid.',
    },
    {
      at: 0.345,
      title: 'Space turns grainy',
      caption: 'At the smallest scales, space is not smooth. In loop quantum gravity it is woven from tiny pieces that cannot be split, like threads in a fabric.',
    },
    {
      at: 0.44,
      title: 'The bounce',
      caption: 'At 41% of the Planck density (2 × 10⁹⁶ kg in every cubic metre), space cannot be squeezed any further. Gravity turns into a push and the collapse reverses.',
    },
    {
      at: 0.52,
      title: 'Thrown back out',
      caption: 'A new universe rushes outward. A burst of inflation stretches it about 10²⁶ times over in a split second, leaving it cold and empty.',
    },
    {
      at: 0.59,
      title: 'A new fire',
      caption: 'The energy that drove inflation turns into a blazing hot plasma. A new Big Bang has begun, and it starts to cool.',
    },
    {
      at: 0.69,
      title: 'First light',
      caption: 'After 380,000 years the plasma cools to about 3,000 degrees and turns clear. Its glow fades from orange to red, then into darkness.',
    },
    {
      at: 0.79,
      title: 'Full circle',
      caption: 'New stars and galaxies light up a universe much like ours. Whether any trace of us made it through the bounce is still an open question.',
    },
  ],
  readouts: (p) => {
    const s = stateAt(timeAt(p), readoutState)
    return [
      { label: s.t < 0 ? 'Until the bounce' : s.t > 0 ? 'Since the bounce' : 'The bounce', value: formatTime(s.t) },
      { label: 'Density (Planck = 1)', value: formatDensity(s.rho) },
      { label: 'Temperature', value: formatTemperature(s.temperature) },
      s.newScale > 0
        ? { label: 'New visible universe', value: formatSize(visibleUniverseDiameter * s.newScale) }
        : { label: 'Our visible universe', value: formatSize(visibleUniverseDiameter * s.oldScale) },
    ]
  },
  Scene,
}

export default scenario
