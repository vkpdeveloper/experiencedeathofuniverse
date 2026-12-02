import { clamp, keyframes } from '../../engine/mapping'
import { constantW, integrateExpansion, lambdaCdm, matter, radiation } from '../../engine/physics/cosmology'
import { G } from '../../engine/physics/constants'
import { createRng, deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'

// The physics behind "The End of Time" (Bousso, Freivogel, Leichenauer &
// Rosenhaus 2010, arXiv:1009.4698). Everything here is a pure function of
// timeline progress p (0..1) and the session seed.

export const DURATION_SECONDS = 100
/** Progress at which time ends. Nothing moves after this. */
export const FREEZE = 0.735
/** The edge of spacetime appears, sweeps through the frozen scene... */
export const EDGE_IN = 0.765
/** ...and reaches the viewer: nothing is left. */
export const GONE = 0.975

// ---------------------------------------------------------------------------
// When time ends: the causal-patch distribution (BFLR section 4.1).
// A comoving observer leaves the causal patch when the comoving event horizon
// chi_E(t) = int_t^inf dt'/a shrinks to their distance, so the remaining time
// is distributed as dp/dt ∝ 4π chi_E(t)^2 / a(t).
// We use BFLR's own WMAP5+SN+BAO cosmology (H0 70.5, Ωm 0.274, ΩΛ 0.726), which
// reproduces their published numbers: mean 5.3 Gyr, median 3.7 Gyr. (The same
// formula with Planck 2018 gives a mean of 5.7 Gyr and a median of 3.9 Gyr.)

const ODDS_UNTIL_GYR = 150
const odds = (() => {
  const steps = 15000
  const h0 = 70.5
  const { samples } = integrateExpansion([matter(0.274), radiation(8.5e-5), constantW(0.726, -1)], {
    untilGyr: ODDS_UNTIL_GYR,
    steps,
    h0,
  })
  const n = samples.length
  const dt = samples[1].tGyr
  const last = samples[n - 1]
  // Beyond the last sample the universe is de Sitter: a ∝ e^{Ht}.
  const hInf = (last.hRatio * h0) / 977.79 // 1/Gyr (1/H0 = 977.79/H0 Gyr)
  const chi = new Float64Array(n)
  chi[n - 1] = 1 / (last.a * hInf)
  for (let i = n - 2; i >= 0; i--) chi[i] = chi[i + 1] + 0.5 * dt * (1 / samples[i].a + 1 / samples[i + 1].a)
  const weight = samples.map((s, i) => chi[i] ** 2 / s.a)
  const cdf = new Float64Array(n)
  for (let i = 1; i < n; i++) cdf[i] = cdf[i - 1] + 0.5 * dt * (weight[i] + weight[i - 1])
  // The de Sitter tail decays as e^{-3Ht}.
  const total = cdf[n - 1] + weight[n - 1] / (3 * hInf)
  for (let i = 0; i < n; i++) cdf[i] /= total
  return { cdf, dt }
})()

/** Chance that time has ended for us within `gyr` billion years from now. */
export function chanceEnded(gyr: number) {
  const x = gyr / odds.dt
  if (x >= odds.cdf.length - 1) return 1
  const i = Math.floor(x)
  return odds.cdf[i] + (odds.cdf[i + 1] - odds.cdf[i]) * (x - i)
}

/** The median: a 50% chance that time ends before this (≈3.65 Gyr). */
export const END_YEARS = (() => {
  let lo = 0
  let hi = 20
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2
    if (chanceEnded(mid) < 0.5) lo = mid
    else hi = mid
  }
  return lo * 1e9
})()

// ---------------------------------------------------------------------------
// Film time. The film runs a variable-speed time-lapse: one day per
// second at the start and the end (so moons visibly orbit), up to hundreds of
// millions of years per second in the middle. The rate is piecewise
// exponential in progress, so the elapsed time integrates in closed form.

const DAYS = 1 / 365.25
const SLOW = Math.log10(DAYS) // one day per film second

