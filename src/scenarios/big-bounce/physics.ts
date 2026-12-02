import { keyframes } from '../../engine/mapping'
import { G, c, hbar, kB, megaparsec, planck2018, planckDensity, planckTime, secondsPerYear } from '../../engine/physics/constants'

// The physical model behind the Big Bounce, as pure functions of the signed
// time t (seconds, negative before the bounce). Sources are in
// docs/universe-deaths/05-big-bounce.md and 04-big-crunch.md.
//
// 1. Today to the crunch: the DESI-era benchmark of Luu, Qiu & Tye 2025
//    (arXiv:2506.24011): an ultralight axion plus a negative cosmological
//    constant. Integrated here from today; it peaks at a = 1.71 about 12.5 Gyr
//    from now and its last stage is dominated by the axion's kinetic energy, a
//    stiff fluid (w = 1).
// 2. The bounce: a stiff fluid is exactly the massless-scalar model in which
//    loop quantum cosmology was solved (Ashtekar, Pawlowski & Singh 2006). The
//    effective Friedmann equation H^2 = (8 pi G / 3) rho (1 - rho / rho_max)
//    then has the exact solution rho = rho_max / (1 + 24 pi G rho_max t^2),
//    a ∝ (1 + 24 pi G rho_max t^2)^(1/6) (05 research, "Exact bounce solution").
// 3. After the bounce: slow-roll inflation in a quadratic potential, which LQC
//    makes almost certain (Ashtekar & Sloan 2011, arXiv:1103.2475), instant
//    reheating (an idealised upper bound), then a standard hot Big Bang with
//    Planck 2018 parameters.

// Ashtekar & Singh 2011 (arXiv:1108.0893): universal density bound 0.41 rho_Pl.
export const rhoMax = 0.41 * planckDensity // ~2.1e96 kg/m^3
/** 24 pi G rho_max: sets the width of the bounce (1/sqrt(k) = 0.18 t_Pl for w = 1). */
const k = 24 * Math.PI * G * rhoMax

// ---------------------------------------------------------------------------
// Thermal bookkeeping. Relativistic degrees of freedom of the Standard Model
// (entropy g*s and energy g*), smoothed across e+e- annihilation (~1e10 K),
// the QCD transition (~1.7e12 K) and the electroweak scale (~1.9e15 K).

const gStarS = keyframes([[9.0, 3.91], [10.3, 10.75], [12.0, 10.75], [12.4, 61.75], [14.5, 86.25], [15.5, 106.75]])
const gStar = keyframes([[9.0, 3.36], [10.3, 10.75], [12.0, 10.75], [12.4, 61.75], [14.5, 86.25], [15.5, 106.75]])

/** Radiation temperature at scale factor a (1 = today), conserving entropy. */
export function temperatureAt(a: number) {
  const naive = planck2018.tCmb / a
  let t = naive
  for (let i = 0; i < 4; i++) t = naive * Math.cbrt(3.91 / gStarS(Math.log10(t)))
  return t
}

/** Inverse of temperatureAt. */
const scaleAt = (tKelvin: number) => (planck2018.tCmb / tKelvin) * Math.cbrt(3.91 / gStarS(Math.log10(tKelvin)))

/** Temperature of a radiation bath with mass density rho (kg/m^3). */
function radiationTemperature(rho: number) {
  const hc3 = (hbar * c) ** 3
  let t = 1e20
  for (let i = 0; i < 5; i++) {
    const g = gStar(Math.log10(t))
    t = ((30 * rho * c * c * hc3) / (Math.PI ** 2 * g)) ** 0.25 / kB
  }
  return t
}

// ---------------------------------------------------------------------------
// 1. Today to the crunch (Luu, Qiu & Tye 2025 best fit, beta = 1).

const LQT = { h0: 67.46, omegaM: 0.28, omegaR: 9e-5, omegaLambda: -1.61, mu: 2.04, omegaPhi: 2.33, w0: -0.738 }
const hubbleTime = megaparsec / (LQT.h0 * 1000) // s
const rhoCrit0 = (3 / (8 * Math.PI * G)) / hubbleTime ** 2 // kg/m^3

