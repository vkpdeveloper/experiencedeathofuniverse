import { keyframes } from '../../engine/mapping'
import {
  au,
  c,
  earthMass,
  earthRadius,
  G,
  hubbleTimeGyr,
  megaparsec,
  planck2018,
  planckTime,
  secondsPerYear,
} from '../../engine/physics/constants'
import { constantW, integrateExpansion, matter, radiation } from '../../engine/physics/cosmology'

// The Big Rip for constant phantom dark energy, w = -1.5: the textbook case of
// Caldwell, Kamionkowski & Weinberg 2003 (CKW, arXiv:astro-ph/0302506).
// Sources and derivations: docs/universe-deaths/02-big-rip.md.

export const W = -1.5
/** Near the rip a ∝ (t_rip - t)^-N, N = 2 / (3|1+w|) = 4/3. */
export const N = 2 / (3 * Math.abs(1 + W))
/**
 * CKW dissociation rule: a system with orbital period P comes apart at
 * t_rip - t ≈ P √(2|1+3w|) / (6π|1+w|), which is 0.28 P for w = -1.5.
 */
export const RIP_FACTOR = Math.sqrt(2 * Math.abs(1 + 3 * W)) / (6 * Math.PI * Math.abs(1 + W))
export const unbindAt = (periodSeconds: number) => RIP_FACTOR * periodSeconds

export const YEAR = secondsPerYear
export const DAY = 86400
export const MYR = 1e6 * YEAR
export const GYR = 1e9 * YEAR
export const KPC = megaparsec / 1000
export const BOHR = 5.29177210903e-11 // m
export const FERMI = 1e-15 // m

// ---------------------------------------------------------------------------
// Expansion: Planck 2018 matter + radiation with phantom dark energy in place
// of the cosmological constant, integrated until the scale factor is 1000x
// today. From there on the phantom term is all that matters (matter is 1e-14
// of it) and the exact tail a ∝ dt^-N, H = N / dt takes over.

const history = integrateExpansion(
  [matter(planck2018.omegaM), radiation(planck2018.omegaR), constantW(planck2018.omegaLambda, W)],
  { untilGyr: 40, steps: 40_000, ripA: 1000 },
)
const samples = history.samples
const last = samples[samples.length - 1]
const hubbleTime = hubbleTimeGyr(planck2018.H0)
const step = samples[1].tGyr
const tailGyr = N / (last.hRatio / hubbleTime)
/** Time from today to the rip, about 22.6 Gyr (dossier: 22.7 Gyr for Planck 2018). */
export const ripGyr = last.tGyr + tailGyr
const tailSeconds = tailGyr * GYR

// Comoving distance light can still cover before the rip, from each sample on
// (in Gyr of light travel): the future event horizon is a(t) times this.
const remaining = new Float64Array(samples.length)
remaining[samples.length - 1] = tailGyr / (last.a * (N + 1))
for (let i = samples.length - 2; i >= 0; i--) {
  remaining[i] = remaining[i + 1] + 0.5 * step * (1 / samples[i].a + 1 / samples[i + 1].a)
}

export type Cosmos = {
  /** Seconds until the rip. */
  dt: number
  /** Scale factor, 1 today. */
  a: number
  /** Hubble rate in 1/s. */
  hubble: number
  /** Proper radius of the future event horizon in metres. */
  horizon: number
}

/** Writes the state of the universe `dt` seconds before the rip into `out`. */
export function cosmosAt(dt: number, out: Cosmos) {
  out.dt = dt
  if (dt <= 0) {
    out.a = Infinity
    out.hubble = Infinity
    out.horizon = 0
  } else if (dt <= tailSeconds) {
    out.a = last.a * (tailSeconds / dt) ** N
    out.hubble = N / dt
    // d_EH = c dt / (N + 1) = 3|1+w| / (2 + 3|1+w|) c dt, i.e. 3/7 c dt (dossier, Horizons).
    out.horizon = (c * dt) / (N + 1)
  } else {
    const x = Math.min(Math.max((ripGyr - dt / GYR) / step, 0), samples.length - 1.000001)
    const i = Math.floor(x)
    const f = x - i
    const s0 = samples[i]
    const s1 = samples[i + 1]
    out.a = s0.a + (s1.a - s0.a) * f
    out.hubble = (s0.hRatio + (s1.hRatio - s0.hRatio) * f) / hubbleTime / GYR
    out.horizon = out.a * (remaining[i] + (remaining[i + 1] - remaining[i]) * f) * c * GYR
  }
  return out
}

