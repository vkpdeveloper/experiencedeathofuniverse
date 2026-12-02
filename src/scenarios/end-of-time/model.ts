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
export const FREEZE = 0.75
/** The edge of spacetime appears, sweeps through the frozen scene... */
export const EDGE_IN = 0.785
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
// Film time. The film runs a variable-speed time-lapse: one hour per second
// at the start and the end (so the planet visibly turns and its moons creep),
// up to hundreds of millions of years per second in the middle. The rate is
// piecewise exponential in progress, so the elapsed time integrates in closed
// form.

const HOUR = Math.log10(1 / (365.25 * 24)) // one hour per film second
const DAY = Math.log10(1 / 365.25)

function rateKeys(peak: number): [number, number][] {
  return [
    [0, HOUR],
    [0.04, HOUR],
    [0.1, 2],
    [0.15, 6],
    [0.19, 7.2],
    [0.26, 7.2],
    [0.31, peak],
    [0.45, peak],
    [0.5, 7.2],
    [0.56, 7],
    [0.6, 4],
    [0.645, 0.5],
    [0.675, DAY],
    [0.695, HOUR],
    [FREEZE, HOUR],
  ]
}

/** Years that pass between progress `from` and `to` for a given rate curve. */
function integrate(keys: [number, number][], from: number, to: number) {
  let years = 0
  for (let i = 1; i < keys.length; i++) {
    const [p0, l0] = keys[i - 1]
    const [p1, l1] = keys[i]
    const start = Math.max(from, p0)
    const end = Math.min(to, p1)
    if (end <= start) continue
    const slope = (l1 - l0) / (p1 - p0)
    const lStart = l0 + slope * (start - p0)
    const lEnd = l0 + slope * (end - p0)
    // ∫ 10^(l0 + slope (x - p0)) dx, in film seconds.
    years +=
      Math.abs(slope) < 1e-12
        ? 10 ** l0 * (end - start)
        : (10 ** lEnd - 10 ** lStart) / (slope * Math.LN10)
  }
  return years * DURATION_SECONDS
}

/** The peak rate is solved so that time ends exactly at the median. */
const RATE_KEYS = (() => {
  let lo = 6
  let hi = 11
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2
    if (integrate(rateKeys(mid), 0, FREEZE) < END_YEARS) lo = mid
    else hi = mid
  }
  return rateKeys(lo)
})()
const rateLog = keyframes(RATE_KEYS)

/**
 * The film's two halves keep time from opposite ends: years since today in
 * the first half, years before the end in the second. Either way the number
 * is small where the film runs slowly, so an hour stays exact against
 * billions of years.
 */
const LATE = 0.5
/** Years still to go at progress p (0 once time has ended). */
export const yearsLeft = (p: number) => integrate(RATE_KEYS, p, FREEZE)

/** Years from now at progress p. Stops at END_YEARS. */
export function yearsAt(p: number) {
  if (p >= FREEZE) return END_YEARS
  return p > LATE ? END_YEARS - yearsLeft(p) : integrate(RATE_KEYS, 0, p)
}

/**
 * Where something with the given period is in its cycle (0..1) at progress p,
 * exact to well under a second of film time.
 */
