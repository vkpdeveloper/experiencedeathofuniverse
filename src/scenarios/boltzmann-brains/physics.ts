import { inverseKeyframes, keyframes } from '../../engine/mapping'
import { c, G, hbar, hubbleSI, kB, planck2018, solarMass } from '../../engine/physics/constants'
import { integrateExpansion, lambdaCdm } from '../../engine/physics/cosmology'

// Physics for the Boltzmann brain ending. Source for everything below unless
// noted: docs/universe-deaths/11-poincare-recurrence-boltzmann-brains.md.

/** Where things happen on the timeline (progress 0..1). */
export const P = {
  fade: 0.08,
  horizon: 0.19,
  pairs: 0.215,
  atoms: 0.33,
  dust: 0.385,
  brain: 0.42,
  outnumber: 0.585,
  star: 0.69,
  recurrence: 0.79,
  home: 0.93,
} as const

/**
 * The brain's life on the timeline: matter converges (start to formed), it
 * thinks, then remembers a sky it never saw (recall to vivid). At `cut` the
 * mind stops in a single frame; the dead matter drifts apart until `end`.
 */
export const BRAIN = { start: P.brain, formed: 0.47, recall: 0.508, vivid: 0.534, cut: 0.558, end: 0.6 } as const
/** A whole star: gas gathers, fusion lights, then it disperses. */
export const STAR = { start: P.star, lit: 0.722, fade: 0.755, end: 0.785 } as const
/** Recurrence: scattered matter drifts back into the exact starting state. */
export const RECUR = { start: P.recurrence, done: 0.925 } as const

// The memory falters twice just before the mind stops. The very same falter
// returns in the last shot, back home: nothing else says which one this is.
const FALTERS = [BRAIN.cut - 0.0085, 0.972] as const
/** How much of the remembered sky is missing right now, 0..1. */
export function falter(p: number) {
  for (const t of FALTERS) {
    const x = p - t
    if (x >= 0 && x < 0.0009) return 0.55
    if (x >= 0.002 && x < 0.0038) return 1
  }
  return 0
}

// Hubble rate of the final de Sitter phase, H = H0 sqrt(Omega_Lambda) (Planck 2018).
export const H_LAMBDA = hubbleSI(planck2018.H0) * Math.sqrt(planck2018.omegaLambda)
/** Gibbons & Hawking 1977: T = hbar H / 2 pi k, about 2.2e-30 K. */
export const T_DS = (hbar * H_LAMBDA) / (2 * Math.PI * kB)
/** Horizon entropy in units of k: S = pi c^5 / (G hbar H^2), about 3.3e122. */
export const S_DS = (Math.PI * c ** 5) / (G * hbar * H_LAMBDA ** 2)
/** e-folding time of the de Sitter phase in Gyr (~17 Gyr). */
const E_FOLD_GYR = 1 / H_LAMBDA / 3.15576e16

const ELECTRON_MASS = 9.1093837015e-31 // kg, CODATA 2018
const PROTON_MASS = 1.67262192369e-27 // kg, CODATA 2018
const kT = kB * T_DS

/**
 * A thermal fluctuation of energy E costs entropy E/kT and happens with
 * probability ~ e^(-E/kT) (De Simone et al. 2010, eq. 99). Matter must be made
 * with its antimatter partner, so particles count twice.
 */
export const FLUCTUATIONS = {
  pair: (2 * ELECTRON_MASS * c * c) / kT, // ~5.4e39: odds 1 in 10^(2.3e39)
  atom: (2 * (PROTON_MASS + ELECTRON_MASS) * c * c) / kT, // 1 in 10^(4.3e42)
  dust: (1e-3 * c * c) / kT, // a gram: 1 in 10^(1.3e66)
  brain: (1 * c * c) / kT, // a 1 kg brain: 1 in 10^(1.3e69)
  star: (solarMass * c * c) / kT, // the Sun: 1 in 10^(2.5e99)
  // Dyson, Kleban & Susskind 2002: returning to a low-entropy state costs ~S_dS.
  universe: S_DS, // 1 in 10^(1.4e122)
} as const

/** log10(log10(waiting time)) for a fluctuation of cost x, waiting ~ e^x (any time unit). */
const waitLL = (x: number) => Math.log10(x * Math.LOG10E)

// Before the void: log10(years from now). A brisk heat death: stars die by
// ~1e13-1e14 yr, white dwarfs cool and the galaxy evaporates by ~1e20 yr, the
// black holes evaporate from ~1e68 yr (file 01).
const EARLY = [
  [0, 0],
  [0.07, 6],
  [0.11, 10],
  [0.14, 13.4],
  [0.155, 16],
  [0.168, 20],
  [0.172, 67],
  [0.187, 88],
  [P.horizon, 100],
] as const
const earlyLog10Years = keyframes(EARLY)
/** Timeline progress at which log10(years from now) is reached, before the void. */
export const progressAtLog10Years = inverseKeyframes(EARLY)

/**
 * Hawking evaporation time in log10(years) for a hole of `solarMasses`:
 * 1.1e67 yr (M / Msun)^3, photons and gravitons only (Page 1976; file 01).
 */
export const log10EvaporationYears = (solarMasses: number) => 67.04 + 3 * Math.log10(solarMasses)

// After it: log10(log10(years)), pinned to each fluctuation's waiting time.
const lateLL = keyframes([
  [P.horizon, 2],
  [P.pairs, waitLL(FLUCTUATIONS.pair)],
  [P.atoms, waitLL(FLUCTUATIONS.atom)],
  [P.dust, waitLL(FLUCTUATIONS.dust)],
  [BRAIN.formed, waitLL(FLUCTUATIONS.brain)],
  [P.outnumber, waitLL(FLUCTUATIONS.brain) + 0.3],
  [STAR.lit, waitLL(FLUCTUATIONS.star)],
  [P.recurrence, 120],
  [P.home, waitLL(FLUCTUATIONS.universe)],
])

/** Years from now as log10(years). Fits a double up to 10^(10^308). */
export const log10YearsAt = (p: number) => (p < P.horizon ? earlyLog10Years(p) : 10 ** lateLL(p))

// Real LambdaCDM expansion for the first 400 Gyr; pure exponential after.
const history = integrateExpansion(lambdaCdm(), { untilGyr: 400, steps: 4000 })
const LOG10_A_400 = Math.log10(history.aAt(400))

/** log10 of the scale factor, from the Friedmann integrator then de Sitter growth. */
export function log10ScaleFactor(log10Years: number) {
  const gyr = 10 ** (log10Years - 9)
  if (gyr <= 400) return Math.log10(history.aAt(gyr))
  return LOG10_A_400 + ((gyr - 400) / E_FOLD_GYR) * Math.LOG10E
}