type Sample = { t: number; a: number; h: number; rho: number }

function integrateBenchmark() {
  const { omegaM, omegaR, omegaLambda, mu, omegaPhi, w0 } = LQT
  // Today's field state from Omega_phi = theta'^2 / 6 + (mu^2 / 3)(1 - cos theta) and
  // the total dark energy equation of state w0 = (K - V - Omega_Lambda) / (Omega_phi + Omega_Lambda).
  const kinetic = (omegaPhi + w0 * (omegaPhi + omegaLambda) + omegaLambda) / 2
  const potential = omegaPhi - kinetic
  let a = 1
  let theta = Math.acos(1 - (3 * potential) / (mu * mu))
  let dTheta = -Math.sqrt(6 * kinetic) // rolling toward the minimum
  let h = 1
  let tau = 0 // time from now in Hubble times
  const positive = (a: number, th: number, dth: number) =>
    omegaM / a ** 3 + omegaR / a ** 4 + (dth * dth) / 6 + ((mu * mu) / 3) * (1 - Math.cos(th))
  const out: Sample[] = [{ t: 0, a, h, rho: rhoCrit0 * positive(a, theta, dTheta) }]
  const d = (s: number[]) => [
    s[0] * s[3],
    s[2],
    -3 * s[3] * s[2] - mu * mu * Math.sin(s[1]),
    -1.5 * omegaM / s[0] ** 3 - (2 * omegaR) / s[0] ** 4 - 0.5 * s[2] * s[2],
  ]
  let s = [a, theta, dTheta, h]
  while (s[0] > 1e-3) {
    const dt = Math.min(2e-3, 0.004 / Math.abs(s[3]))
    const k1 = d(s)
    const k2 = d(s.map((v, i) => v + 0.5 * dt * k1[i]))
    const k3 = d(s.map((v, i) => v + 0.5 * dt * k2[i]))
    const k4 = d(s.map((v, i) => v + dt * k3[i]))
    s = s.map((v, i) => v + (dt / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]))
    tau += dt
    ;[a, theta, dTheta, h] = s
    out.push({ t: tau * hubbleTime, a, h: h / hubbleTime, rho: rhoCrit0 * positive(a, theta, dTheta) })
  }
  return out
}

const benchmark = integrateBenchmark()
const join = benchmark[benchmark.length - 1]
// Past the join the collapse is purely stiff: time left = 1 / (3|H|).
const joinBefore = 1 / (3 * Math.abs(join.h))
/** Seconds from today to the bounce (about 19.4 Gyr). */
export const todayToBounce = join.t + joinBefore
const turnaround = benchmark.reduce((best, s) => (s.a > best.a ? s : best))
export const turnaroundBeforeBounce = todayToBounce - turnaround.t
export const maxScale = turnaround.a
/** Scale factor at the bounce (relative to today): rho_K a^6 is constant. */
export const bounceScale = join.a * (join.rho / rhoMax) ** (1 / 6)

function benchmarkAt(tFromNow: number) {
  let lo = 0
  let hi = benchmark.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (benchmark[mid].t <= tFromNow) lo = mid
    else hi = mid
  }
  const p = benchmark[lo]
  const q = benchmark[hi]
  const f = Math.min(1, Math.max(0, (tFromNow - p.t) / (q.t - p.t)))
  return { a: p.a + (q.a - p.a) * f, rho: Math.exp(Math.log(p.rho) + (Math.log(q.rho) - Math.log(p.rho)) * f) }
}

// ---------------------------------------------------------------------------
// 3. After the bounce: inflation, reheating, a new hot Big Bang.