/** 1 + z of a comoving source at proper distance d with the horizon at h. */
export function onePlusZ(d: number, h: number) {
  const q = Math.min(d / Math.max(h, 1e-300), 0.999)
  return (1 - q) ** (-N / (N + 1))
}

// ---------------------------------------------------------------------------
// Timeline: progress maps to log10(seconds until the rip), so every factor of
// ten gets screen time and the last instants are not crushed into one frame.

const L = Math.log10
export const LOG_NOW = L(ripGyr * GYR)
export const P_PLANCK = 0.995

const logSecondsLeft = keyframes([
  // The opening lingers near today so the galaxy is seen turning (~1 turn).
  [0, LOG_NOW],
  [0.05, L(22.3 * GYR)],
  [0.1, L(19 * GYR)],
  [0.2, L(3 * GYR)],
  [0.36, L(200 * MYR)],
  [0.5, L(3 * MYR)],
  [0.53, L(100 * YEAR)],
  [0.625, L(18 * DAY)],
  [0.635, L(11 * DAY)],
  [0.66, L(2.3 * DAY)],
  [0.672, L(1.5 * 3600)],
  [0.7, L(30 * 60)],
  [0.76, L(15 * 60)],
  [0.78, L(8 * 60)],
  [0.79, 0],
  // Nothing comes apart between the Earth's core and the hydrogen bonds of
  // water, so that stretch is short.
  [0.812, -13.2],
  [0.84, -14],
  [0.865, -14.9],
  [0.89, -16.2],
  [0.91, -17],
  [0.93, -18.4],
  [0.945, -20],
  [0.955, -21.5],
  [0.98, -23.8],
  [P_PLANCK, L(planckTime)],
])

/** Seconds until the rip at a timeline position. Reaches 0 exactly at the end. */
export function secondsLeft(p: number) {
  if (p >= 1) return 0
  if (p > P_PLANCK) return (planckTime * (1 - p)) / (1 - P_PLANCK)
  return 10 ** logSecondsLeft(p)
}

/** log10 of seconds left, finite at the end for shaders. */
export const logDtAt = (p: number) => Math.log10(Math.max(secondsLeft(p), 1e-60))

// ---------------------------------------------------------------------------
// Pacing. Everything in this folder is written against the story position
// above (0 today, 1 the rip). The player's progress runs through it unevenly:
// the last act, from the nucleus on, is given room to build, and after the rip
// the screen stays black and silent until the timeline runs out.

export const DURATION = 120
/** [real seconds, story position] */
const PACING = [
  [0, 0],
  [84.5, 0.79],
  [97, 0.935],
  [100.5, 0.955],
  [105.5, 0.98],
  [113, P_PLANCK],
  [115, 1],
] as const
/** Story position at a player progress. */
export const storyAt = keyframes(PACING.map(([seconds, s]) => [seconds / DURATION, s] as const))
/** Player progress at which the story reaches a position. */
export const progressOf = keyframes(PACING.map(([seconds, s]) => [s, seconds / DURATION] as const))

// ---------------------------------------------------------------------------
// What gets torn, and when.

/**
 * Galaxy clusters: a Coma-like cluster has an orbital period of about 3.3 Gyr
 * at ~1 Mpc (dossier, Timeline B), i.e. a circular speed of ~1860 km/s, with
 * a 0.15 Mpc core where the period levels off.
 */
