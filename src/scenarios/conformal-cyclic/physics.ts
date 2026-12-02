import { inverseKeyframes, keyframes } from '../../engine/mapping'
import { hubbleTimeGyr, lightYear, megaparsec, planck2018, secondsPerYear } from '../../engine/physics/constants'

// Flat LambdaCDM with Planck 2018 parameters (engine constants, arXiv:1807.06209),
// tabulated in ln(a) so the far future (a ~ 10^(10^89)) stays representable.
// Conformal time eta = integral of dt / a, in units where c = 1 (Gyr = Gly).

const { omegaM, omegaR, omegaLambda, H0, tCmb } = planck2018
const tHubble = hubbleTimeGyr(H0)
/** Late-time Hubble rate in units of H0 (pure cosmological constant). */
const hLambda = Math.sqrt(omegaLambda)
const E = (a: number) => Math.sqrt(omegaM / a ** 3 + omegaR / a ** 4 + omegaLambda)
export const mpcPerGly = (lightYear * 1e9) / megaparsec // ~306.6

const LN_A_MIN = -32
const LN_A_MAX = 14
const STEPS = 4600
const lnAs = new Float64Array(STEPS + 1)
const ages = new Float64Array(STEPS + 1) // Gyr since the Big Bang
const etas = new Float64Array(STEPS + 1) // Gly of conformal time since the Big Bang
{
  const d = (LN_A_MAX - LN_A_MIN) / STEPS
  // Deep in the radiation era: a^2 = 2 sqrt(omegaR) H0 t, eta = a / (sqrt(omegaR) H0).
  const a0 = Math.exp(LN_A_MIN)
  ages[0] = (a0 * a0 * tHubble) / (2 * Math.sqrt(omegaR))
  etas[0] = (a0 * tHubble) / Math.sqrt(omegaR)
  lnAs[0] = LN_A_MIN
  for (let i = 1; i <= STEPS; i++) {
    const l0 = LN_A_MIN + (i - 1) * d
    const l1 = l0 + d
    const a0i = Math.exp(l0)
    const a1i = Math.exp(l1)
    lnAs[i] = l1
    ages[i] = ages[i - 1] + 0.5 * d * tHubble * (1 / E(a0i) + 1 / E(a1i))
    etas[i] = etas[i - 1] + 0.5 * d * tHubble * (1 / (a0i * E(a0i)) + 1 / (a1i * E(a1i)))
  }
}

/** Conformal time left after the table ends; Lambda-dominated so it is 1 / (a H). */
const etaTail = tHubble / (hLambda * Math.exp(LN_A_MAX))
/** Total conformal time of the whole infinite aeon: ~62.8 Gly (doc: 46 past + 16.7 future). */
export const ETA_TOTAL = etas[STEPS] + etaTail

/** Index i such that table[i] <= x < table[i+1] (table ascending). */
function bracket(table: Float64Array, x: number) {
  let lo = 0
  let hi = table.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (table[mid] <= x) lo = mid
    else hi = mid
  }
  return lo
}

function interp(from: Float64Array, to: Float64Array, x: number) {
  const i = bracket(from, x)
  const f = (x - from[i]) / (from[i + 1] - from[i])
  return to[i] + (to[i + 1] - to[i]) * f
}

/** Age of our universe today in years, from this model (~13.79 Gyr). */
export const AGE_NOW_YEARS = interp(lnAs, ages, 0) * 1e9
export const LOG_AGE_NOW = Math.log10(AGE_NOW_YEARS)

/** ln(a) at a cosmic age given as log10(years). Exponential growth past the table. */
export function lnAAtLogAge(logAgeYears: number) {
  const gyr = 10 ** (logAgeYears - 9)
  if (gyr <= ages[0]) return 0.5 * Math.log((2 * Math.sqrt(omegaR) * gyr) / tHubble)
  if (gyr < ages[STEPS]) return interp(ages, lnAs, gyr)
  return LN_A_MAX + ((gyr - ages[STEPS]) * hLambda) / tHubble
}