// Quadratic inflaton with the CMB-normalised mass used by Ashtekar & Sloan.
const inflatonMass = 1.21e-6 // Planck masses
// Slow roll starts at ~7e-12 rho_Pl (05 research timeline) and ends at
// epsilon = 1, phi = 1 / sqrt(4 pi) (Planck units, G = 1).
const rhoInflation = 7e-12 * planckDensity
const phiStart = Math.sqrt(2 * 7e-12) / inflatonMass
const phiEnd = 1 / Math.sqrt(4 * Math.PI)
export const inflationStart = Math.sqrt((rhoMax / rhoInflation - 1) / k)
export const inflationEnd = inflationStart + ((phiStart - phiEnd) * Math.sqrt(12 * Math.PI) / inflatonMass) * planckTime
/** e-folds of inflation, N = 2 pi (phi_i^2 - phi_e^2). */
export const eFolds = 2 * Math.PI * (phiStart ** 2 - phiEnd ** 2)
const phiAt = (t: number) => phiStart - (inflatonMass * (t - inflationStart)) / planckTime / Math.sqrt(12 * Math.PI)
const rhoReheat = 0.5 * inflatonMass ** 2 * phiEnd ** 2 * planckDensity
export const reheatTemperature = radiationTemperature(rhoReheat)
/** Radiation era: rho = 3 / (32 pi G t^2), offset so rho is continuous at reheating. */
const reheatClock = Math.sqrt(3 / (32 * Math.PI * G * rhoReheat))
const bounceSideScale = (t: number) => bounceScale * (1 + k * t * t) ** (1 / 6)
const scaleAtInflationEnd = bounceSideScale(inflationStart) * Math.exp(eFolds)
const newScaleAtReheat = scaleAt(reheatTemperature)

// New universe after 10 s: flat LambdaCDM with Planck 2018 values, t(a) by quadrature.
const newUniverse = (() => {
  const { H0, omegaM, omegaR, omegaLambda } = planck2018
  const hubble = (H0 * 1000) / megaparsec
  const e = (a: number) => Math.sqrt(omegaR / a ** 4 + omegaM / a ** 3 + omegaLambda)
  const logA: number[] = []
  const logT: number[] = []
  let lnA = Math.log(1e-12)
  let t = 1 / (2 * hubble * e(1e-12))
  const step = 0.02
  while (lnA <= 0.05) {
    logA.push(lnA / Math.LN10)
    logT.push(Math.log10(t))
    const mid = Math.exp(lnA + step / 2)
    t += step / (hubble * e(mid))
    lnA += step
  }
  return { logA, logT, rho: (a: number) => (3 * (hubble * e(a)) ** 2) / (8 * Math.PI * G) }
})()

function newScaleAt(t: number) {
  const x = Math.log10(t)
  const { logA, logT } = newUniverse
  let lo = 0
  let hi = logT.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (logT[mid] <= x) lo = mid
    else hi = mid
  }
  const f = (x - logT[lo]) / (logT[hi] - logT[lo])
  return 10 ** (logA[lo] + (logA[hi] - logA[lo]) * f)
}

// ---------------------------------------------------------------------------

export type Phase = 'classical' | 'quantum' | 'inflation' | 'hot'

export type State = {
  /** Seconds relative to the bounce. */
  t: number
  phase: Phase
  /** Energy density in kg/m^3 (matter, radiation and fields; the constant negative vacuum energy is left out). */
  rho: number
  /** Radiation temperature in K. */
  temperature: number
  /** Size of the region that is our visible universe today, relative to today. */
  oldScale: number
  /** Scale factor of the new universe (1 = 13.8 Gyr after the bounce); 0 before reheating. */
  newScale: number
  /** Inflation e-folds so far (0 before, eFolds after). */
  inflated: number
}

/** Writes the physical state at time t into `out` (no allocation). */
export function stateAt(t: number, out: State): State {
  out.t = t
  out.newScale = 0
  out.inflated = 0
  const abs = Math.abs(t)
  if (t < 0 && abs > joinBefore) {
    const s = benchmarkAt(todayToBounce - abs)
    out.phase = 'classical'
    out.rho = s.rho
    out.oldScale = s.a
  } else if (t < inflationStart) {
    out.phase = abs < 30 * planckTime ? 'quantum' : 'classical'
    out.rho = rhoMax / (1 + k * t * t)
    out.oldScale = bounceSideScale(t)
  } else if (t < inflationEnd) {
    const phi = phiAt(t)
    out.phase = 'inflation'
    out.inflated = 2 * Math.PI * (phiStart ** 2 - phi ** 2)
    out.rho = 0.5 * inflatonMass ** 2 * phi * phi * planckDensity
    out.oldScale = bounceSideScale(inflationStart) * Math.exp(out.inflated)
  } else {
    out.phase = 'hot'
    out.inflated = eFolds
    if (t < 10) {
      const clock = t - inflationEnd + reheatClock
      out.rho = 3 / (32 * Math.PI * G * clock * clock)
      out.newScale = scaleAt(radiationTemperature(out.rho))
    } else {
      out.newScale = newScaleAt(t)
      out.rho = newUniverse.rho(out.newScale)
    }
    out.oldScale = scaleAtInflationEnd * (out.newScale / newScaleAtReheat)
  }
  out.temperature = temperatureAt(out.newScale > 0 ? out.newScale : out.oldScale)
  return out
}

