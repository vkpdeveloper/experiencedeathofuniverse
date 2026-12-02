import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { CinematicEffects } from '../../engine/CinematicEffects'
import { formatLog10Years, formatSeconds, formatYears } from '../../engine/physics/format'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import type { Scenario } from '../../engine/types'
import { createDeepFieldMaterial, DeepField } from '../../engine/universe/DeepField'
import { useShots, type Shot } from '../../engine/useShots'
import { BlackHoles } from './BlackHoles'
import { galaxies, heroDir, lastHole, lastSpotDir, ringFamilies, skySpots } from './catalog'
import { frame, updateFrame } from './director'
import { HomeGalaxy } from './HomeGalaxy'
import { AGE_NOW_YEARS, logAgeAt, newLogSecondsAt, P_CROSS, P_NO_CLOCK } from './physics'
import { Ripples } from './Ripples'
import { Sky } from './Sky'
import { sound } from './sound'

// Penrose's Conformal Cyclic Cosmology. Research: docs/universe-deaths/07-conformal-cyclic-cosmology.md

const GALAXY_VIEW = { minDistance: 0.004, maxDistance: 600 }
const MAP_VIEW = { minDistance: 2, maxDistance: 1500 }
const SKY_VIEW = { minDistance: 0.05, maxDistance: 4 }
/** Camera at the centre, looking out along `dir`. */
const lookAt = (at: number, [x, y, z]: readonly number[]): Shot => ({
  at,
  target: [0, 0, 0],
  position: [-x * 0.6, -y * 0.6, -z * 0.6],
  ...SKY_VIEW,
})
const [hx, hy, hz] = heroDir
const heroDistance = ringFamilies[0]?.distance ?? 0
const hero: [number, number, number] = [hx * heroDistance, hy * heroDistance, hz * heroDistance]
const nearHero = ([x, y, z]: readonly number[]): [number, number, number] => [hero[0] + x, hero[1] + y, hero[2] + z]
// Where the camera waits by the last black hole: on the side facing the
// centre and a little above, looking outward so little else is behind it.
const [lx, ly, lz] = lastHole.position
const lastDistance = Math.hypot(lx, ly, lz)
const beside = (distance: number): [number, number, number] => {
  const k = 1 - (0.94 * distance) / lastDistance
  return [lx * k, ly * k + 0.34 * distance, lz * k]
}
const tour = [...ringFamilies.slice(1, 3).map((f) => f.dir), ...skySpots.slice(1, 3).map((s) => s.dir)]
const SHOTS: Shot[] = [
  // Open close on the living disc, then pull back to show the deep field.
  { at: 0, target: [0, 0, 0], position: [0.006, 0.0075, 0.0105], ...GALAXY_VIEW },
  { at: 0.035, target: [0, 0, 0], position: [0.011, 0.008, 0.016], ...GALAXY_VIEW },
  { at: 0.11, target: [0, 0, 0], position: [-0.013, 0.009, 0.013], ...GALAXY_VIEW },
  // Inside the dissolving galaxy as its dead stars stream outward.
  { at: 0.215, target: [0, 0, 0], position: [0.022, 0.015, 0.028], ...GALAXY_VIEW },
  { at: 0.245, target: [0, 0, 0], position: [-0.045, 0.03, 0.06], ...GALAXY_VIEW },
  // Pull straight out from the last embers onto the black-hole map, then frame
  // the cluster whose shells become the hero rings.
  { at: 0.272, target: [0, 0, 0], position: [230, 140, 330], ...MAP_VIEW },
  { at: 0.31, target: hero, position: nearHero([125, 75, 175]), ...MAP_VIEW },
  { at: 0.375, target: hero, position: nearHero([-115, 65, 170]), ...MAP_VIEW },
  // Out to the largest black hole, then slowly closer while it shrinks.
  { at: 0.432, target: lastHole.position, position: beside(46), ...MAP_VIEW },
  { at: 0.458, target: lastHole.position, position: beside(27), ...MAP_VIEW },
  // In the dark: behind us, looking through the centre toward the shells that become rings.
  { at: 0.495, target: [0, 0, 0], position: [-hx * 260, -hy * 260, -hz * 260], ...MAP_VIEW },
  lookAt(0.545, heroDir),
  // The next sky: drift between ring families and Hawking points.
  ...tour.slice(0, 3).map((dir, i) => lookAt(0.79 + i * 0.04, dir)),
  // Turn to the warm spot left by the very last black hole.
  lookAt(0.905, lastSpotDir),
]

