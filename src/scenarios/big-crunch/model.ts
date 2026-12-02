import { c, hubbleTimeGyr, planckTime, secondsPerYear } from '../../engine/physics/constants'
import { inverseKeyframes, keyframes } from '../../engine/mapping'

// The DESI-era crunch of Luu, Qiu & Tye 2025 ("The Lifespan of our Universe",
// JCAP 09 (2025) 055, arXiv:2506.24011): an ultralight axion rolling on top of
// a negative cosmological constant. Best-fit values from their DES BAO+SN fit.
export const H0 = 67.46 // km/s/Mpc
const OMEGA_M = 0.28
const OMEGA_LAMBDA = -1.61 // the negative vacuum energy hidden under the axion
const OMEGA_R = 9e-5 // photons + neutrinos (research file reproduction)
const AXION_MASS = 2.04 // m_phi / H0 (m_phi = 2.93e-33 eV)
const THETA_START = 0.82 * Math.PI // initial misalignment angle, f = M_Pl (beta = 1)
export const T_CMB = 2.7255 // K today, Fixsen 2009 (arXiv:0911.1955)

const HUBBLE_GYR = hubbleTimeGyr(H0) // 1/H0 = 14.5 Gyr
const HUBBLE_YEARS = HUBBLE_GYR * 1e9
/** c / H0 in Mpc, to turn conformal time into comoving distance. */
const HUBBLE_MPC = c / 1000 / H0

/** Dark energy density today and its parts, in units of the critical density. */
function darkEnergy(theta: number, thetaDot: number) {
  const kinetic = thetaDot ** 2 / 6
  const potential = ((AXION_MASS * AXION_MASS) / 3) * (1 - Math.cos(theta))
  return { kinetic, potential, total: kinetic + potential + OMEGA_LAMBDA }
}

/** (H/H0)^2 from the first Friedmann equation. */
const friedmann = (a: number, theta: number, thetaDot: number) =>
  OMEGA_R / a ** 4 + OMEGA_M / a ** 3 + darkEnergy(theta, thetaDot).total

/**
 * State y = [a, H, theta, theta'] in units of H0, primes = d/d(H0 t). Their eq.
 * 2.6-2.8: theta'' + 3H theta' + m^2 sin(theta) = 0 and the second Friedmann
 * equation H' = -2 Or/a^4 - 3/2 Om/a^3 - theta'^2 / 2. Integrating H' (rather
 * than taking the square root of the first equation) lets H pass through zero,
 * so the turnaround and the collapse come out of the equations by themselves.
 */
function derivative([a, H, theta, thetaDot]: number[]) {
  return [
    a * H,
    (-2 * OMEGA_R) / a ** 4 - (1.5 * OMEGA_M) / a ** 3 - 0.5 * thetaDot ** 2,
    thetaDot,
    -3 * H * thetaDot - AXION_MASS * AXION_MASS * Math.sin(theta),
  ]
}

function integrate() {
  const START_A = 1e-3 // field still frozen by Hubble friction here
  const END_A = 1e-3 // the paper's numerical cutoff on the way down
  let y = [START_A, 0, THETA_START, 0]
  y[1] = Math.sqrt(friedmann(y[0], y[2], y[3]))
  let t = 2 / (3 * y[1]) // matter-era age at the start
  let eta = 0
  const ts: number[] = []
  const as: number[] = []
  const hs: number[] = []
  const etas: number[] = []
  let todayIndex = -1
  let accelerationEnd = NaN
  let previousAcceleration = 1

  const push = () => {
    ts.push(t)
    as.push(y[0])
    hs.push(y[1])
    etas.push(eta)
  }
  push()

  for (;;) {
    // While safely expanding, project H back onto the first Friedmann equation
    // so round-off can't build up into a fake extra energy component.
    if (y[1] > 0.3) y[1] = Math.sqrt(friedmann(y[0], y[2], y[3]))
    const h = Math.min(0.0005 / Math.abs(y[1]), 0.0005)
    const k1 = derivative(y)
    const k2 = derivative(y.map((v, i) => v + (h / 2) * k1[i]))
    const k3 = derivative(y.map((v, i) => v + (h / 2) * k2[i]))
    const k4 = derivative(y.map((v, i) => v + h * k3[i]))
    const aBefore = y[0]
    y = y.map((v, i) => v + (h / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]))
    eta += (h * (1 / aBefore + 1 / y[0])) / 2
    t += h
    push()
    if (todayIndex < 0 && aBefore < 1 && y[0] >= 1 && y[1] > 0) todayIndex = ts.length - 1
    const acceleration = y[1] * y[1] + derivative(y)[1] // (d2a/dt2) / a
    if (todayIndex >= 0 && previousAcceleration > 0 && acceleration <= 0 && Number.isNaN(accelerationEnd)) {
      accelerationEnd = t
    }
    previousAcceleration = acceleration
    if (y[1] < 0 && y[0] < END_A) break
  }

  const last = ts.length - 1
  // Past the cutoff the axion's kinetic energy (rho ~ a^-6) dominates
  // completely: a "kination" crunch with a ~ (t_end - t)^(1/3), so the time
  // left is 1 / (3|H|) (research file, "Our reproduction").
  const tEnd = ts[last] + 1 / (3 * Math.abs(hs[last]))
  return { ts, as, hs, etas, todayIndex, accelerationEnd, tEnd }
}