function rateKeys(peak: number): [number, number][] {
  return [
    [0, SLOW],
    [0.05, SLOW],
    [0.1, 2],
    [0.15, 6],
    [0.19, 7.2],
    [0.26, 7.2],
    [0.31, peak],
    [0.45, peak],
    [0.5, 7.2],
    [0.56, 7],
    [0.6, 4],
    [0.65, 0.5],
    [0.69, SLOW],
    [FREEZE, SLOW],
  ]
}

/** Years elapsed between progress 0 and p for a given rate curve. */
function integrate(keys: [number, number][], p: number) {
  let years = 0
  for (let i = 1; i < keys.length; i++) {
    const [p0, l0] = keys[i - 1]
    const [p1, l1] = keys[i]
    if (p <= p0) break
    const end = Math.min(p, p1)
    const slope = (l1 - l0) / (p1 - p0)
    const lEnd = l0 + slope * (end - p0)
    // ∫ 10^(l0 + slope (x - p0)) dx, in film seconds.
    years +=
      Math.abs(slope) < 1e-12
        ? 10 ** l0 * (end - p0)
        : (10 ** lEnd - 10 ** l0) / (slope * Math.LN10)
  }
  return years * DURATION_SECONDS
}

/** The peak rate is solved so that time ends exactly at the median. */
const RATE_KEYS = (() => {
  let lo = 6
  let hi = 11
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2
    if (integrate(rateKeys(mid), FREEZE) < END_YEARS) lo = mid
    else hi = mid
  }
  return rateKeys(lo)
})()
const rateLog = keyframes(RATE_KEYS)

/** Years from now at progress p. Stops at END_YEARS. */
export function yearsAt(p: number) {
  if (p >= FREEZE) return END_YEARS
  // Near the end, integrate backwards so days stay exact.
  if (p > 0.5) return END_YEARS - (integrate(RATE_KEYS, FREEZE) - integrate(RATE_KEYS, p))
  return integrate(RATE_KEYS, p)
}

/** Film speed in years per second (at 1x). Zero once time has ended. */
export function yearsPerSecond(p: number) {
  return p >= FREEZE ? 0 : 10 ** rateLog(p)
}

// ---------------------------------------------------------------------------
// The ordinary future.

/**
 * A Sun-like star brightens as it ages: L(t) = L_now / (1 + 0.4 (1 - t/t_now))
 * (Gough 1981, Solar Physics 74, 21), with t_now = 4.57 Gyr.
 */
export function starLuminosity(years: number) {
  const age = 4.57 + years / 1e9
  return 1 / (1 + 0.4 * (1 - age / 4.57))
}

/** Expansion of the universe, Planck 2018 ΛCDM (engine integrator). */
const expansion = integrateExpansion(lambdaCdm(), { untilGyr: 5, steps: 1000 })
export const scaleFactor = (years: number) => expansion.aAt(years / 1e9)

// Galaxy rotation: flat rotation curve v = 220 km/s (Kerr & Lynden-Bell 1986),
// rising as a solid body inside 2 kpc. Spiral arms are density waves that turn
// rigidly at a pattern speed near 28 km/s/kpc (Milky Way estimates span about
// 20 to 30, see the review by Gerhard 2011). 1 km/s = 1.0227 kpc/Gyr.
export const GALAXY = {
  scaleLength: 2.6, // kpc
  vCircular: 220 * 1.0227, // kpc/Gyr
  rTurn: 2, // kpc
  patternSpeed: 28 * 1.0227, // rad/Gyr
}
export const angularSpeed = (rKpc: number) => GALAXY.vCircular / Math.max(rKpc, GALAXY.rTurn)

// ---------------------------------------------------------------------------
// The star system, picked by the seed. Units: AU for the system, planet radii
// for the planet's moons. The star system is drawn 200,000 times larger than
// life relative to the galaxy so it can sit inside it (1 AU = 1e-3 kpc).

export const AU_IN_KPC = 1e-3
const AU_M = 1.495978707e11
const JUPITER_RADIUS_AU = 7.1492e7 / AU_M
const JUPITER_MASS = 1.89813e27

