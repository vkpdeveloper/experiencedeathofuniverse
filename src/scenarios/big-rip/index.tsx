import { formatDistance, formatSeconds, powerOfTen } from '../../engine/physics/format'
import type { Scenario } from '../../engine/types'
import { comingApart, cosmosAt, secondsLeft, W, type Cosmos } from './physics'
import { Scene } from './Scene'

// The Big Rip with phantom dark energy, w = -1.5 (Caldwell, Kamionkowski &
// Weinberg 2003). Research: docs/universe-deaths/02-big-rip.md.

const state: Cosmos = { dt: 0, a: 1, hubble: 0, horizon: 0 }

const times = (a: number) => (a < 1000 ? `${Number(a.toPrecision(3))}× today` : `${powerOfTen(a)}× today`)

const scenario: Scenario = {
  durationSeconds: 110,
  chapters: [
    {
      at: 0,
      title: 'Today',
      caption: 'This is the universe as it looks right now, from a random place in space. Every speck is a galaxy, strung along the cosmic web.',
    },
    {
      at: 0.07,
      title: 'Faster and faster',
      caption:
        'Here dark energy is the "phantom" kind: as space grows it gets stronger, so the expansion speeds up without limit. Distant galaxies race away, redden and slip out of reach.',
    },
    {
      at: 0.2,
      title: 'Clusters come apart',
      caption: 'About a billion years before the end, growing space beats the gravity of our galaxy cluster. Its galaxies drift away, the outer ones first.',
    },
    {
      at: 0.36,
      title: 'The Milky Way',
      caption: 'Our galaxy is stripped star by star, from the rim inward. The Sun lets go about 60 million years before the end.',
    },
    {
      at: 0.5,
      title: 'The Solar System',
      caption: 'The planets let go of the Sun one by one: Neptune decades before the end, Jupiter a few years, the Earth about three months.',
    },
    {
      at: 0.625,
      title: 'The Earth',
      caption:
        "The Moon drifts off a week before the end. Then, about half an hour before, the Earth's own gravity loses and it peels apart from the surface down to its glowing core.",
    },
    {
      at: 0.79,
      title: 'The last second',
      caption: 'One second before the end, nothing farther than 128,000 km can ever reach us again. We follow a single water molecule.',
    },
    {
      at: 0.84,
      title: 'Atoms',
      caption: 'The molecule breaks, then electrons are pulled off the atom, outermost first. The red sphere, the edge of what can still reach us, shrinks below the size of an atom.',
    },
    {
      at: 0.945,
      title: 'Nuclei',
      caption: 'With a trillionth of a trillionth of a second left, the nucleus comes apart into protons and neutrons, and those into quarks.',
    },
    {
      at: 0.98,
      title: 'The Big Rip',
      caption: 'Every particle is alone, cut off from everything else. Then space becomes infinitely large: the end of space and time.',
    },
  ],
  readouts: (p) => {
    const dt = secondsLeft(p)
    cosmosAt(dt, state)
    const end = dt <= 0
    return [
      { label: 'Time until the rip', value: end ? '0' : formatSeconds(dt) },
      { label: 'Size of space', value: end ? 'Infinite' : times(state.a) },
      { label: 'Space doubles every', value: end ? '0' : formatSeconds(Math.LN2 / state.hubble) },
      { label: 'Horizon', value: end ? '0' : formatDistance(state.horizon) },
      { label: 'Dark energy w', value: `${W}`.replace('-', '−') },
      { label: 'Coming apart', value: comingApart(dt) },
    ]
  },
  Scene,
}

export default scenario
