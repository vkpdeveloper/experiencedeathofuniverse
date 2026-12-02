import type { Scenario } from '../../engine/types'
import { readouts, VP } from './model'
import { Scene } from './Scene'

// Cyclic universe, after Steinhardt & Turok (2002). Physics and timings live
// in model.ts; the research is docs/universe-deaths/06-cyclic-ekpyrotic.md.

const scenario: Scenario = {
  durationSeconds: 100,
  chapters: [
    {
      at: 0,
      title: 'Today',
      caption: 'Our home galaxy, 13.8 billion years after the Big Bang. Dark energy is quietly speeding up the expansion of space.',
    },
    {
      at: VP.emptying,
      title: 'The long emptying',
      caption: 'For a trillion years space keeps stretching. Other galaxies slip out of sight and the stars burn out, wiping the universe clean.',
    },
    {
      at: VP.branes,
      title: 'Two worlds',
      caption: 'Step outside space. Our whole universe is one thin sheet, and a second sheet sits a tiny distance away along a hidden extra dimension (shown hugely enlarged).',
    },
    {
      at: VP.accelEnd,
      title: 'Dark energy turns',
      caption: 'Dark energy is the pull between the two sheets. It weakens and drops below zero, and the expansion slows to a stop.',
    },
    {
      at: VP.turn,
      title: 'The slow squeeze',
      caption: 'Space starts to shrink, but only about tenfold, and gently. The squeeze irons out every lump and fold, leaving space smoother than ever.',
    },
    {
      at: VP.ripples,
      title: 'Ripples',
      caption: 'In the final thousandth of a second, tiny quantum jitters freeze into the sheets. They will become the next universe’s galaxies.',
    },
    {
      at: VP.kinetic,
      title: 'Collision',
      caption: 'The sheets meet everywhere at once. Their motion turns into light and matter at over 10²³ K, and nothing from before survives.',
    },
    {
      at: VP.reheat,
      title: 'A new big bang',
      caption: 'The sheets fly apart and the new universe cools, glowing white, then gold, then red, then going dark.',
    },
    {
      at: VP.firstStars,
      title: 'New galaxies',
      caption: 'The frozen ripples grow into stars and galaxies. After 14 billion years the universe looks just like ours, and dark energy starts to push again.',
    },
    {
      at: VP.cycleEnd,
      title: 'Again, and again',
      caption: 'This has happened before and will happen again, about once every trillion years. Each universe starts fresh, remembering nothing.',
    },
  ],
  readouts,
  Scene,
}

export default scenario
