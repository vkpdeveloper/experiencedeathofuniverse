import type { Scenario } from '../../engine/types'
import { P, readouts } from './physics'
import { Scene } from './Scene'

// Poincaré recurrence and Boltzmann brains. Physics and numbers:
// docs/universe-deaths/11-poincare-recurrence-boltzmann-brains.md.

const scenario: Scenario = {
  durationSeconds: 110,
  chapters: [
    {
      at: 0,
      title: 'Today',
      caption: 'A random patch of the universe, as it looks right now. Remember this view.',
    },
    {
      at: P.fade,
      title: 'The lights go out',
      caption: 'Over the next 10¹⁰⁰ years the stars burn out, other galaxies drift out of sight, and the last black holes evaporate.',
    },
    {
      at: P.horizon,
      title: 'The last horizon',
      caption: 'What remains is empty space inside a cosmic horizon, glowing at 2 × 10⁻³⁰ K. By every normal rule, nothing should ever happen again.',
    },
    {
      at: P.pairs,
      title: 'Flickers in the dark',
      caption: 'But anything with a temperature jitters at random. Once in about 10^(10³⁹) years, a particle pair blinks out of the glow and vanishes again.',
    },
    {
      at: P.atoms,
      title: 'Atoms from nothing',
      caption: 'The waits grow longer than any number we use, and the accidents grow bigger: an atom, a molecule, a speck of dust.',
    },
    {
      at: P.brain,
      title: 'A mind from nothing',
      caption: 'After about 10^(10⁶⁹) years, chance builds a brain, complete with memories of a life and a sky it never saw. For a moment, it thinks.',
    },
    {
      at: P.outnumber,
      title: 'Which one are you?',
      caption: 'A lone brain is far cheaper for chance to build than a whole universe, so here they vastly outnumber real observers. You would most likely be one.',
    },
    {
      at: P.star,
      title: 'Bigger accidents',
      caption: 'Rarer still, chance builds a whole shining star. Given longer, it even builds new Big Bangs.',
    },
    {
      at: P.recurrence,
      title: 'Recurrence',
      caption: 'After about 10^(10¹²²) years, every particle drifts back into an arrangement it has had before. Poincaré proved any closed system must.',
    },
    {
      at: P.home,
      title: 'Back where you started',
      caption: 'The same patch of space, the same stars. Most physicists take this as a sign one of the assumptions is wrong. If not, the universe never ends: it forgets.',
    },
  ],
  readouts,
  Scene,
}

export default scenario
