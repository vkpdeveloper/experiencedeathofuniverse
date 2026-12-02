import { formatSeconds } from '../../engine/physics/format'
import { sessionSeed } from '../../engine/route'
import type { Scenario } from '../../engine/types'
import { createModel, DURATION_SECONDS, EARTH_CROSSING, P } from './model'
import { BubbleScene } from './Scene'
import { sound } from './sound'

const model = createModel(sessionSeed)
const scratch = model.newState()

function Scene() {
  return <BubbleScene model={model} />
}

function clock(p: number) {
  if (p < P.nucleate) return 'Today'
  const s = model.state(p, scratch)
  if (p < P.sun) return `${formatSeconds(s.t)} in`
  // Until the edge has passed all the way through Earth.
  const toEarth = model.earthDelay + EARTH_CROSSING / 2 - s.tauSun
  if (toEarth > 0) {
    // "0.23 seconds" reads better than a power of ten this close to the end.
    const left = toEarth < 1 && toEarth >= 1e-3 ? `${Number(toEarth.toPrecision(2))} seconds` : formatSeconds(toEarth)
    return `Earth: ${left} left`
  }
  return p < P.after ? 'Earth is gone' : `${formatSeconds(-toEarth)} after Earth`
}

// Facts: radius 8 Planck-ish reduced lengths and a ~10^46 year wait (Draper et
// al. 2021, dossier 13-bubble-of-nothing); zero ADM energy and the reflecting
// boundary (Witten 1982); crossing times follow from the wall moving at c
// (Sun 1.39e9 m / c = 4.6 s, Earth 1.27e7 m / c = 43 ms). The dive runs from a
// megaparsec-wide view down to the 6.5e-34 m circle, about 10^55 times.
const scenario: Scenario = {
  durationSeconds: DURATION_SECONDS,
  chapters: [
    { at: 0, title: 'Today', fact: 'It could begin at any point in space.' },
    { at: P.dive, title: 'A point of empty space', fact: 'Zooming in 10⁵⁵ times, past every atom.' },
    { at: P.circle, title: 'A hidden circle', fact: 'Every point may hide a tiny circle.' },
    { at: P.pinch, title: 'The circle pinches off', fact: 'Odds: once in about 10⁴⁶ years.' },
    { at: P.edge, title: 'Nothing grows', fact: 'Inside, there is no space at all.' },
    { at: P.galaxies, title: 'Galaxies go missing', fact: 'Light cannot enter, so it reflects.' },
    { at: P.home, title: 'Our galaxy', fact: 'It arrives right behind its own light.' },
    { at: P.sun, title: 'The Sun', fact: 'It crosses the Sun in 4.6 seconds.' },
    { at: P.earth, title: 'Earth', fact: 'Earth vanishes in 43 thousandths of a second.' },
    { at: P.dark, title: 'Nothing', fact: 'No space. No light. No sound.' },
    { at: P.after, title: 'Everything else', fact: 'It releases exactly zero energy.' },
  ],
  clock,
  sound,
  preview: { from: 0.748, to: 0.7925 },
  Scene,
}

export default scenario
