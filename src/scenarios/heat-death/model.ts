// Physics model for Heat Death. Everything here is a pure function of the
// timeline progress, so the scene can be scrubbed anywhere. Numbers come from
// docs/universe-deaths/01-heat-death.md unless a comment says otherwise.

import { keyframes } from '../../engine/mapping'
import { planck2018 } from '../../engine/physics/constants'
import { integrateExpansion, lambdaCdm } from '../../engine/physics/cosmology'
import { powerOfTen, superscript } from '../../engine/physics/format'

// ---------------------------------------------------------------- the clock

/**
 * Progress -> log10(years from now + 1e7). Logarithmic because the story spans
 * a billion years to 10^100 years. Stretches where things happen (the merger,
 * the last stars, the black hole flashes) and races through the empty decades.
 */
const L_OFFSET = 7
export const clockPoints: [number, number][] = [
  [0, L_OFFSET],
  [0.06, 9.0], // 1 billion years
  [0.08, 9.3], // 2 billion years: the Large Magellanic Cloud has merged
  [0.2, 10.0], // 10 billion years: Milky Way and Andromeda have merged
  [0.34, 11.4], // 250 billion years: every other galaxy has gone
  [0.45, 12.9], // 8 trillion years: only red dwarfs left
  [0.55, 14.2], // 160 trillion years: starlight is over
  [0.62, 20.5], // galaxy evaporated
  [0.67, 31], // last stars swallowed by the central black hole
  [0.75, 40], // matter decayed
  [0.79, 68.8], // stellar black holes start to pop
  [0.86, 72.6], // last stellar black hole
  [0.885, 96.0],
  [0.925, 96.9], // central black hole evaporates
  [0.965, 120],
  [1, 1000],
]
export const logClock = keyframes(clockPoints)

/** log10(years from now), valid for every progress (approximate below 1e7 yr). */
export const etaAt = (p: number) => {
  const L = logClock(p)
  // years = 10^L - 10^7, so progress 0 is exactly "now".
  return L > 15 ? L : Math.log10(Math.max(10 ** L - 10 ** L_OFFSET, 1))
}

export const yearsAt = (p: number) => Math.max(10 ** logClock(p) - 10 ** L_OFFSET, 0)

/** Years from now in Gyr, capped so shaders keep float precision. */
export const gyrAt = (p: number) => Math.min(yearsAt(p) / 1e9, 1e6)

// ---------------------------------------------------------------- expansion

// Planck 2018 LambdaCDM, integrated with the engine's Friedmann solver.
const EXPANSION_GYR = 200
const history = integrateExpansion(lambdaCdm(), { untilGyr: EXPANSION_GYR, steps: 4000 })

/** Asymptotic Hubble time 1/H_Lambda = 1/(H0 sqrt(Omega_Lambda)), ~17.4 Gyr. */
export const HUBBLE_LAMBDA_GYR = 977.8 / (planck2018.H0 * Math.sqrt(planck2018.omegaLambda))

/** Event horizon radius c/H_Lambda in Mpc (~5340 Mpc, 17.4 billion light years). */
export const HORIZON_MPC = 299_792.458 / (planck2018.H0 * Math.sqrt(planck2018.omegaLambda))

/** log10 of the scale factor (1 today). Exponential de Sitter growth after 200 Gyr. */
export function log10ScaleFactor(years: number) {
  const gyr = years / 1e9
  if (gyr <= EXPANSION_GYR) return Math.log10(history.aAt(gyr))
  const base = Math.log10(history.aAt(EXPANSION_GYR))
  return base + (gyr - EXPANSION_GYR) / HUBBLE_LAMBDA_GYR / Math.LN10
}

/** Same, from log10(years), for times too large for a double. */
export function log10log10ScaleFactor(log10Years: number) {
  // a ~ exp(t / t_Lambda): log10(log10 a) = log10(t) - log10(t_Lambda ln 10).
  return log10Years - Math.log10(HUBBLE_LAMBDA_GYR * 1e9 * Math.LN10)
}

/**
 * de Sitter horizon temperature T = hbar H_Lambda / (2 pi k_B) ~ 2.2e-30 K
 * (Gibbons & Hawking 1977). The temperature floor of heat death.
 */
export const DE_SITTER_K = 2.2e-30

