import type { Scenario } from '../../engine/types'
import { clock, VP } from './model'
import { Scene } from './Scene'
import { sound } from './sound'

// Cyclic universe, after Steinhardt & Turok (2002). Physics and timings live
// in model.ts; the research and sources are docs/universe-deaths/06-cyclic-ekpyrotic.md.
// Facts: at least a trillion years of acceleration; dark energy is the
// potential between two branes and turns negative (an attraction); slow
// contraction shrinks space only ~10x yet smooths it (Cook et al. 2020);
// observable ripples form ~1 ms before the collision (S&T PRD 65, 126003,
// Fig. 1); the collision happens everywhere at once and reheats to ~1e10 GeV
// (~1e23 K); a cycle repeats roughly every trillion years.
const scenario: Scenario = {
  durationSeconds: 100,
  chapters: [
    { at: 0, title: 'Today', fact: 'This may not be the first universe.' },
    { at: VP.emptying, title: 'The long emptying', fact: 'A trillion years of emptying lie ahead.' },
    { at: VP.branes, title: 'Two worlds', fact: 'Another universe may lie right beside ours.' },
    { at: VP.accelEnd, title: 'Dark energy turns', fact: 'Dark energy flips from push to pull.' },
    { at: VP.turn, title: 'The slow squeeze', fact: 'Space shrinks only tenfold, yet ends perfectly smooth.' },
    { at: VP.ripples, title: 'Ripples', fact: 'New galaxies are seeded a millisecond before impact.' },
    { at: VP.kinetic, title: 'Collision', fact: 'The sheets collide everywhere at once.' },
    { at: 0.61, title: 'A new big bang', fact: 'Space is reheated to 10²³ degrees.' },
    { at: VP.firstStars, title: 'New galaxies', fact: 'The ripples grow into brand new galaxies.' },
    { at: VP.cycleEnd, title: 'Again, and again', fact: 'A new big bang every trillion years, forever.' },
  ],
  clock,
  sound,
  // Centred just before the collision: the menu's still image is the middle
  // frame, and the middle must not land on the white flash.
  preview: { from: 0.53, to: 0.594 },
  Scene,
}

export default scenario
