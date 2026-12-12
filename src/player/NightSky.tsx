import { keyframes } from '../engine/mapping'
import { sessionSeed } from '../engine/route'
import { getProgress } from '../engine/timeline'
import { Starfield } from '../engine/universe/Starfield'
import type { ScenarioId } from '../scenarios'

// The simulations use different length units. Set the parallax scale in
// each world's units and retire its nearby stars as the stellar era ends.
const skies = {
  'heat-death': [
    0.024,
    keyframes([
      [0, 0.86],
      [0.09, 0.32],
      [0.31, 0.2],
      [0.395, 0],
    ]),
  ],
  'big-rip': [
    32,
    keyframes([
      [0, 0.78],
      [0.19, 0.37],
      [0.48, 0],
    ]),
  ],
  'little-rip': [
    4,
    keyframes([
      [0, 0.8],
      [0.26, 0.43],
      [0.42, 0],
    ]),
  ],
  'big-crunch': [
    0.025,
    keyframes([
      [0, 0.9],
      [0.105, 0.3],
      [0.15, 0],
      [0.3, 0.36],
      [0.48, 0],
    ]),
  ],
  'big-bounce': [
    0.035,
    keyframes([
      [0, 0.85],
      [0.1, 0.23],
      [0.17, 0],
      [0.79, 0],
      [0.91, 0.65],
    ]),
  ],
  cyclic: [
    220,
    keyframes([
      [0, 0.92],
      [0.11, 0.32],
      [0.145, 0],
      [0.76, 0],
      [0.83, 0.46],
      [0.88, 0],
    ]),
  ],
  'conformal-cyclic': [
    0.02,
    keyframes([
      [0, 0.78],
      [0.14, 0.24],
      [0.22, 0],
    ]),
  ],
  'vacuum-decay': [
    0.025,
    keyframes([
      [0, 0.82],
      [0.095, 0.24],
      [0.15, 0],
      [0.53, 0],
      [0.59, 0.7],
      [0.76, 0.45],
      [0.85, 0],
    ]),
  ],
  'bubble-of-nothing': [
    32,
    keyframes([
      [0, 0.63],
      [0.081, 0],
      [0.56, 0],
      [0.65, 0.48],
      [0.83, 0.32],
      [0.865, 0],
    ]),
  ],
  'everything-evaporates': [
    12,
    keyframes([
      [0, 0.58],
      [0.045, 0.36],
      [0.085, 0],
    ]),
  ],
  'boltzmann-brains': [
    0.025,
    keyframes([
      [0, 0.84],
      [0.08, 0.28],
      [0.12, 0],
      [0.9, 0],
      [0.93, 0.84],
    ]),
  ],
  'end-of-time': [
    10,
    keyframes([
      [0, 0.64],
      [0.21, 0.6],
      [0.27, 0],
      [0.47, 0],
      [0.54, 0.6],
      [0.75, 0.6],
      [0.79, 0],
    ]),
  ],
} satisfies Record<ScenarioId, [number, (p: number) => number]>

export function NightSky({ id }: { id: ScenarioId }) {
  const [radius, exposure] = skies[id]
  return <Starfield radius={radius} light={() => exposure(getProgress())} seed={sessionSeed} />
}