const run = integrate()
const N = run.ts.length
const T0 = run.ts[run.todayIndex]
let peak = 0
for (let i = 1; i < N; i++) if (run.as[i] > run.as[peak]) peak = i
let backToToday = peak
while (run.as[backToToday] > 1) backToToday++
const LAST = N - 1
const LAST_LEFT = run.tEnd - run.ts[LAST] // Hubble times left at the cutoff
const A_LAST = run.as[LAST]

/** Key numbers of the run, in years from now. */
export const facts = {
  ageTodayYears: T0 * HUBBLE_YEARS,
  lifespanYears: run.tEnd * HUBBLE_YEARS,
  crunchFromNowYears: (run.tEnd - T0) * HUBBLE_YEARS,
  accelerationEndsYears: (run.accelerationEnd - T0) * HUBBLE_YEARS,
  turnaroundYears: (run.ts[peak] - T0) * HUBBLE_YEARS,
  maxSize: run.as[peak],
  backToTodayYears: (run.ts[backToToday] - T0) * HUBBLE_YEARS,
}

/** Index i with xs[i] <= x < xs[i+1] for ascending xs within [lo, hi]. */
function search(xs: number[], x: number, lo: number, hi: number) {
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (xs[mid] <= x) lo = mid
    else hi = mid
  }
  return lo
}

/** Same for descending xs. */
function searchDescending(xs: number[], x: number, lo: number, hi: number) {
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (xs[mid] >= x) lo = mid
    else hi = mid
  }
  return lo
}

/** All times in Hubble times. `left` is kept separately: t_end - t underflows near the end. */
type Sample = { t: number; left: number; a: number; h: number; eta: number }

function atTime(t: number): Sample {
  const i = search(run.ts, t, 0, LAST)
  const f = (t - run.ts[i]) / (run.ts[i + 1] - run.ts[i])
  return {
    t,
    left: run.tEnd - t,
    a: run.as[i] + (run.as[i + 1] - run.as[i]) * f,
    h: run.hs[i] + (run.hs[i + 1] - run.hs[i]) * f,
    eta: run.etas[i] + (run.etas[i + 1] - run.etas[i]) * f,
  }
}

/** The collapsing universe when its scale factor is a. */
function onTheWayDown(a: number): Sample {
  if (a <= A_LAST) {
    const left = LAST_LEFT * (a / A_LAST) ** 3
    // Conformal time in the tail: integral of dt / a with a ~ left^(1/3).
    const eta = run.etas[LAST] + (1.5 * Math.cbrt(LAST_LEFT) * (LAST_LEFT ** (2 / 3) - left ** (2 / 3))) / A_LAST
    return { t: run.tEnd - left, left, a, h: -1 / (3 * left), eta }
  }
  const i = searchDescending(run.as, a, peak, LAST)
  const f = (a - run.as[i]) / (run.as[i + 1] - run.as[i])
  return atTime(run.ts[i] + (run.ts[i + 1] - run.ts[i]) * f)
}

/** Scale factor when the conformal time was etaMpc (for light emitted then). */
export function scaleFactorAtConformalTime(etaMpc: number) {
  const eta = etaMpc / HUBBLE_MPC
  if (eta <= 0) return run.as[0]
  if (eta >= run.etas[LAST]) return A_LAST
  const i = search(run.etas, eta, 0, LAST)
  const f = (eta - run.etas[i]) / (run.etas[i + 1] - run.etas[i])
  return run.as[i] + (run.as[i + 1] - run.as[i]) * f
}

