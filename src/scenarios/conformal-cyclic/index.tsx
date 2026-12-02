import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { CinematicEffects } from '../../engine/CinematicEffects'
import { formatLog10Years, formatSeconds, formatYears } from '../../engine/physics/format'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import type { Readout, Scenario } from '../../engine/types'
import { createDeepFieldMaterial, DeepField } from '../../engine/universe/DeepField'
import { useShots, type Shot } from '../../engine/useShots'
import { BlackHoles } from './BlackHoles'
import { galaxies, heroDir, largestLogMass, lastSpotDir } from './catalog'
import { frame, rescaleLogK, updateFrame } from './director'
import { HomeGalaxy } from './HomeGalaxy'
import {
  AGE_NOW_YEARS,
  formatLogGyr,
  formatLogKelvin,
  formatScale,
  lnAAtLogAge,
  log10EtaLeft,
  log10Temperature,
  logAgeAt,
  logEvaporationYears,
  newAeonEta,
  newAeonLnA,
  newLogSecondsAt,
  P_CROSS,
  P_NO_CLOCK,
} from './physics'
import { Ripples } from './Ripples'
import { Sky } from './Sky'

// Penrose's Conformal Cyclic Cosmology. Research: docs/universe-deaths/07-conformal-cyclic-cosmology.md

const GALAXY_VIEW = { minDistance: 0.004, maxDistance: 600 }
const MAP_VIEW = { minDistance: 2, maxDistance: 1500 }
const [hx, hy, hz] = heroDir
const [lx, ly, lz] = lastSpotDir
const SHOTS: Shot[] = [
  { at: 0, target: [0, 0, 0], position: [0.019, 0.011, 0.026], ...GALAXY_VIEW },
  { at: 0.05, target: [0, 0, 0], position: [-0.026, 0.017, 0.025], ...GALAXY_VIEW },
  { at: 0.215, target: [0, 0, 0], position: [0.034, 0.024, 0.044], ...GALAXY_VIEW },
  { at: 0.285, target: [0, 0, 0], position: [230, 140, 330], ...MAP_VIEW },
  { at: 0.43, target: [0, 0, 0], position: [-270, 90, 280], ...MAP_VIEW },
  // From the centre, looking out at the family of shells that will become rings.
  { at: 0.588, target: [0, 0, 0], position: [-hx * 0.6, -hy * 0.6, -hz * 0.6], minDistance: 0.05, maxDistance: 4 },
  // Turn to the warm spot left by the very last black hole.
  { at: 0.91, target: [0, 0, 0], position: [-lx * 0.6, -ly * 0.6, -lz * 0.6], minDistance: 0.05, maxDistance: 4 },
]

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
      <Sky />
      <Distant />
      <Ripples />
      <HomeGalaxy />
      <BlackHoles />
      <CinematicEffects bloom={0.9} bloomThreshold={0.2} vignette={0.7} />
    </>
  )
}

function formatSuns(log10Mass: number) {
  const m = 10 ** log10Mass
  if (m >= 1e9) return `${Number((m / 1e9).toPrecision(3))} billion suns`
  if (m >= 1e6) return `${Number((m / 1e6).toPrecision(3))} million suns`
  return `${Number(m.toPrecision(3))} suns`
}

const largestTau = logEvaporationYears(largestLogMass)

function readouts(p: number): Readout[] {
  if (p >= P_CROSS) {
    const logS = newLogSecondsAt(p)
    const lnA = newAeonLnA(logS)
    return [
      { label: 'Since the new Big Bang', value: formatSeconds(10 ** logS) },
      { label: 'Size of space', value: formatScale(lnA) },
      { label: 'Background glow', value: formatLogKelvin(log10Temperature(lnA)) },
      { label: 'Conformal time', value: formatYears(newAeonEta(lnA) * 1e9) },
    ]
  }
  const logAge = logAgeAt(p)
  const lnA = lnAAtLogAge(logAge)
  const fromNow = 10 ** logAge - AGE_NOW_YEARS
  const clockLeft = p < P_NO_CLOCK
  // Mass loss of an evaporating hole: M = M0 (1 - t / tau)^(1/3).
  const left = 1 - 10 ** (logAge - largestTau)
  return [
    {
      label: 'Time from now',
      value: !clockLeft ? 'No clock left' : logAge < 15 ? (fromNow < 1e6 ? 'Today' : formatYears(fromNow)) : formatLog10Years(logAge),
    },
    { label: 'Size of space', value: clockLeft ? formatScale(lnA) : 'No ruler left' },
    {
      label: 'Background glow',
      value: p < 0.575 ? formatLogKelvin(log10Temperature(lnA)) : `${formatLogKelvin(rescaleLogK(p))}, new ruler`,
    },
    { label: 'Conformal time left', value: formatLogGyr(log10EtaLeft(lnA)) },
    {
      label: 'Largest black hole',
      value: left > 0 ? formatSuns(largestLogMass + Math.log10(left) / 3) : 'None left',
    },
  ]
}

const scenario: Scenario = {
  durationSeconds: 110,
  chapters: [
    {
      at: 0,
      title: 'Today',
      caption: 'A random patch of our universe, 13.8 billion years after the Big Bang. Galaxies like ours hang on a web of filaments.',
    },
    {
      at: 0.05,
      title: 'The long fade',
      caption: 'Space stretches ever faster, so distant galaxies redden and slip out of reach for good. Within 100 trillion years our last stars burn out.',
    },
    {
      at: 0.215,
      title: 'Galaxies come apart',
      caption: 'Over a billion billion years, dead stars are flung into space or swallowed by the central black hole.',
    },
    {
      at: 0.28,
      title: 'Black holes everywhere',
      caption: 'Every galaxy is now a lone black hole. This map divides out the stretching of space, as Penrose draws it; the faint bubbles are ripples from colliding black holes.',
    },
    {
      at: 0.335,
      title: 'The last light',
      caption: 'Black holes slowly leak heat (Hawking radiation) and end in a final burst; the largest take 10¹⁰⁰ years. Each burst leaves a point of light behind.',
    },
    {
      at: 0.49,
      title: 'Only light',
      caption: 'If even electrons lose their mass (new physics, never observed), only light is left. Light keeps no time and has no size, so a second and a trillion years look the same.',
    },
    {
      at: 0.575,
      title: 'Size forgets itself',
      caption: 'With nothing left to measure it, an endless, cold, empty universe has the same shape as a tiny, hot, dense one. Penrose says they are the same thing.',
    },
    {
      at: P_CROSS,
      title: 'A new Big Bang',
      caption: 'Measured with new rulers, the faint glow is a blinding fireball: the birth of the next universe. Ripples from our black holes pass straight through.',
    },
    {
      at: 0.775,
      title: 'The next sky',
      caption: '380,000 years in, the new universe cools to an orange glow and turns clear. Our black holes are written on it as warm spots and faint rings.',
    },
    {
      at: 0.91,
      title: 'Our own sky?',
      caption: 'Penrose and colleagues report such spots and rings in our own early-universe glow. Independent teams find only ordinary random patterns, so the claim is disputed.',
    },
  ],
  readouts,
  Scene,
}

export default scenario
