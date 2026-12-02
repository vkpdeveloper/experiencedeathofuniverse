import { formatSeconds } from '../../engine/physics/format'
import type { Scenario } from '../../engine/types'
import { DURATION, progressOf, secondsLeft, storyAt } from './physics'
import { Scene } from './Scene'
import { sound } from './sound'

// The Big Rip with phantom dark energy, w = -1.5 (Caldwell, Kamionkowski &
// Weinberg 2003). Research: docs/universe-deaths/02-big-rip.md. Every number
// in a fact comes from physics.ts. Chapters are placed by story position
// (see the pacing in physics.ts).

const scenario: Scenario = {
  durationSeconds: DURATION,
  chapters: [
    { at: 0, title: 'Today', fact: 'In 22.6 billion years, space itself tears.' },
    // Phantom energy grows denser as space grows, so the expansion runs away.
    { at: progressOf(0.07), title: 'Faster and faster', fact: 'Galaxies vanish as space outruns light.' },
    // Clusters let go ~1 Gyr before the end (0.28 of a ~3 Gyr orbit).
    { at: progressOf(0.2), title: 'Clusters come apart', fact: 'A billion years left: clusters fly apart.' },
    // The Sun's orbit lets go 61.5 Myr before the end.
    { at: progressOf(0.36), title: 'The Milky Way', fact: '60 million years left: the Sun drifts free.' },
    // Earth's orbit lets go 103 days before the end.
    { at: progressOf(0.5), title: 'The Solar System', fact: 'Earth loses the Sun three months before.' },
    // The Sun passes beyond the shrinking horizon about 2.2 days before the end.
    { at: progressOf(0.645), title: 'The Sun fades', fact: 'Two days left: the Sun fades from the sky.' },
    // The surface lets go 24 minutes before the end, the core at 16.
    { at: progressOf(0.7), title: 'The Earth', fact: 'Earth tears apart 24 minutes before the end.' },
    // Water's O-H bond lets go 2.6e-15 s before the end.
    { at: progressOf(0.79), title: 'Atoms', fact: 'Molecules break a quadrillionth of a second before.' },
    { at: progressOf(0.94), title: 'Nuclei', fact: 'Even atomic nuclei are ripped apart.' },
    // The horizon has closed between the last quarks: nothing can reach anything.
    { at: progressOf(0.9775), title: 'The Big Rip', fact: 'Every particle ends alone. Then space tears.' },
  ],
  clock: (p) => {
    const dt = secondsLeft(storyAt(p))
    return dt <= 0 ? 'The end' : `${formatSeconds(dt)} left`
  },
  sound,
  preview: { from: progressOf(0.716), to: progressOf(0.77) },
  Scene,
}

export default scenario
