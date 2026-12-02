import { Color } from 'three'
import { keyframes, smoothstep } from '../../engine/mapping'
import { sampleBlackbody } from './blackbodyLut'
import {
  horizonMpc,
  LOG_AGE_NOW,
  lnAAtLogAge,
  log10Temperature,
  logAgeAt,
  newAeonLnA,
  newLogSecondsAt,
  P_CROSS,
} from './physics'

// Every visual parameter of the ending as a pure function of progress. The
// scene computes it once per frame (before the components draw) and the
// components read it. Nothing accumulates, so scrubbing works both ways.

export const frame = {
  p: 0,
  /** log10 of the old aeon's cosmic age in years (frozen after the crossover). */
  logAge: LOG_AGE_NOW,
  /** Comoving distance to the event horizon, Mpc. */
  horizon: 5000,
  /** Distant galaxies: opacity and redshift tint. */
  deepOpacity: 1,
  deepTint: new Color(1, 1, 1),
  /** Black-hole map fades in once galaxies are gone. */
  reveal: 0,
  /** Our own black hole shows once the galaxy's stars are dead. */
  homeReveal: 0,
  /** 0 = black holes where they were, 1 = folded onto the crossover sky. */
  fold: 0,
  /** Our black hole's ember hides as the camera moves into the centre. */
  hideHome: 0,
  /** Hawking-point embers and frozen shells: handed over to the sky. */
  handover: 1,
  /** Sky glow: colour (linear, blackbody), brightness and texture. */
  skyColor: new Color(),
  skyWarm: new Color(),
  skyCool: new Color(),
  skyIntensity: 0,
  mottle: 0,
  /** 1 while the young aeon is an opaque, boiling fireball. */
  turbulence: 0,
  /** Angular scale of the fireball's texture (smaller = larger features). */
  zoom: 2.4,
  /** Strength of the Hawking points and rings printed on the sky. */
  imprint: 0,
}

/** Display temperature (log10 K) of the old glow as the conformal factor grows. */
export const rescaleLogK = keyframes([
  [0.5, 2.75],
  [0.575, 2.9],
  [0.63, 3.35],
  [0.65, 3.55],
  [P_CROSS, 4.9],
])
const rescaleIntensity = keyframes([
  [0.49, 0],
  [0.55, 0.02],
  [0.575, 0.03],
  [0.6, 0.14],
  [0.64, 0.42],
  [P_CROSS, 0.95],
])
const zoomAt = keyframes([
  [0.62, 2.4],
  [P_CROSS, 0.8],
  [0.775, 3.2],
])
const newIntensity = keyframes([
  [P_CROSS, 0.95],
  [0.69, 0.75],
  [0.74, 0.55],
  [0.775, 0.55],
  [1, 0.5],
])

export function updateFrame(p: number) {
  frame.p = p
  const old = p < P_CROSS
  const logAge = logAgeAt(p)
  const lnA = lnAAtLogAge(logAge)
  frame.logAge = logAge
  frame.horizon = horizonMpc(lnA)

  // Distant light reddens as space stretches, then drops past the horizon.
  const redden = smoothstep(LOG_AGE_NOW, 11.1, logAge)
  frame.deepTint.setRGB(1 - 0.1 * redden, 1 - 0.55 * redden, 1 - 0.8 * redden)
  frame.deepOpacity = 1 - smoothstep(11.05, 11.35, logAge)

  frame.reveal = smoothstep(0.27, 0.3, p)
  frame.homeReveal = smoothstep(12.8, 14, logAge)
  frame.fold = smoothstep(0.592, 0.645, p)
  frame.handover = 1 - smoothstep(0.64, 0.66, p)
  frame.hideHome = smoothstep(0.578, 0.586, p)
  frame.zoom = zoomAt(p)

  if (old) {
    // The cold, thin light of the empty future, measured with ever larger
    // rulers (the conformal factor): the same glow reads as hotter and brighter.
    sampleBlackbody(rescaleLogK(p), frame.skyColor)
    sampleBlackbody(rescaleLogK(p) + 0.15, frame.skyWarm)
    // As the glow boils toward the crossover its darker lanes stay ember-orange.
    sampleBlackbody(rescaleLogK(p) - 0.1 - 0.9 * smoothstep(0.64, P_CROSS, p), frame.skyCool)
    frame.skyIntensity = rescaleIntensity(p)
    frame.mottle = 0.35 + 0.35 * smoothstep(0.62, P_CROSS, p)
    frame.turbulence = smoothstep(0.62, P_CROSS, p)
    frame.imprint = smoothstep(0.6, 0.64, p) * (1 - smoothstep(0.65, P_CROSS, p))
  } else {
    // The new aeon, cooling from its Big Bang: T = 2.7255 K / a.
    const logK = log10Temperature(newAeonLnA(newLogSecondsAt(p)))
    sampleBlackbody(logK, frame.skyColor)
    // Hawking points are slightly warmer than their surroundings. Real CMB
    // contrasts are ~10^-5; like every CMB map, this one is exaggerated.
    sampleBlackbody(logK + 0.06, frame.skyWarm)
    // Darker lanes of the boiling fireball are drawn cooler for contrast.
    const fire = 1 - smoothstep(0.76, 0.78, p)
    const lane = fire * Math.min(0.9, Math.max(0, (logK - 3.45) * 0.9))
    sampleBlackbody(Math.min(logK, 4.9) - 0.05 - lane, frame.skyCool)
    frame.skyIntensity = newIntensity(p)
    const clear = smoothstep(0.765, 0.785, p) // recombination: the fog lifts
    frame.turbulence = 1 - clear
    frame.mottle = 0.7 - 0.45 * clear
    frame.imprint = smoothstep(0.775, 0.82, p)
  }
}
