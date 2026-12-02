import { formatLog10Years, formatTemperature, formatYears, powerOfTen } from '../../engine/physics/format'
import type { Scenario } from '../../engine/types'
import {
  CENTRAL_BH_ETA,
  centralBlackHole,
  deadStarsBound,
  etaAt,
  formatCount,
  formatScale,
  log10log10ScaleFactor,
  log10MatterLeft,
  log10ScaleFactor,
  log10SpaceTemperature,
  starsShining,
  yearsAt,
} from './model'
import { Scene } from './Scene'

function readouts(p: number) {
  const eta = etaAt(p)
  const years = yearsAt(p)
  const time = years < 1 ? 'Now' : eta < 15 ? formatYears(years) : formatLog10Years(eta)

  const loglog = log10log10ScaleFactor(eta)
  const log10a = eta < 15 ? log10ScaleFactor(years) : 10 ** loglog

  let last: { label: string; value: string }
  if (eta < 13.2) {
    last = { label: 'Stars shining', value: formatCount(starsShining(years)) }
  } else if (eta < 31) {
    last = { label: 'Dead stars in the galaxy', value: formatCount(deadStarsBound(eta)) }
  } else if (eta < 40.5) {
    const percent = 100 * 10 ** log10MatterLeft(eta)
    const value = percent >= 1 ? `${Number(percent.toPrecision(3))}%` : percent > 0 ? `${powerOfTen(percent)}%` : 'none'
    last = { label: 'Ordinary matter left', value }
  } else if (eta < CENTRAL_BH_ETA) {
    last = { label: 'Black hole temperature', value: formatTemperature(centralBlackHole(eta).temperature) }
  } else {
    last = { label: 'Light left', value: 'none' }
  }

  return [
    { label: 'Time from now', value: time },
    { label: 'Universe size', value: formatScale(log10a, loglog) },
    { label: 'Temperature of space', value: formatTemperature(10 ** log10SpaceTemperature(eta)) },
    last,
  ]
}

const scenario: Scenario = {
  durationSeconds: 120,
  chapters: [
    { at: 0, title: 'Today', caption: 'A spiral galaxy and its neighbours, somewhere in the universe, today. Billions of other galaxies fill the sky.' },
    { at: 0.07, title: 'Collision', caption: 'Its larger neighbour falls in. Over a few billion years the two spirals tear each other apart and settle into one giant ball of stars.' },
    { at: 0.2, title: 'Alone', caption: 'Dark energy keeps speeding up the expansion of space. Every other galaxy turns red, fades and freezes at the edge of what we can ever see.' },
    { at: 0.34, title: 'The last generation', caption: 'The gas for new stars runs out. Hot blue and yellow stars burn out, and only dim red dwarfs are left.' },
    { at: 0.45, title: 'Lights out', caption: 'Around 10 trillion years from now the last red dwarfs heat up, turn blue and fade into cooling white dwarfs. Starlight is over.' },
    { at: 0.55, title: 'The galaxy dissolves', caption: 'Nothing shines now, so we show the dead stars in false colour. Close passes fling most of them into the void, and the rest sink into the central black hole.' },
    { at: 0.67, title: 'Matter decays', caption: 'If protons decay, as many theories predict, every dead star and planet slowly turns into radiation. By 10⁴⁰ years no atoms are left.' },
    { at: 0.75, title: 'Black holes', caption: 'Only black holes remain. They slowly leak Hawking radiation, and after 10⁶⁹ years or more each one vanishes in a final flash.' },
    { at: 0.885, title: 'The last light', caption: 'The giant black hole at the centre, 8 billion times the mass of the Sun, is the last to go, after about 10⁹⁷ years.' },
    { at: 0.93, title: 'Forever', caption: 'No stars, no matter, no light. Everything sits at the same 2 × 10⁻³⁰ K, so nothing can ever change again. Forever.' },
  ],
  readouts,
  Scene,
}

export default scenario