/**
 * The engine's slow camera drift. From the centre it would swing the framed
 * rings off screen, so it is stopped there except for a gentle drift while
 * touring the next sky.
 */
const driftSpeed = (p: number) => (p < 0.432 ? 0.25 : p < 0.545 ? 0.1 : p > 0.79 && p < 0.9 ? 0.07 : 0)
function Drift() {
  const controls = useThree((s) => s.controls)
  useFrame(() => {
    if (controls && 'autoRotateSpeed' in controls) controls.autoRotateSpeed = driftSpeed(getProgress())
  })
  useEffect(
    () => () => {
      if (controls && 'autoRotateSpeed' in controls) controls.autoRotateSpeed = 0.25
    },
    [controls],
  )
  return null
}

function Director() {
  useFrame(() => updateFrame(getProgress()), -50)
  return null
}

function Distant() {
  const material = useMemo(() => {
    const m = createDeepFieldMaterial(sessionSeed)
    // Exaggerated sizes so distant galaxies read as galaxies, not dust.
    m.uniforms.uSizeScale.value = 2.2
    return m
  }, [])
  useEffect(
    () => () => {
      material.uniforms.uAtlas.value.dispose()
      material.dispose()
    },
    [material],
  )
  useFrame(() => {
    const u = material.uniforms
    // Comoving map: galaxies stay put while the event horizon closes in on us.
    u.uFadeDistance.value = Math.max(frame.horizon, 1e-4)
    u.uOpacity.value = frame.deepOpacity
    u.uTint.value.copy(frame.deepTint)
  })
  return <DeepField galaxies={galaxies} material={material} />
}

function Scene() {
  useShots(SHOTS)
  return (
    <>
      <Director />
      <Drift />
      <Sky />
      <Distant />
      <Ripples />
      <HomeGalaxy />
      <BlackHoles />
      <CinematicEffects bloom={0.9} bloomThreshold={0.2} vignette={0.7} />
    </>
  )
}

function clock(p: number) {
  if (p >= P_CROSS) return `${formatSeconds(10 ** newLogSecondsAt(p))} after the next Big Bang`
  if (p >= P_NO_CLOCK) return 'No clock left'
  const logAge = logAgeAt(p)
  const fromNow = 10 ** logAge - AGE_NOW_YEARS
  if (fromNow < 5e7) return 'Today'
  return `${logAge < 15 ? formatYears(fromNow) : formatLog10Years(logAge)} from now`
}

const scenario: Scenario = {
  durationSeconds: 110,
  chapters: [
    { at: 0, title: 'Today', fact: "Our Big Bang may be another universe's end." },
    // Comoving event horizon 16.6 Gly vs 46.2 Gly to the edge of what we see:
    // (16.6 / 46.2)^3 = 5% of the galaxies we see can still be reached.
    { at: 0.05, title: 'The long fade', fact: '95% of galaxies we see are out of reach.' },
    { at: 0.215, title: 'Galaxies come apart', fact: 'The last stars die in 100 trillion years.' },
    // Hawking temperature T ~ 1/M: a shrinking black hole heats up.
    { at: 0.3, title: 'Black holes everywhere', fact: 'Dying black holes get hotter, not colder.' },
    { at: 0.44, title: 'The last black hole', fact: 'The last black hole lasts 10¹⁰⁰ years.' },
    { at: 0.5, title: 'Only light', fact: 'Light has no clock. Time stops meaning anything.' },
    // Massless particles only see the conformal (angle-preserving) geometry.
    { at: 0.575, title: 'Size forgets itself', fact: 'To light, infinitely big equals infinitely small.' },
    { at: P_CROSS, title: 'A new Big Bang', fact: 'Our endless future becomes a new Big Bang.' },
    { at: 0.775, title: 'The next sky', fact: 'Our dead black holes leave spots in it.' },
    // An et al. 2020 and Gurzadyan & Penrose 2013 versus e.g. Jow & Scott 2020.
    { at: 0.91, title: 'Our own sky?', fact: "Penrose claims our sky has them. It's disputed." },
  ],
  clock,
  sound,
  Scene,
  preview: { from: 0.6, to: 0.655 },
}

export default scenario