/** log10 of the temperature of empty space: the CMB until it drops below the horizon glow. */
export function log10SpaceTemperature(log10Years: number) {
  if (log10Years > 15) return Math.log10(DE_SITTER_K)
  const cmb = Math.log10(planck2018.tCmb) - log10ScaleFactor(10 ** log10Years)
  return Math.max(cmb, Math.log10(DE_SITTER_K))
}

// ---------------------------------------------------------------- the Local Group

// Milky Way - Andromeda relative orbit in Mpc and Gyr. Today: separation
// 0.77 Mpc, approaching at 109 km/s with ~57 km/s sideways (van der Marel et
// al. 2012, 2019). Total mass 2.5e12 solar masses, softened point masses plus
// a simple dynamical-friction drag that makes the halos merge: first pass at
// ~4.4 Gyr, merged by ~9 Gyr. Sawala et al. 2025 give roughly even odds of a
// merger within 10 Gyr; in heat death the Local Group coalesces anyway by
// 10^11-10^12 yr (Adams & Laughlin 1997).
export const MASS_FRACTION_M31 = 1.5 / 2.5
const ORBIT_DT = 0.01
const ORBIT_GYR = 40
const orbit = (() => {
  const G = 4.498e-15 // Mpc^3 / (Msun Gyr^2)
  const kms = 1.0227e-3 // Mpc/Gyr per km/s
  const GM = G * 2.5e12
  const eps = 0.03
  let x = 0.77
  let y = 0
  let vx = -109 * kms
  let vy = 57 * kms
  const sub = 5
  const dt = ORBIT_DT / sub
  const n = Math.round(ORBIT_GYR / ORBIT_DT)
  const table = new Float32Array((n + 1) * 2)
  const acc = (px: number, py: number, qx: number, qy: number) => {
    const r2 = px * px + py * py
    const f = -GM / (r2 + eps * eps) ** 1.5
    const drag = 1.2 / (1 + r2 / 0.0025)
    return [f * px - drag * qx, f * py - drag * qy]
  }
  table[0] = x
  table[1] = y
  for (let i = 1; i <= n; i++) {
    for (let s = 0; s < sub; s++) {
      // Midpoint (RK2) step.
      const [ax, ay] = acc(x, y, vx, vy)
      const mvx = vx + (ax * dt) / 2
      const mvy = vy + (ay * dt) / 2
      const [bx, by] = acc(x + (vx * dt) / 2, y + (vy * dt) / 2, mvx, mvy)
      x += mvx * dt
      y += mvy * dt
      vx += bx * dt
      vy += by * dt
    }
    table[i * 2] = x
    table[i * 2 + 1] = y
  }
  return table
})()

/** Andromeda relative to the Milky Way, in the orbital plane (Mpc). */
export function relativeOrbit(gyr: number): [number, number] {
  const f = Math.min(gyr, ORBIT_GYR) / ORBIT_DT
  const i = Math.min(Math.floor(f), orbit.length / 2 - 2)
  const t = f - i
  return [
    orbit[i * 2] * (1 - t) + orbit[i * 2 + 2] * t,
    orbit[i * 2 + 1] * (1 - t) + orbit[i * 2 + 3] * t,
  ]
}

// ---------------------------------------------------------------- stars

/**
 * Main-sequence lifetime in years. Power law through 1e10 yr for the Sun and
 * ~1.1e13 yr for a 0.08 solar-mass star (Laughlin, Bodenheimer & Adams 1997).
 */
export const lifetimeYears = (mass: number) => 1e10 * mass ** -2.77

/** Main-sequence surface temperature (K) by mass (solar masses), Pecaut & Mamajek 2013. */
const msTemperature = keyframes([
  [0.08, 2600], [0.1, 2800], [0.2, 3150], [0.4, 3500], [0.5, 3800], [0.7, 4400],
  [0.8, 5000], [1, 5772], [1.2, 6250], [1.5, 6900], [2, 8600], [3, 11000],
  [5, 15000], [10, 25000], [20, 33000], [40, 40000],
])
export const mainSequenceTemperature = (mass: number) => msTemperature(mass)

/** Combined stars of the Milky Way (~2e11) and Andromeda (~1e12). */
const STARS_TODAY = 1.2e12

/** Kroupa (2001) IMF: number of stars from 0.08 Msun up to m (arbitrary units). */
function kroupaCumulative(m: number) {
  const low = (a: number, b: number) => (a ** -0.3 - b ** -0.3) / 0.3 // dN/dm ~ m^-1.3
  const high = (a: number, b: number) => (0.5 * (a ** -1.3 - b ** -1.3)) / 1.3 // ~ m^-2.3, continuous at 0.5
  if (m <= 0.5) return low(0.08, Math.max(m, 0.08))
  return low(0.08, 0.5) + high(0.5, m)
}