// ---------------------------------------------------------------------------
// Timeline: progress 0..1 -> cosmic state.
//
// Part 1 (0 to EXPANSION_END) runs linearly in time, from today through the
// turnaround until the universe is back to today's size. Part 2 runs on the
// sky temperature (log scale), which is what drives everything you see in the
// collapse: the last 830 million years, then years, days, seconds, and
// finally 10^-43 s, the Planck time, where known physics ends.

export const EXPANSION_END = 0.3
const tempPlanck = T_CMB / (A_LAST * Math.cbrt(planckTime / secondsPerYear / HUBBLE_YEARS / LAST_LEFT))

/** log10 of the sky temperature (K) during the collapse. */
const logTempAt = keyframes([
  [EXPANSION_END, Math.log10(T_CMB)],
  [0.34, Math.log10(T_CMB / 0.2)], // a = 0.2: galaxy clusters merge (Rees 1969)
  [0.42, Math.log10(273.15)], // night sky at the freezing point of water
  [0.47, Math.log10(900)], // dull red glow (Draper point is ~800 K)
  [0.53, Math.log10(3000)], // hydrogen ionizes: the universe turns opaque
  [0.58, Math.log10(5772)], // the Sun's surface temperature
  [0.66, Math.log10(3e4)], // hotter than the hottest stars' surfaces
  [0.73, 6],
  [0.78, Math.log10(1.5e7)], // the Sun's core temperature
  [0.86, 10], // atomic nuclei broken apart (1e9-1e10 K)
  [0.92, Math.log10(1.7e12)], // protons and neutrons melt (QCD, ~150 MeV)
  [0.96, Math.log10(1.9e15)], // electroweak symmetry restored (~160 GeV)
  [1, Math.log10(tempPlanck)],
])

export type CosmicState = {
  yearsFromNow: number
  /** Years until the crunch. */
  yearsLeft: number
  /** Scale factor: size of the universe relative to today. */
  a: number
  /** Hubble rate in km/s/Mpc (negative while contracting). */
  hubble: number
  /** Temperature of the background glow in K. */
  temperature: number
  /** Conformal time in Mpc (comoving light-travel distance since the start). */
  eta: number
}

// Time from now (years) through the expansion. The Milky Way and Andromeda
// merger gets a little more screen time than a strictly linear clock.
const EXPANSION_KEYS = [
  [0, 0],
  [0.035, 2.5e9],
  [0.11, 6.5e9],
  [EXPANSION_END, facts.backToTodayYears],
] as const
const expansionYears = keyframes(EXPANSION_KEYS)

export function cosmicState(progress: number): CosmicState {
  let s: Sample
  if (progress <= EXPANSION_END) {
    s = atTime(T0 + expansionYears(progress) / HUBBLE_YEARS)
  } else {
    s = onTheWayDown(T_CMB / 10 ** logTempAt(progress))
  }
  return {
    yearsFromNow: (s.t - T0) * HUBBLE_YEARS,
    yearsLeft: s.left * HUBBLE_YEARS,
    a: s.a,
    hubble: s.h * H0,
    temperature: T_CMB / s.a,
    eta: s.eta * HUBBLE_MPC,
  }
}

/** Progress at which the sky reaches a temperature during the collapse. */
export function progressAtTemperature(kelvin: number) {
  const target = Math.log10(kelvin)
  let lo = EXPANSION_END
  let hi = 1
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2
    if (logTempAt(mid) < target) lo = mid
    else hi = mid
  }
  return lo
}

/** Progress at a time from now (years) during the expansion part. */
export const progressAtYearsFromNow = inverseKeyframes(EXPANSION_KEYS)

/** Galaxy merger of the Milky Way and Andromeda, in years from now. */
export const ANDROMEDA = {
  // van der Marel et al. 2012 (arXiv:1205.6865): first close passage in ~3.9
  // Gyr, merged into one elliptical ~5.9 Gyr from now. Distance 0.77 Mpc.
  pericentreYears: 3.9e9,
  mergedYears: 5.9e9,
  distanceMpc: 0.77,
}
