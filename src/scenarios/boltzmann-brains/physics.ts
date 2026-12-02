import { keyframes, smoothstep } from '../../engine/mapping'
import { c, G, hbar, hubbleSI, kB, planck2018, solarMass } from '../../engine/physics/constants'
import { integrateExpansion, lambdaCdm } from '../../engine/physics/cosmology'
import { formatLog10Years, formatTemperature, powerOfTen } from '../../engine/physics/format'
import type { Readout } from '../../engine/types'

// Physics for the Boltzmann brain ending. Source for everything below unless
// noted: docs/universe-deaths/11-poincare-recurrence-boltzmann-brains.md.

/** Where things happen on the timeline (progress 0..1). */
export const P = {
  fade: 0.08,
  horizon: 0.19,
  pairs: 0.28,
  atoms: 0.4,
  dust: 0.47,
  brain: 0.51,
  outnumber: 0.61,
  star: 0.7,
  recurrence: 0.8,
  home: 0.93,
} as const

/** Brain lifetime on the timeline: assembling, thinking, dissolving. */
export const BRAIN = { start: P.brain, formed: 0.55, thinkEnd: 0.6, end: 0.635 } as const
/** Recurrence: scattered matter drifts back into the exact starting state. */
export const RECUR = { start: P.recurrence, done: 0.925 } as const

// Hubble rate of the final de Sitter phase, H = H0 sqrt(Omega_Lambda) (Planck 2018).
export const H_LAMBDA = hubbleSI(planck2018.H0) * Math.sqrt(planck2018.omegaLambda)
/** Gibbons & Hawking 1977: T = hbar H / 2 pi k, about 2.2e-30 K. */
export const T_DS = (hbar * H_LAMBDA) / (2 * Math.PI * kB)
/** Horizon entropy in units of k: S = pi c^5 / (G hbar H^2), about 3.3e122. */
export const S_DS = (Math.PI * c ** 5) / (G * hbar * H_LAMBDA ** 2)
/** Entropy of today's cosmic event horizon, 2.6e122 k (Egan & Lineweaver 2010, ApJ 710, 1825). */
const S_TODAY = 2.6e122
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
  photon: { name: 'Faint thermal photon', x: 1 },
  pair: { name: 'Electron and positron', x: (2 * ELECTRON_MASS * c * c) / kT },
  atom: { name: 'Hydrogen atom', x: (2 * (PROTON_MASS + ELECTRON_MASS) * c * c) / kT },
  dust: { name: 'A gram of dust', x: (1e-3 * c * c) / kT },
  brain: { name: 'A 1 kg brain', x: (1 * c * c) / kT },
  star: { name: 'A star like the Sun', x: (solarMass * c * c) / kT },
  // Dyson, Kleban & Susskind 2002: returning to a low-entropy state costs ~S_dS.
  universe: { name: 'Everything, as it was', x: S_DS },
} as const

type Fluctuation = (typeof FLUCTUATIONS)[keyof typeof FLUCTUATIONS]

/** log10(log10(waiting time)) for a fluctuation of cost x, waiting ~ e^x (any time unit). */
const waitLL = (x: number) => Math.log10(x * Math.LOG10E)

// Before the void: log10(years from now). A brisk heat death: stars die by
// ~1e13-1e14 yr, the last black holes evaporate by ~1e100 yr (file 01).
const earlyLog10Years = keyframes([
  [0, 0],
  [0.07, 6],
  [0.11, 10],
  [0.14, 13.4],
  [0.16, 20],
  [0.175, 90],
  [P.horizon, 100],
])

// After it: log10(log10(years)), pinned to each fluctuation's waiting time.
const lateLL = keyframes([
  [P.horizon, 2],
  [P.pairs, waitLL(FLUCTUATIONS.pair.x)],
  [P.atoms, waitLL(FLUCTUATIONS.atom.x)],
  [P.dust, waitLL(FLUCTUATIONS.dust.x)],
  [BRAIN.formed, waitLL(FLUCTUATIONS.brain.x)],
  [P.outnumber, waitLL(FLUCTUATIONS.brain.x) + 0.3],
  [0.735, waitLL(FLUCTUATIONS.star.x)],
  [P.recurrence, 120],
  [P.home, waitLL(FLUCTUATIONS.universe.x)],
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

/** Background temperature: the CMB until it drops below the horizon's own glow (~1.2 trillion yr). */
function temperature(p: number) {
  if (p >= P.recurrence) {
    // Recurrence brings the whole state back, CMB included.
    const k = smoothstep(RECUR.start, RECUR.done, p)
    return 10 ** (Math.log10(T_DS) * (1 - k) + Math.log10(planck2018.tCmb) * k)
  }
  if (p >= P.horizon) return T_DS
  const log10T = Math.log10(planck2018.tCmb) - log10ScaleFactor(earlyLog10Years(p))
  return Math.max(10 ** log10T, T_DS)
}

/** Entropy inside our horizon, approaching the de Sitter maximum as the horizon settles. */
function entropy(p: number) {
  if (p >= P.recurrence) {
    const k = smoothstep(RECUR.start, RECUR.done, p)
    return S_DS + (S_TODAY - S_DS) * k
  }
  if (p >= P.horizon) return S_DS
  const gyr = 10 ** (earlyLog10Years(p) - 9)
  return S_DS - (S_DS - S_TODAY) * Math.exp(-gyr / E_FOLD_GYR)
}

/** The fluctuation the void is currently producing, if any. */
export function fluctuationAt(p: number): Fluctuation | undefined {
  if (p < P.horizon) return undefined
  if (p < P.pairs) return FLUCTUATIONS.photon
  if (p < P.atoms) return FLUCTUATIONS.pair
  if (p < P.dust) return FLUCTUATIONS.atom
  if (p < P.brain) return FLUCTUATIONS.dust
  if (p < P.star) return FLUCTUATIONS.brain
  if (p < P.recurrence) return FLUCTUATIONS.star
  return FLUCTUATIONS.universe
}

/** e^(-x) as "1 in 10^(5.4 × 10³⁹)". */
function formatOdds(x: number) {
  const log10Odds = x * Math.LOG10E
  if (log10Odds < 3) return `1 in ${Math.round(Math.exp(x))}`
  return `1 in 10^(${powerOfTen(log10Odds)})`
}

export function readouts(p: number): Readout[] {
  const list: Readout[] = [
    { label: 'Time from now', value: p < 0.012 ? 'Today' : formatLog10Years(log10YearsAt(p)) },
    { label: 'Temperature', value: formatTemperature(temperature(p)) },
    { label: 'Entropy', value: `${powerOfTen(entropy(p))} k` },
  ]
  const f = fluctuationAt(p)
  if (f) list.push({ label: 'Fluctuation', value: f.name }, { label: 'Odds', value: formatOdds(f.x) })
  return list
}