export function turn(p: number, periodYears: number, phase = 0) {
  const whole = END_YEARS / periodYears
  const x = p > LATE ? whole - Math.floor(whole) - yearsLeft(p) / periodYears + phase : integrate(RATE_KEYS, 0, p) / periodYears + phase
  return x - Math.floor(x)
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
// for the planet's rings and moons. The star system is drawn 200,000 times
// larger than life relative to the galaxy so it can sit inside it
// (1 AU = 1e-3 kpc).
//
// Directions are in the planet's own frame: y is its spin axis, and the rings
// and moons lie in the xz plane.

export const AU_IN_KPC = 1e-3
const AU_M = 1.495978707e11
const JUPITER_RADIUS_AU = 7.1492e7 / AU_M
const JUPITER_MASS = 1.89813e27
const TAU = 2 * Math.PI

type Vec3 = [number, number, number]

const rng = createRng(deriveSeed(sessionSeed, 'end-of-time-system'))

const PALETTES = [
  // Jupiter-like belts and zones
  [[0.86, 0.74, 0.58], [0.56, 0.36, 0.23], [0.93, 0.88, 0.78], [0.45, 0.33, 0.27]],
  // Saturn-like pale gold
  [[0.88, 0.78, 0.56], [0.7, 0.55, 0.34], [0.93, 0.87, 0.7], [0.58, 0.52, 0.42]],
  // Ice giant
  [[0.5, 0.74, 0.84], [0.33, 0.55, 0.74], [0.68, 0.87, 0.92], [0.3, 0.47, 0.66]],
] as const

const massJ = rng.range(0.3, 1.8)
const radiusRj = 0.85 + 0.2 * Math.min(1, massJ)
const moonCount = rng.int(3, 6)
const moonColors = [
  [0.85, 0.78, 0.45], // sulphur
  [0.82, 0.8, 0.76], // ice
  [0.55, 0.52, 0.5], // old rock
  [0.6, 0.55, 0.48], // dark ice
] as const
/** Moon orbits, in planet radii: each about 1.6 times the last, like Jupiter's inner three. */
const moonDistances = [3.9, 6.2, 9.9, 15.7, 26.4].map((d) => d * rng.range(0.92, 1.08))

/** Tilt of the spin axis from the orbit (Saturn 26.7°, Neptune 28.3°). */
const obliquity = rng.range(0.27, 0.47)
const orbitAu = rng.range(1.4, 4.5)

// The film opens near midsummer, with the rings wide open to the star, and
// time ends as an equinox nears, the star low over the rings and the planet's
// shadow stretched far across them. Both seasons are met by nudging the
// orbit's period by under a billionth.
const START_SUN = 0.8 * obliquity
/** Height of the star above the rings when time ends, radians. */
const END_SUN = (10 * Math.PI) / 180
const seasonAngle = (height: number) => Math.asin(Math.sin(height) / Math.sin(obliquity)) / TAU
const startTurn = seasonAngle(START_SUN)
const endTurn = seasonAngle(END_SUN)
/** Kepler's third law around one solar mass: P[yr] = a[AU]^1.5. */
export const planetPeriodYears = END_YEARS / (Math.round(END_YEARS / orbitAu ** 1.5 + startTurn - endTurn) + endTurn - startTurn)

/** Direction to the star at progress p. Its orbit is tilted from the rings about the x axis. */
export function starDirection(p: number): Vec3 {
  const phi = TAU * turn(p, planetPeriodYears, startTurn)
  return [Math.cos(phi), Math.sin(phi) * Math.sin(obliquity), -Math.sin(phi) * Math.cos(obliquity)]
}

/**
 * A viewpoint near the planet at progress p. `azimuth` is measured in the
 * ring plane from the direction of the star (0° = fully lit, 180° = night
 * side, the star to the left of the planet for positive angles), `elevation`
 * above the sunlit face of the rings.
 */
export function viewDirection(p: number, azimuthDeg: number, elevationDeg: number): Vec3 {
  const [lx, ly, lz] = starDirection(p)
  const flat = Math.hypot(lx, lz)
  const sx = lx / flat
  const sz = lz / flat
  const az = (azimuthDeg * Math.PI) / 180
  const el = (elevationDeg * Math.PI) / 180
  const c = Math.cos(az) * Math.cos(el)
  const s = Math.sin(az) * Math.cos(el)
  return [sx * c + sz * s, Math.sin(el) * Math.sign(ly), sz * c - sx * s]
}

/** The opening and closing views of the planet: azimuth and elevation (degrees), distance (1 = it just fits). */
export const FIRST_VIEW = { azimuth: -62, elevation: 26, distance: 0.92 }
export const LAST_VIEW = { azimuth: 76, elevation: 17, distance: 1.14 }

const moons = Array.from({ length: moonCount }, (_, i) => {
  const aRadii = moonDistances[i]
  const aM = aRadii * radiusRj * 7.1492e7
  // Kepler: P = 2π sqrt(a^3 / GM).
  const periodYears = (TAU * Math.sqrt(aM ** 3 / (G * massJ * JUPITER_MASS))) / 3.15576e7
  return {
    distance: aRadii, // planet radii
    radius: i === 0 ? rng.range(0.032, 0.037) : rng.range(0.021, 0.037), // planet radii (Galilean moons: 0.022-0.037 RJ)
    periodYears,
    phase: rng.range(0, 1),
    color: moonColors[i % moonColors.length],
  }
})
// The innermost moon is the fastest thing in the last view, so it is the one
// caught mid-flight: time ends as it swings past below the rings, in frame.
{
  const moon = moons[0]
  const [lx, , lz] = starDirection(FREEZE)
  const sunward = Math.atan2(-lz, lx)
  const whole = END_YEARS / moon.periodYears
  moon.phase = (sunward + ((LAST_VIEW.azimuth - 24) * Math.PI) / 180) / TAU - (whole - Math.floor(whole))
}

export const SYSTEM = {
  /** Giant planet's orbit around the star, AU. */
  orbitAu,
  obliquity,
  radiusAu: JUPITER_RADIUS_AU * radiusRj,
  /** Polar radius over equatorial radius: fast-spinning giants bulge (Jupiter 0.935, Saturn 0.902). */
  oblateness: rng.range(0.9, 0.935),
  /** One turn of the planet (Jupiter 9.9 h, Saturn 10.7 h, Neptune 16.1 h). */
  dayYears: rng.range(9.9, 16) / 24 / 365.25,
  palette: rng.pick(PALETTES),
  ringBrightness: rng.range(0.75, 1),
  /** Which way the planet leans on screen in the last view, radians. */
  lean: rng.range(0.3, 0.44) * (rng.next() < 0.5 ? -1 : 1),
  heading: rng.range(0, TAU),
  /** Where the system sits in its galaxy, kpc. */
  galacticRadius: rng.range(6.5, 9.5),
  galacticPhase: rng.range(0, TAU),
  moons,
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