const rng = createRng(deriveSeed(sessionSeed, 'end-of-time-system'))

const PALETTES = [
  // Jupiter-like belts and zones
  [[0.86, 0.74, 0.58], [0.64, 0.45, 0.3], [0.93, 0.88, 0.78], [0.55, 0.38, 0.27]],
  // Saturn-like pale gold
  [[0.88, 0.8, 0.6], [0.78, 0.66, 0.45], [0.92, 0.86, 0.7], [0.7, 0.6, 0.42]],
  // Ice giant
  [[0.55, 0.78, 0.86], [0.45, 0.68, 0.8], [0.62, 0.84, 0.9], [0.4, 0.6, 0.74]],
] as const

const massJ = rng.range(0.3, 1.8)
const radiusRj = 0.85 + 0.2 * Math.min(1, massJ)
const moonCount = rng.int(3, 5)
const moonColors = [
  [0.85, 0.78, 0.45], // sulphur
  [0.82, 0.8, 0.76], // ice
  [0.55, 0.52, 0.5], // old rock
  [0.6, 0.55, 0.48], // dark ice
] as const
/** Moon orbits, in planet radii (Galilean-like spacing, perturbed). */
const moonDistances = [5.9, 9.4, 15, 26.4].map((d) => d * rng.range(0.85, 1.15))

export const SYSTEM = {
  /** Giant planet's orbit around the star, AU. Period from Kepler's third law. */
  orbitAu: rng.range(1.4, 4.5),
  orbitPhase: rng.range(0, Math.PI * 2),
  obliquity: rng.range(0.12, 0.45), // radians
  ringTilt: rng.range(0, Math.PI * 2),
  radiusAu: JUPITER_RADIUS_AU * radiusRj,
  palette: rng.pick(PALETTES),
  ringBrightness: rng.range(0.5, 1),
  /** Where the system sits in its galaxy, kpc. */
  galacticRadius: rng.range(6.5, 9.5),
  galacticPhase: rng.range(0, Math.PI * 2),
  moons: Array.from({ length: moonCount }, (_, i) => {
    const aRadii = moonDistances[i]
    const aM = aRadii * radiusRj * 7.1492e7
    // Kepler: P = 2π sqrt(a^3 / GM).
    const periodYears = (2 * Math.PI * Math.sqrt(aM ** 3 / (G * massJ * JUPITER_MASS))) / 3.15576e7
    return {
      distance: aRadii, // planet radii
      radius: rng.range(0.021, 0.037), // planet radii (Galilean moons: 0.022-0.037 RJ)
      periodYears,
      phase: rng.range(0, 1),
      color: moonColors[i % moonColors.length],
    }
  }),
}
/** Kepler's third law around one solar mass: P[yr] = a[AU]^1.5. */
export const planetPeriodYears = SYSTEM.orbitAu ** 1.5

/** Fractional part of years / period, computed in double precision. */
export const orbitFraction = (years: number, periodYears: number, phase = 0) => {
  const x = years / periodYears + phase
  return x - Math.floor(x)
}

/**
 * How smeared a periodic motion looks at the current film speed: 0 = crisp,
 * 1 = a blur (more than ~12 cycles per second). Like a long exposure.
 */
export function smear(p: number, periodYears: number) {
  const cyclesPerSecond = yearsPerSecond(p) / periodYears
  return clamp((Math.log10(Math.max(cyclesPerSecond, 1e-9)) - Math.log10(3)) / Math.log10(4))
}

/** Galactic position of the system (kpc) at a given time. Trailing arms turn toward -θ. */
export function systemPosition(years: number): [number, number, number] {
  const r = SYSTEM.galacticRadius
  const theta = SYSTEM.galacticPhase - angularSpeed(r) * (years / 1e9)
  return [r * Math.cos(theta), 0.02, r * Math.sin(theta)]
}

export const galaxyLaps = (years: number) => (angularSpeed(SYSTEM.galacticRadius) * years) / 1e9 / (2 * Math.PI)
