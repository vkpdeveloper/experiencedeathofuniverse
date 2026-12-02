import { CinematicEffects } from '../../engine/CinematicEffects'
import { formatDistance, formatTemperature, formatYears, powerOfTen } from '../../engine/physics/format'
import type { Scenario } from '../../engine/types'
import { useShots, type Shot } from '../../engine/useShots'
import { Atoms } from './Atoms'
import { Cosmos } from './Cosmos'
import { HorizonGlow } from './HorizonGlow'
import { ALPHA_CENTER, Nucleus } from './Nucleus'
import { StarDeath } from './StarDeath'
import { StarSystem } from './StarSystem'
import { H0, horizonTemperature, hubble, hubbleRadius, ladder, pullRatio, timeAt } from './model'

// The Little Rip: dark energy that grows forever without ever reaching a
// final singularity (Frampton, Ludwick & Scherrer 2011, Model 1). The pull it
// creates overtakes every binding force in nature in turn, and never stops rising.

const SHOTS: Shot[] = [
  { at: 0, target: [0, 0, 0], position: [2.2, 1.5, 4.1], minDistance: 0.3, maxDistance: 4000 },
  { at: 0.07, target: [0, 0, 0], position: [55, 28, 105], minDistance: 0.3, maxDistance: 4000 },
  { at: 0.15, target: [0, 0, 0], position: [140, 75, 255], minDistance: 0.3, maxDistance: 4000 },
  { at: 0.27, target: [0, 0, 0], position: [2.6, 2.8, 4.6], minDistance: 0.3, maxDistance: 4000 },
  { at: 0.395, target: [0, 0, 0], position: [2.4, 4.6, 9.8], minDistance: 0.4, maxDistance: 200 },
  { at: 0.515, target: [0, 0, 0], position: [1.1, 1.2, 5.6], minDistance: 1.6, maxDistance: 80 },
  { at: 0.575, target: [0, 0, 0], position: [2.2, 2.4, 11], minDistance: 1.6, maxDistance: 80 },
  { at: 0.632, target: [-1.5, 0.4, -0.8], position: [1.8, 3.4, 11.5], minDistance: 1, maxDistance: 120 },
  { at: 0.782, target: ALPHA_CENTER, position: offset(ALPHA_CENTER, [2.2, 1.6, 5.2]), minDistance: 0.5, maxDistance: 400 },
  { at: 0.84, target: [0, 0, 0], position: [3.5, 2.6, 9], minDistance: 0.5, maxDistance: 400 },
  { at: 0.895, target: [0, 0, 0], position: [1.6, 1.4, 4.4], minDistance: 0.5, maxDistance: 400 },
  { at: 0.94, target: [0, 0, 0], position: [4.2, 3.4, 12], minDistance: 0.5, maxDistance: 400 },
  { at: 0.975, target: [0, 0, 0], position: [9, 7, 27], minDistance: 0.5, maxDistance: 400 },
]

function offset(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

function Scene() {
  useShots(SHOTS)
  return (
    <>
      <HorizonGlow />
      <Cosmos />
      <StarSystem />
      <StarDeath />
      <Atoms />
      <Nucleus />
      <CinematicEffects />
    </>
  )
}

function formatRate(x: number) {
  if (x < 10) return `${x.toFixed(2)}×`
  if (x < 1e6) return `${Math.round(x).toLocaleString('en-US')}×`
  return `${powerOfTen(x)}×`
}

function formatPull(ratio: number) {
  if (ratio < 0.01) return powerOfTen(ratio)
  if (ratio < 1) return `${Math.round(ratio * 100)}%`
  return formatRate(ratio)
}

const scenario: Scenario = {
  durationSeconds: 120,
  chapters: [
    {
      at: 0,
      title: 'Today',
      caption: 'The universe as it looks today, from a random corner of space. In this future, dark energy slowly grows stronger, forever.',
    },
    {
      at: 0.07,
      title: 'The pull begins',
      caption: 'The expansion rate now doubles about every 230 billion years. Distant galaxies race away and fade from view.',
    },
    {
      at: 0.15,
      title: 'Clusters let go',
      caption: 'The outward pull overtakes the gravity holding our galaxy cluster together. The outer galaxies drift free first, then the inner ones.',
    },
    {
      at: 0.27,
      title: 'Galaxies unravel',
      caption: "Our galaxy, now lit only by dim red stars, comes apart from the outside in. Each star's orbit slowly swells, then lets go.",
    },
    {
      at: 0.4,
      title: 'Planets set free',
      caption: 'About 9 trillion years from now, planets slip away from their stars. The Sun died long ago; small red dwarfs like this one are the last stars still shining.',
    },
    {
      at: 0.52,
      title: 'Stars pulled apart',
      caption: "At about 11 trillion years the pull beats a star's own gravity, and its layers lift away in glowing threads. Planets, lost in the dark, break up the same way.",
    },
    {
      at: 0.64,
      title: 'Atoms come undone',
      caption: 'Molecules split, then electrons are pulled off their atoms. The edge of the visible universe is now so close that empty space itself begins to glow.',
    },
    {
      at: 0.785,
      title: 'Nuclei torn open',
      caption: 'Near 31 trillion years even atomic nuclei, then the protons inside them, are pulled apart. The strings of force between their quarks stretch into threads and snap.',
    },
    {
      at: 0.9,
      title: 'No final moment',
      caption: 'Every snapped string makes new particles, and the pull tears those apart in turn, forever. In a gentler version, the pseudo-rip, the pull would level off instead.',
    },
  ],
  readouts: (p) => {
    const t = timeAt(p)
    const next = ladder.find((step) => step.gone > t) ?? ladder[ladder.length - 1]
    const fallen = ladder.findLast((step) => step.gone <= t)
    return [
      { label: 'Time from now', value: formatYears(t * 1e9) },
      { label: 'Expansion rate', value: `${formatRate(hubble(t) / H0)} today` },
      { label: `Pull vs ${next.hold}`, value: formatPull(pullRatio(t, next.omega)) },
      { label: 'Torn apart', value: fallen?.name ?? 'Nothing yet' },
      { label: 'Visible radius', value: formatDistance(hubbleRadius(t)) },
      { label: 'Empty-space glow', value: formatTemperature(horizonTemperature(t)) },
    ]
  },
  Scene,
}

export default scenario
