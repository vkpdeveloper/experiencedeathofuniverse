import { formatSeconds } from '../../engine/physics/format'
import type { Scenario } from '../../engine/types'
import { P, vacuumState } from './model'
import { Scene } from './Scene'
import { sound } from './sound'

// Facts: docs/universe-deaths/08-false-vacuum-decay.md. Lifetime 10^139 yr is
// the Andreassen, Frost & Schwartz (2018) abstract; the 6e-34 m critical bubble
// vs a 0.84e-15 m proton is about 10^18; 43 ms to cross Earth and the 10^-42 s
// warning are the dossier's light-crossing estimates; "microseconds or less" is
// Coleman & De Luccia's (1980) example, so it says "may".
const scenario: Scenario = {
  durationSeconds: 105,
  chapters: [
    { at: 0, title: 'Today', fact: 'Our vacuum may last 10¹³⁹ years. Or not.' },
    { at: P.nucleate, title: 'A quantum accident', fact: 'It begins 10¹⁸ times smaller than a proton.' },
    { at: 0.15, title: 'A galaxy swallowed', fact: 'It crosses a whole galaxy in 100,000 years.' },
    { at: 0.255, title: 'The collapse inside', fact: 'Inside, space itself may collapse in microseconds.' },
    { at: P.sweepEnd, title: 'Where the wall really is', fact: 'Nearly half our sky is already gone.' },
    { at: P.seenStart, title: 'What Earth sees', fact: 'Yet every telescope still sees a normal sky.' },
    { at: P.earth, title: 'Earth, unaware', fact: 'Maximum possible warning: 10⁻⁴² seconds.' },
    { at: P.lastSecond, title: 'The last second', fact: 'It crosses Earth in 43 milliseconds.' },
    { at: P.arrive, title: 'Gone', fact: 'Faster than any nerve can feel.' },
    { at: P.far, title: 'Forever', fact: 'Only galaxies beyond 16.7 billion light-years escape.' },
    { at: P.engulf, title: 'Somewhere', fact: 'It may have already begun.' },
  ],
  clock: (p) => {
    const s = vacuumState(p)
    if (s.phase === 'before') return 'Today'
    if (s.phase === 'after') return `${formatSeconds(s.sinceArrival)} after the wall passed`
    if (p < P.sweepEnd) return `Bubble is ${formatSeconds(s.sinceNucleation)} old`
    return `Wall arrives in ${formatSeconds(s.untilArrival)}`
  },
  sound,
  Scene,
  // The doomed galaxy eaten from the inside (one shot).
  preview: { from: 0.153, to: 0.192 },
}

export default scenario
