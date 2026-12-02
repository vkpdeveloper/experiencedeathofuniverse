import { Color } from 'three'
import { invLerp, keyframes, smoothstep } from '../../engine/mapping'
import { sampleBlackbody } from './blackbodyLut'
import {
  horizonMpc,
  LOG_AGE_NOW,
  lnAAtLogAge,
  log10Temperature,
  logAgeAt,
  newAeonLnA,
  newLogSecondsAt,
  P_BANG,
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
  /** Our black hole's marker grows to map scale only once the camera has pulled out. */
  homeGrow: 0,
  /** Our own black hole shows once the galaxy's stars are dead. */
  homeReveal: 0,
  /** 0 = black holes where they were, 1 = folded onto the crossover sky. */
  fold: 0,
  /** Our black hole's ember hides as the camera moves into the centre. */
  hideHome: 0,
  /** Hawking-point embers and frozen shells: handed over to the sky. */
  handover: 1,
  /**
   * Embers and shells go dark around the last black hole, so it dies alone
   * and leaves nothing on screen. They return with the glow.
   */
  memory: 1,
  /** Sky glow: colour (linear, blackbody), brightness and texture. */
  skyColor: new Color(),
  skyWarm: new Color(),
  skyCool: new Color(),
  skyIntensity: 0,
  mottle: 0,
  /** 1 = the sky is the scale-free glow, 0 = the lumpy background of a clear sky. */
  flow: 0,
  /** How many times the scale-free glow has halved in size (see zoomOctaves). */
  octaves: 0,
  /** How hard the glow's bright veins stand out. */
  veins: 0,
  /** Angular radius (rad) of the white light swelling from the vanishing point. */
  whiteRadius: 0,
  whiteLevel: 0,
  /** Strength of the Hawking points and rings printed on the sky. */
  imprint: 0,
  /** Slow drift of the sky's pattern (see Sky.tsx). */
  drift: 0,
  /** 0 = visible light, 1 = the microwave sky in false colour, as Planck maps it. */
  micro: 0,
  /** Magnification of the sky toward the last Hawking point (final push-in). */
  magnify: 1,
}

/** The glow first shows once the last burst has left the screen black for a while. */
const P_GLOW = 0.518

/**
 * With only light left nothing fixes a size, so the glow is drawn the same at
 * every magnification. It shrinks toward a point without ever looking
 * smaller, faster and faster up to the crossover (the old aeon's endless
 * future squashed down), holds, then swells out of the new Big Bang and comes
 * to rest as mass, and with it scale, returns. Counted in halvings of size.
 * The soundtrack's endless rise follows the same number.
 */
export function zoomOctaves(p: number) {
  const t = invLerp(0.5, P_CROSS, p)
  const shrunk = 1.2 * t + 12 * t ** 4
  const s = invLerp(P_BANG, 0.765, p)
  return shrunk - 8 * (1 - (1 - s) ** 3)
}

/** Display temperature (log10 K) of the old glow as the conformal factor grows. */
const rescaleLogK = keyframes([
  [P_GLOW, 2.75],
  [0.575, 2.9],
  [0.63, 3.35],
  [0.65, 3.6],
  [P_CROSS, 4.9],
])
// Peak brightness is held well below white so the texture survives bloom and
// tone mapping; the white of the crossover is drawn separately.
const rescaleIntensity = keyframes([
  [P_GLOW, 0],
  [0.54, 0.05],
  [0.575, 0.085],
  [0.62, 0.2],
  [0.65, 0.4],
  [P_CROSS, 0.66],
])
const newIntensity = keyframes([
  [P_CROSS, 0.66],
  [0.69, 0.5],
  [0.74, 0.38],
  [0.765, 0.5],
  [0.86, 0.5],
])
// The white light at the vanishing point: a star at first, then it swallows
// the rings one by one and the whole sky by the crossover (log10 rad).
const whiteLogRadius = keyframes([
  [0.6, -2.6],
  [0.638, -1.25],
  [0.654, -0.62],
  [0.662, 0],
  [P_CROSS, 1.8],
])
const whiteLevel = keyframes([
  [0.585, 0],
  [0.6, 1],
  [P_BANG, 1],
  [P_BANG + 0.004, 0.3],
  [0.7, 0],
])
const driftAt = keyframes([
  [0.48, 0],
  [P_CROSS, 0.25],
  [0.765, 0.3],
  [1, 0.42],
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

  frame.reveal = smoothstep(0.266, 0.282, p)
  frame.homeGrow = smoothstep(0.28, 0.298, p)
  frame.homeReveal = smoothstep(12.8, 14, logAge)
  frame.fold = smoothstep(0.575, 0.645, p)
  frame.handover = 1 - smoothstep(0.64, 0.66, p)
  frame.hideHome = smoothstep(0.538, 0.546, p)
  frame.memory = 1 - smoothstep(0.425, 0.452, p) + smoothstep(0.522, 0.56, p)
  frame.drift = driftAt(p)
  frame.micro = smoothstep(0.858, 0.884, p)
  frame.magnify = 1 + 1.6 * smoothstep(0.915, 1, p)
  frame.octaves = zoomOctaves(p)
  frame.whiteRadius = 10 ** whiteLogRadius(p)
  frame.whiteLevel = whiteLevel(p)

  if (old) {
    // The cold, thin light of the empty future, measured with ever larger
    // rulers (the conformal factor): the same glow reads as hotter and brighter.
    // Before the rescaling starts the glow is drawn far brighter than real
    // (it is ~10^-(10^90) K): the only stand-in for "a universe of light".
    const logK = rescaleLogK(p)
    sampleBlackbody(logK, frame.skyColor)
    sampleBlackbody(logK + 0.15, frame.skyWarm)
    // Toward the crossover the glow's darker lanes stay ember-orange.
    sampleBlackbody(logK - 0.1 - 0.9 * smoothstep(0.64, P_CROSS, p), frame.skyCool)
    frame.skyIntensity = rescaleIntensity(p)
    frame.mottle = 0.45
    frame.flow = 1
    frame.veins = 0.35 + 0.65 * smoothstep(0.575, P_CROSS, p)
    frame.imprint = 0
    return
  }

  // The new aeon, cooling from its Big Bang: T = 2.7255 K / a.
  const logK = log10Temperature(newAeonLnA(newLogSecondsAt(p)))
  sampleBlackbody(Math.max(logK, 2.75), frame.skyColor)
  // Hawking points are slightly warmer than their surroundings. Real CMB
  // contrasts are ~10^-5; like every CMB map, this one is exaggerated.
  sampleBlackbody(Math.max(logK, 2.75) + 0.06, frame.skyWarm)
  // Darker lanes of the fireball are drawn cooler for contrast.
  const fire = 1 - smoothstep(0.75, 0.77, p)
  const lane = fire * Math.min(0.9, Math.max(0, (logK - 3.45) * 0.9))
  sampleBlackbody(Math.min(logK, 4.9) - 0.05 - lane, frame.skyCool)
  // Below ~800 K the glow leaves the visible range: it fades to black while
  // the false-colour microwave view takes over.
  frame.skyIntensity = newIntensity(p) * (0.25 + 0.75 * smoothstep(2.85, 3.3, logK))
  const clear = smoothstep(0.75, 0.775, p) // recombination: the fog lifts
  frame.flow = 1 - clear
  frame.veins = 1 - 0.4 * smoothstep(0.7, 0.765, p)
  frame.mottle = 0.7 - 0.2 * clear
  frame.imprint = smoothstep(0.755, 0.79, p)
}
