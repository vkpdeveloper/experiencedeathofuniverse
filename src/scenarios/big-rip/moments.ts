import { c } from '../../engine/physics/constants'
import { EARTH_RELEASE, SUN_RELEASE } from './frame'
import {
  BOND_UNBIND,
  clusterPeriod,
  DURATION,
  earthUnbindLog10,
  HBOND_UNBIND,
  logDtAt,
  N,
  NUCLEUS_UNBIND,
  O_CORE_UNBIND,
  P_PLANCK,
  progressOf,
  unbindAt,
} from './physics'

// The moments the sound and the picture hit together, as story positions.
// Each tear is when the physics lets that thing go (physics.ts), so the
// shriek, the jolt and the thing coming apart on screen are one event.

/** Story position where the time left falls to 10^logDt (logDtAt only decreases). */
export function storyWhen(logDt: number) {
  let lo = 0
  let hi = 1
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (logDtAt(mid) > logDt) lo = mid
    else hi = mid
  }
  return hi
}

const L = Math.log10

export const S_EARTH = storyWhen(earthUnbindLog10(1))
export const S_LIQUID = storyWhen(L(HBOND_UNBIND))
/** The horizon (3/7 c × time left) closes between the quarks of one proton, 0.42 fm apart: the last parting. */
export const S_ALONE = storyWhen(L((0.42e-15 * (N + 1)) / c))
/** At the Planck time the horizon has shut and the sound is gone. */
export const S_SILENCE = P_PLANCK
/** After a held beat of stillness, the last point of light is pulled across everything. */
export const S_RIP = 0.9983

export type Tear = {
  at: number
  /** 0..1: how hard it hits, in sound and on screen. */
  strength: number
  /** Shriek sweep in Hz, its length in seconds, and the pitch of the boom under it. */
  from: number
  to: number
  seconds: number
  pitch: number
}

export const TEARS: Tear[] = [
  // Our cluster lets go of us.
  { at: storyWhen(L(unbindAt(clusterPeriod(0.5)))), strength: 0.5, from: 300, to: 2400, seconds: 3.5, pitch: 34 },
  // The galaxy lets go of the Sun.
  { at: storyWhen(SUN_RELEASE), strength: 0.6, from: 400, to: 3200, seconds: 3, pitch: 36 },
  // The Sun lets go of the Earth.
  { at: storyWhen(EARTH_RELEASE), strength: 0.65, from: 500, to: 4000, seconds: 2.6, pitch: 40 },
  // The Earth's surface lifts off, then its core bursts.
  { at: S_EARTH, strength: 0.85, from: 260, to: 3000, seconds: 3, pitch: 30 },
  { at: storyWhen(earthUnbindLog10(0.19)), strength: 0.7, from: 180, to: 2200, seconds: 2.6, pitch: 26 },
  // Liquid water, the molecule, the atom's last electrons, the nucleus.
  { at: S_LIQUID, strength: 0.5, from: 900, to: 6000, seconds: 2, pitch: 46 },
  { at: storyWhen(L(BOND_UNBIND)), strength: 0.65, from: 1200, to: 7000, seconds: 2, pitch: 50 },
  { at: storyWhen(L(O_CORE_UNBIND)), strength: 0.6, from: 1400, to: 8000, seconds: 1.8, pitch: 52 },
  { at: storyWhen(L(NUCLEUS_UNBIND)), strength: 0.9, from: 1500, to: 9000, seconds: 1.8, pitch: 55 },
  { at: S_ALONE, strength: 1, from: 1800, to: 11000, seconds: 1.5, pitch: 60 },
]

/** Stretches where the view plunges through many scales at once. */
export const PLUNGES: [from: number, to: number][] = [
  [0.5, 0.506],
  [0.776, 0.787],
  [0.9335, 0.9365],
]

/** Real seconds into the ending at a story position. */
export const secondsAt = (s: number) => progressOf(s) * DURATION

/** 1 at the moment of each tear, dying away over `decay` seconds; summed, weighted by strength. */
export function shockAt(s: number, decay = 0.45) {
  const t = secondsAt(s)
  let sum = 0
  for (const tear of TEARS) {
    const since = t - secondsAt(tear.at)
    if (since >= 0 && since < decay * 8) sum += tear.strength * Math.exp(-since / decay)
  }
  return sum
}