/** log10 of the conformal time left (Gly) at ln(a): also the comoving event horizon. */
export function log10EtaLeft(lnA: number) {
  if (lnA < LN_A_MAX) return Math.log10(ETA_TOTAL - interp(lnAs, etas, lnA))
  return Math.log10(tHubble / hLambda) - lnA / Math.LN10
}

/** Comoving distance to the cosmic event horizon in Mpc (today ~5 Gpc). */
export const horizonMpc = (lnA: number) => 10 ** log10EtaLeft(lnA) * mpcPerGly

/** ln(a) at which the comoving event horizon has shrunk to `mpc`. */
export function lnAWhenHorizonIs(mpc: number) {
  const left = mpc / mpcPerGly
  if (left <= etaTail) return Math.log(tHubble / (hLambda * left))
  // ETA_TOTAL - eta is decreasing in ln a: search eta for ETA_TOTAL - left.
  return interp(etas, lnAs, ETA_TOTAL - left)
}

// The next aeon. CCC does not fix its parameters, so we assume it replays ours
// (same Planck 2018 content). Before ~1 s this ignores changes in the number of
// particle species, so the earliest temperatures are order-of-magnitude.

/** ln(a) of the new aeon at log10(seconds) after its Big Bang. */
export function newAeonLnA(logSeconds: number) {
  const gyr = 10 ** logSeconds / secondsPerYear / 1e9
  if (gyr <= ages[0]) return 0.5 * Math.log((2 * Math.sqrt(omegaR) * gyr) / tHubble)
  return interp(ages, lnAs, gyr)
}

/** Background radiation temperature, log10 K: T = 2.7255 K / a. */
export const log10Temperature = (lnA: number) => Math.log10(tCmb) - lnA / Math.LN10

// Black holes: lifetime ~ 10^67 N^3 years for N solar masses (Tod 2021, as
// summarised in the research file).
export const logEvaporationYears = (log10SolarMasses: number) => 67 + 3 * log10SolarMasses

// ---------------------------------------------------------------------------
// Timeline. Old aeon: progress -> log10(cosmic age in years). New aeon:
// progress -> log10(seconds since its Big Bang).

export const P_CROSS = 0.665
/** The last black hole's final burst (10^100.3 years on the keys below). */
export const P_LAST = 0.485
/** The new aeon erupts. Between the crossover and this the screen holds still. */
export const P_BANG = 0.676
export const P_NO_CLOCK = 0.53

const OLD_AEON_KEYS = [
  [0, LOG_AGE_NOW],
  [0.03, 10.15],
  [0.09, 10.6],
  [0.16, 11.3],
  [0.215, 14], // last red dwarfs die (~10^14 yr, Dyson 1979)
  [0.29, 19.5], // galaxies dissolve (~10^19 yr)
  [0.31, 64],
  [0.345, 72.5], // stellar-mass black holes evaporate (~10^68-10^72 yr)
  [0.36, 85],
  [0.44, 95.6], // galaxy black holes, 10^6-10^9.5 suns; after them only cluster giants are left
  [P_LAST, 100.3], // largest black holes, 10^11 suns: 10^100 yr
  [P_NO_CLOCK, 120],
] as const
export const logAgeAt = keyframes(OLD_AEON_KEYS)
/** Progress at which the old aeon reaches a given log10 age. */
export const progressAtLogAge = inverseKeyframes(OLD_AEON_KEYS)

/** Today in the new aeon: the same 13.8 billion years after its Big Bang. */
const LOG_NOW_SECONDS = Math.log10(AGE_NOW_YEARS * secondsPerYear)

export const newLogSecondsAt = keyframes([
  [P_CROSS, -43.3], // Planck time
  [P_BANG, -36],
  [0.684, 0],
  [0.694, 10],
  [0.765, 13.08], // ~380,000 years: the new sky turns clear (recombination)
  [0.86, 13.6],
  [0.9, LOG_NOW_SECONDS - 0.05],
  [1, LOG_NOW_SECONDS],
])