export const clusterPeriod = (rMpc: number) => {
  const r = Math.max(rMpc, 0.01)
  return (3.3 * GYR * r) / (1 - Math.exp(-r / 0.15)) * (1 - Math.exp(-1 / 0.15))
}

/**
 * Milky Way-like galaxy: flat 230 km/s rotation curve with a ~1 kpc core.
 * At the Sun's 8.2 kpc, P = 219 Myr, torn 61 Myr before the end (CKW: 60 Myr).
 */
export const galaxyPeriod = (rKpc: number) =>
  (2 * Math.PI * Math.max(rKpc, 0.02) * KPC) / (230e3 * (1 - Math.exp(-Math.max(rKpc, 0.02) / 1)))

/** Pattern speed of the spiral arms, ~25 km/s/kpc: one turn in ~250 Myr. */
export const PATTERN_PERIOD = (2 * Math.PI * KPC) / 25e3

export type Body = {
  name: string
  /** Orbit radius in AU (for the Moon, around the Earth). */
  a: number
  /** Orbital period in seconds. */
  period: number
  /** Approximate apparent colour, sRGB hex. */
  color: string
  /** Point size in px. */
  px: number
}

/** NASA planetary fact sheet orbits. CKW: the Earth leaves the Sun ~3 months before. */
export const PLANETS: Body[] = [
  { name: 'Mercury', a: 0.387, period: 0.2408 * YEAR, color: '#a19d98', px: 2.6 },
  { name: 'Venus', a: 0.723, period: 0.6152 * YEAR, color: '#efdcb4', px: 3.6 },
  { name: 'Earth', a: 1, period: 1.0000174 * YEAR, color: '#7fa6e6', px: 3.8 },
  { name: 'Mars', a: 1.524, period: 1.8809 * YEAR, color: '#d0663a', px: 3 },
  { name: 'Jupiter', a: 5.204, period: 11.862 * YEAR, color: '#e0cfa6', px: 5.4 },
  { name: 'Saturn', a: 9.583, period: 29.457 * YEAR, color: '#e8d6a2', px: 4.8 },
  { name: 'Uranus', a: 19.19, period: 84.011 * YEAR, color: '#b5e2ea', px: 4 },
  { name: 'Neptune', a: 30.07, period: 164.79 * YEAR, color: '#6f8ff0', px: 4 },
]
/** The Moon: 384,400 km, 27.32 days. Torn ~1 week before (dossier). */
export const MOON: Body = { name: 'Moon', a: 384_400e3 / au, period: 27.32 * DAY, color: '#c8c4bc', px: 2.4 }

// Earth's interior: simplified PREM layers (Dziewonski & Anderson 1981),
// rescaled so the total is exactly one Earth mass.
const LAYERS: [rOuterKm: number, density: number][] = [
  [1221, 12_900],
  [3480, 11_000],
  [5701, 5_000],
  [6346, 3_800],
  [6371, 2_900],
]
const EARTH_SAMPLES = 256
const earthUnbindLog = new Float64Array(EARTH_SAMPLES + 1)
{
  const shell = (r0: number, r1: number, rho: number) => ((4 / 3) * Math.PI * (r1 ** 3 - r0 ** 3) * rho)
  let raw = 0
  let r0 = 0
  for (const [r1, rho] of LAYERS) {
    raw += shell(r0 * 1e3, r1 * 1e3, rho)
    r0 = r1
  }
  const norm = earthMass / raw
  const massInside = (rM: number) => {
    let m = 0
    let inner = 0
    for (const [outer, rho] of LAYERS) {
      const top = Math.min(rM, outer * 1e3)
      if (top > inner) m += shell(inner, top, rho * norm)
      inner = outer * 1e3
    }
    return m
  }
  for (let i = 0; i <= EARTH_SAMPLES; i++) {
    const r = Math.max(i / EARTH_SAMPLES, 1e-3) * earthRadius
    // Period of an orbit skimming radius r: 84.4 min at the surface, so the
    // surface lets go 24 min before the end (CKW: ~30 min).
    const period = 2 * Math.PI * Math.sqrt(r ** 3 / (G * massInside(r)))
    earthUnbindLog[i] = Math.log10(unbindAt(period))
  }
}