export const createState = (): State => ({ t: 0, phase: 'classical', rho: 0, temperature: 0, oldScale: 1, newScale: 0, inflated: 0 })

// ---------------------------------------------------------------------------
// Timeline: progress (0..1) to signed time. Log of |t| on both sides, and
// linear in Planck times through the bounce itself so it reads as a moment.

const log10Pl = Math.log10(planckTime)
/** Progress at which the last Planck time before the bounce begins, and the first one after it ends. */
const LAST_PLANCK = 0.42
const FIRST_PLANCK = 0.53
const beforeBounce = keyframes([
  [0, Math.log10(todayToBounce)],
  [0.085, Math.log10(turnaroundBeforeBounce)],
  [0.15, 15.3],
  [0.19, 10.5],
  [0.245, 6.5],
  [0.28, -6],
  [0.325, -40],
  [0.385, -42.5],
  [LAST_PLANCK, log10Pl],
])
const afterBounce = keyframes([
  [FIRST_PLANCK, log10Pl],
  [0.545, -42.5],
  [0.565, Math.log10(inflationStart)],
  [0.598, Math.log10(inflationEnd)],
  [0.62, -12],
  [0.63, 2.3],
  [0.65, Math.log10(1e4 * secondsPerYear)],
  [0.725, Math.log10(380_000 * secondsPerYear)],
  [0.755, Math.log10(1e7 * secondsPerYear)],
  [0.795, Math.log10(1.5e8 * secondsPerYear)],
  [0.89, Math.log10(1.5e9 * secondsPerYear)],
  [1, Math.log10(13.8e9 * secondsPerYear)],
])
/** Real seconds the whole ending takes at 1x. */
export const DURATION = 114
/** The bounce is one instant (t = 0) held on screen for about three seconds. */
export const BOUNCE_START = 0.475
export const BOUNCE_END = 0.5
/** Progress where inflation starts and where it ends in reheating. */
export const INFLATION_START = 0.565
export const REHEAT = 0.598

export function timeAt(p: number) {
  if (p <= LAST_PLANCK) return -(10 ** beforeBounce(p))
  if (p < BOUNCE_START) return (-planckTime * (BOUNCE_START - p)) / (BOUNCE_START - LAST_PLANCK)
  if (p <= BOUNCE_END) return 0
  // Square root of progress: the size grows as t^2 near the bounce, so this
  // makes the rebound move from its first frame instead of easing in.
  if (p < FIRST_PLANCK) return planckTime * Math.sqrt((p - BOUNCE_END) / (FIRST_PLANCK - BOUNCE_END))
  return 10 ** afterBounce(p)
}

// ---------------------------------------------------------------------------
// Pressure waves: a display device, not physics. Through the squeeze, waves of
// brightness run inward through the lattice, each one heard as a low thud.
// They come ten times faster by the end, and the last lands as time stops.

const PULSE_FROM = 0.355
const PULSES = 21
const PULSE_SPEEDUP = 10

/** Waves so far (fractional part = how far the current one has travelled inward), and their strength 0..1. */
export function pulseAt(p: number) {
  const u = Math.min(1, Math.max(0, (p - PULSE_FROM) / (BOUNCE_START - PULSE_FROM)))
  const active = p > PULSE_FROM && p < BOUNCE_START
  return { count: (PULSES * (PULSE_SPEEDUP ** u - 1)) / (PULSE_SPEEDUP - 1), strength: active ? 0.25 + 0.75 * u : 0 }
}