/**
 * Stars still burning hydrogen. A star dies once the time since its birth
 * exceeds its lifetime; with typical ages ~8 Gyr the turnoff mass falls from
 * ~1 Msun today to 0.08 Msun at ~1.1e13 years.
 */
export function starsShining(years: number) {
  const turnoff = (age: number) => (age / 1e10) ** (-1 / 2.77)
  const now = kroupaCumulative(turnoff(8e9))
  const then = turnoff(years + 8e9)
  if (then <= 0.08) return 0
  return (STARS_TODAY * kroupaCumulative(then)) / now
}

// ---------------------------------------------------------------- the dark eras

/** Evaporation and swallowing windows in log10(years), shared with the star shader. */
export const EJECT_ETA: [number, number] = [17.3, 20.3] // Adams & Laughlin: eta ~19
export const SINK_ETA: [number, number] = [24, 30.5] // GW orbital decay eta ~24, swallowed eta ~30
export const EJECT_FRACTION = 0.9 // 90-99% ejected, 1-10% end in the central black hole

/** Dead stars still bound to the galaxy. */
export function deadStarsBound(eta: number) {
  const ejected = EJECT_FRACTION * smoothLinear(EJECT_ETA, eta)
  const sunk = (1 - EJECT_FRACTION) * smoothLinear(SINK_ETA, eta)
  return STARS_TODAY * (1 - ejected - sunk)
}
const smoothLinear = ([a, b]: [number, number], x: number) => Math.min(1, Math.max(0, (x - a) / (b - a)))

/** Proton lifetime, Adams & Laughlin's fiducial 1e37 yr (Super-K floor 2.4e34 yr). */
export const PROTON_LIFETIME_LOG = 37

/** Fraction of ordinary matter left, exp(-t / tau_p), as log10. */
export function log10MatterLeft(eta: number) {
  if (eta < 30) return 0
  return (-(10 ** (eta - PROTON_LIFETIME_LOG)) / Math.LN10)
}

/**
 * Hawking evaporation time for photons + gravitons only (neutrinos are
 * massive): ~1.1e67 yr for one solar mass, scaling as M^3 (Page 1976, as
 * worked out in the research file).
 */
export const log10EvaporationYears = (solarMasses: number) => Math.log10(1.1e67) + 3 * Math.log10(solarMasses)

/**
 * Central black hole of the merged galaxy: Sgr A* (4.3e6) plus Andromeda's
 * (~1.4e8), grown by swallowing a few percent of the stars (Adams & Laughlin:
 * 1-10%, giving 1e9-1e10 solar masses).
 */
export const CENTRAL_BH_MASS = 8e9
export const CENTRAL_BH_ETA = log10EvaporationYears(CENTRAL_BH_MASS) // ~96.8

/** Hawking temperature 6.17e-8 K x (Msun / M). Mass shrinks as (1 - t/tau)^(1/3). */
export function centralBlackHole(eta: number) {
  const left = eta >= CENTRAL_BH_ETA ? 0 : Math.max(1 - 10 ** (eta - CENTRAL_BH_ETA), 0)
  const mass = CENTRAL_BH_MASS * Math.cbrt(left)
  return { mass, temperature: mass > 0 ? 6.17e-8 / mass : Infinity }
}

// ---------------------------------------------------------------- formatting

/** "1.2 trillion" style counts. */
export function formatCount(n: number) {
  if (n < 1) return 'none'
  const scales: [number, string][] = [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million']]
  for (const [size, word] of scales) if (n >= size) return `${Number((n / size).toPrecision(2))} ${word}`
  return Math.round(n).toLocaleString('en-US')
}

/** Scale factor from its log10, up to 10^(10^1000). */
export function formatScale(log10a: number, log10log10a: number) {
  if (log10a < 3) return `${Number((10 ** log10a).toPrecision(3)).toLocaleString('en-US')}× today`
  if (log10a < 300) return `${powerOfTen(10 ** log10a)}× today`
  if (log10log10a < 6) return `10${superscript(Math.round(log10a))}× today`
  return `10^(10${superscript(Math.round(log10log10a))})× today`
}
