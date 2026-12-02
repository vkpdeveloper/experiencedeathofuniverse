import { formatDistance, formatLog10Years, formatSeconds, superscript } from '../../engine/physics/format'
import { sessionSeed } from '../../engine/route'
import type { Readout, Scenario } from '../../engine/types'
import { createModel, LOG10_WAIT_YEARS, P, R_KK, speedDeficit } from './model'
import { BubbleScene } from './Scene'

const model = createModel(sessionSeed)
const scratch = model.newState()
const wait = formatLog10Years(LOG10_WAIT_YEARS)

function Scene() {
  return <BubbleScene model={model} />
}

/** How far below light speed the edge moves, 1 - v/c. */
function formatSpeed(deficit: number) {
  if (deficit > 1e-3) return `${Number((100 * (1 - deficit)).toPrecision(3))}% of light speed`
  return `Light speed, less 1 part in 10${superscript(Math.floor(-Math.log10(deficit)))}`
}

/** Rough width of the view: the default camera distance at that moment times the scale. */
const viewWidth = (p: number, V: number) => V * (p < 0.14 ? 55 : 7.3) * 1.04

function readouts(p: number): Readout[] {
  const s = model.state(p, scratch)
  if (p < P.pinch) {
    return [
      p < P.circle
        ? { label: 'Time', value: 'Today' }
        : { label: 'Hidden circle radius (estimate)', value: formatDistance(R_KK) },
      { label: 'View width', value: `About ${formatDistance(viewWidth(p, s.V))}` },
      { label: 'Expected wait (estimate)', value: wait },
    ]
  }
  if (s.t < 0) {
    return [
      { label: 'Hidden circle at the centre', value: `${Math.round((1 - s.pinch) * 100)}% of full size` },
      { label: 'Hole radius', value: s.W > 0 ? formatDistance(s.W) : '0 m' },
      { label: 'Energy released', value: 'None, exactly zero' },
    ]
  }
  const list: Readout[] = [
    { label: 'Time since it began', value: formatSeconds(s.t) },
    { label: 'Hole radius', value: formatDistance(s.W) },
    { label: 'Edge speed', value: formatSpeed(speedDeficit(s.t)) },
  ]
  const toEarth = model.edgeToEarth(s)
  if (p >= P.after) list.push({ label: 'Energy released', value: 'None, exactly zero' })
  else if (toEarth <= 0) list.push({ label: 'Earth', value: 'Gone' })
  else if (p >= P.sun) list.push({ label: 'Edge reaches Earth in', value: formatSeconds(model.earthDelay - s.tauSun) })
  else list.push({ label: 'Edge to Earth', value: formatDistance(toEarth) })
  return list
}

const scenario: Scenario = {
  durationSeconds: 110,
  chapters: [
    {
      at: 0,
      title: 'Today',
      caption: 'The universe as it is now, from a random spot beside our galaxy. Every faint smudge around it is another galaxy.',
    },
    {
      at: P.dive,
      title: 'A point of empty space',
      caption: 'Pick a point of empty space between the galaxies and zoom in, far past atoms, down to the smallest lengths physics can describe.',
    },
    {
      at: P.circle,
      title: 'A hidden circle',
      caption: 'Some theories say every point of space hides an extra dimension, curled into a circle far too small to see. Here each one is drawn as a small hoop.',
    },
    {
      at: P.pinch,
      title: 'The circle pinches off',
      caption: 'By pure quantum chance, the circle shrinks to nothing all around a tiny sphere. Inside it there is no space at all: not empty, simply absent.',
    },
    {
      at: P.edge,
      title: 'Nothing grows',
      caption: 'The edge, where space ends, races outward. Within a split second it moves at almost the speed of light, with no flash and no energy released.',
    },
    {
      at: P.galaxies,
      title: 'Galaxies go missing',
      caption: 'Galaxies that meet the edge are not burned or crushed. Their space is deleted. Light cannot enter, so the edge acts like a mirror.',
    },
    {
      at: P.home,
      title: 'Our galaxy',
      caption: 'The edge takes about 100,000 years to cross the Milky Way. Nobody could see it coming: it arrives right behind its own light.',
    },
    {
      at: P.sun,
      title: 'The Sun',
      caption: 'It cuts through the Sun in under five seconds. The Sun meets its own reflection as it goes.',
    },
    {
      at: P.earth,
      title: 'Earth',
      caption: "Eight minutes later the edge reaches Earth, still lit by the Sun's last light. It is erased in 43 thousandths of a second, faster than a nerve can fire.",
    },
    {
      at: P.after,
      title: 'Nothing',
      caption: 'The edge sweeps on through everything it can reach. Where we were there is no darkness, no cold, no time. There is no inside at all.',
    },
  ],
  readouts,
  Scene,
}

export default scenario