/** log10(seconds before the rip) when Earth's material at radius r (fraction of R⊕) is torn off. */
export function earthUnbindLog10(rFraction: number) {
  const x = Math.min(Math.max(rFraction, 0), 1) * EARTH_SAMPLES
  const i = Math.min(Math.floor(x), EARTH_SAMPLES - 1)
  return earthUnbindLog[i] + (earthUnbindLog[i + 1] - earthUnbindLog[i]) * (x - i)
}

/** Radius (fraction of R⊕) of the part of the Earth still holding together. */
export function earthIntactRadius(logDt: number) {
  if (logDt >= earthUnbindLog[EARTH_SAMPLES]) return 1
  if (logDt <= earthUnbindLog[0]) return 0
  // Unbinding time grows with radius (outer layers enclose less mean density).
  let lo = 0
  let hi = EARTH_SAMPLES
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (earthUnbindLog[mid] > logDt) hi = mid
    else lo = mid
  }
  const f = (logDt - earthUnbindLog[lo]) / (earthUnbindLog[hi] - earthUnbindLog[lo])
  return (lo + f) / EARTH_SAMPLES
}

/**
 * Approximate geotherm by depth: ~1600 K at the base of the lithosphere,
 * ~4000 K at the core-mantle boundary (Lay et al. 2008), ~6000 K at the
 * centre (inner-core boundary ~6200 K melting point, Anzellini et al. 2013).
 */
const geotherm = keyframes([
  [0, 288],
  [35, 800],
  [100, 1600],
  [660, 1900],
  [2700, 2600],
  [2891, 4000],
  [5150, 5600],
  [6371, 6000],
])
export const earthTemperature = (rFraction: number) => geotherm((1 - rFraction) * 6371)

// Atoms and nuclei. CKW give ~1e-19 s for molecules and atoms; applying the
// same period rule to each bond gives the ordering below (the dossier flags
// these microscopic timings as order-of-magnitude only).

/** Water molecule: O-H bond 0.958 Å, angle 104.5°; stretch at 3657 cm^-1, period 9.1e-15 s. */
export const OH_BOND = 0.9584e-10 / BOHR
export const HOH_ANGLE = (104.45 * Math.PI) / 180
export const BOND_UNBIND = unbindAt(1 / (c * 365_700))
/** Hydrogen bonds between neighbouring molecules: the O···O stretch of liquid water at ~200 cm^-1. */
export const HBOND_UNBIND = unbindAt(1 / (c * 20_000))
/** Bohr period 1.52e-16 s scales as n³ / Z_eff² (Clementi-Raimondi Z_eff: O 1s 7.66, O 2p 4.45). */
const BOHR_PERIOD = 1.52e-16
export const H_ELECTRON_UNBIND = unbindAt(BOHR_PERIOD)
export const O_VALENCE_UNBIND = unbindAt((BOHR_PERIOD * 8) / 4.45 ** 2)
export const O_CORE_UNBIND = unbindAt(BOHR_PERIOD / 7.66 ** 2)
/** Oxygen-16 nucleus: R = 1.2 A^(1/3) fm = 3.0 fm, nucleons at ~0.26 c (Fermi motion). */
export const NUCLEUS_RADIUS = (1.2 * 16 ** (1 / 3) * FERMI) / BOHR
export const NUCLEON_RADIUS = (0.84 * FERMI) / BOHR
export const NUCLEUS_UNBIND = unbindAt((2 * Math.PI * 3.0 * FERMI) / (0.26 * c))
/** A proton's quarks: light crossing time of 0.84 fm. Speculative: confinement physics is unknown here. */
export const PROTON_UNBIND = unbindAt((2 * Math.PI * 0.84 * FERMI) / c)

