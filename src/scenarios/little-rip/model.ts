import { inverseKeyframes, keyframes } from '../../engine/mapping'
import { G, c, hbar, hubbleSI, kB, megaparsec, planckTime, secondsPerYear } from '../../engine/physics/constants'
import { integrateExpansion, matter, type Component } from '../../engine/physics/cosmology'

// The Little Rip, Model 1 of Frampton, Ludwick & Scherrer (2011), arXiv:1106.4996:
// dark energy with p = -rho - A sqrt(rho), the "double exponential" little rip.
// Late on, H = H_* e^(lambda t) with lambda = sqrt(3) A / 2 (FLNOS 2012, arXiv:1108.0067),
// so H grows without limit but never reaches infinity at a finite time.
//
// Units: time in Gyr, rates in 1/Gyr, unless a name says otherwise.

const GYR_S = 1e9 * secondsPerYear

// FLS 2011 best fit to Union2 supernovae: Omega_m0 = 0.274, H0 = 70.1 km/s/Mpc, A = 3.46e-3 /Gyr.
export const H0 = hubbleSI(70.1) * GYR_S // ~0.0717 /Gyr
const OMEGA_M = 0.274
const OMEGA_DE = 1 - OMEGA_M
const A_FIT = 3.46e-3
export const LAMBDA = (Math.sqrt(3) * A_FIT) / 2 // ~3.0e-3 /Gyr: H grows by e every ~333 Gyr

// Model 1 density in units 8piG = c = 1: rho/rho0 = [1.5 beta ln a + 1]^2, beta = A / sqrt(rho_DE0).
const BETA = A_FIT / (Math.sqrt(3) * H0 * Math.sqrt(OMEGA_DE))
const deDensity = (a: number) => (1.5 * BETA * Math.log(a) + 1) ** 2
const deW = (a: number) => -1 - 1 / (1.5 * Math.log(a) + 1 / BETA)
const littleRipDarkEnergy: Component = { omega: OMEGA_DE, w: deW, density: deDensity }

/** Present-day equation of state, w0 = -1 - beta (just below -1, drifting back toward -1). */
export const W0 = deW(1)

// Matter still matters for the first ~100 Gyr, so integrate the full Friedmann
// equations to T1, then continue with the exact late-time solution H = H1 e^(lambda (t - T1)).
const T1 = 250
const history = integrateExpansion([matter(OMEGA_M), littleRipDarkEnergy], { untilGyr: T1, steps: 5000, h0: 70.1 })
const H1 = H0 * history.hAt(T1)
const LN_A1 = Math.log(history.aAt(T1))

/** Hubble rate in 1/Gyr. */
export function hubble(t: number) {
  return t <= T1 ? H0 * history.hAt(t) : H1 * Math.exp(LAMBDA * (t - T1))
}

/** Natural log of the scale factor (it outgrows any double: 10^(10^50) and beyond). */
export function lnScale(t: number) {
  return t <= T1 ? Math.log(history.aAt(t)) : LN_A1 + (H1 / LAMBDA) * Math.expm1(LAMBDA * (t - T1))
}

/**
 * Relative acceleration a''/a = H' + H^2 in 1/Gyr^2. A mass m at distance l from
 * its partner feels an outward inertial force m l a''/a (FLNOS 2012, eq. for F_iner).
 */
export function pull(t: number) {
  if (t > T1) {
    const h = hubble(t)
    return LAMBDA * h + h * h
  }
  const a = history.aAt(t)
  const m = OMEGA_M * a ** -3
  const de = OMEGA_DE * deDensity(a) * (1 + 3 * deW(a))
  return -0.5 * H0 * H0 * (m + de)
}

/**
 * An orbit with angular frequency omega, keeping its angular momentum while the
 * pull grows, swells to 4/3 of its size and then escapes when a''/a reaches
 * (27/256) omega^2. This is the Nesseris & Perivolaropoulos (2004) criterion.
 */
export const KAPPA2 = 27 / 256

/** Time from now (Gyr) at which a system with angular frequency omega (1/Gyr) comes apart. */
export function releaseTime(omega: number) {
  const target = KAPPA2 * omega * omega
  if (target >= pull(T1)) {
    // Solve H^2 + lambda H = target in a cancellation-free form.
    const h = (2 * target) / (LAMBDA + Math.sqrt(LAMBDA * LAMBDA + 4 * target))
    return T1 + Math.log(h / H1) / LAMBDA
  }
  if (target <= pull(0)) return 0
  let lo = 0
  let hi = T1
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2
    if (pull(mid) < target) lo = mid
    else hi = mid
  }
  return hi
}

/** Pull over the force needed to break a system: 1 means it comes apart now. */
export const pullRatio = (t: number, omega: number) => pull(t) / (KAPPA2 * omega * omega)

/** Orbit size relative to the start, before release: solves R = (x - 1) / x^4 on [1, 4/3]. */
export function swell(ratio: number) {
  const r = Math.min(Math.max(ratio, 0), 1) * KAPPA2
  let x = 1
  for (let i = 0; i < 40; i++) x = 1 + r * x ** 4
  return Math.min(x, 4 / 3)
}

/** Converts an angular frequency in rad/s to 1/Gyr. */
export const perGyr = (radPerSecond: number) => radPerSecond * GYR_S

/** Circular orbit frequency at the surface of a body with mean density rho (kg/m^3). */
export const surfaceOmega = (rho: number) => perGyr(Math.sqrt((4 / 3) * Math.PI * G * rho))

// ---------------------------------------------------------------------------
// What holds each level of structure together (angular frequencies, 1/Gyr).

const KM = 1000
const KPC = megaparsec / 1000
const DAY = 86400

/** Rich cluster, isothermal with circular speed 1000 km/s: P ~ 3 Gyr at 0.5 Mpc (dossier table). */
export const clusterOmega = (rMpc: number) => perGyr((1000 * KM) / (rMpc * megaparsec))

/** Disk galaxy rotation curve, flat 220 km/s outside a 0.8 kpc core (P = 230 Myr at 8.2 kpc). */
export const galaxyOmega = (rKpc: number) => perGyr((220 * KM) / Math.sqrt(rKpc * rKpc + 0.64) / KPC)

// A red dwarf with seven tightly packed rocky planets, like TRAPPIST-1
// (Agol et al. 2021): 0.0898 solar masses, 0.1192 solar radii, 2566 K.
export const dwarf = { massSun: 0.0898, radiusSun: 0.1192, temperature: 2566 }
export const planets = [
  { periodDays: 1.511, aAu: 0.01154, radiusEarth: 1.116 },
  { periodDays: 2.422, aAu: 0.0158, radiusEarth: 1.097 },
  { periodDays: 4.05, aAu: 0.02227, radiusEarth: 0.788 },
  { periodDays: 6.1, aAu: 0.02925, radiusEarth: 0.92 },
  { periodDays: 9.207, aAu: 0.03849, radiusEarth: 1.045 },
  { periodDays: 12.35, aAu: 0.04683, radiusEarth: 1.129 },
  { periodDays: 18.77, aAu: 0.06189, radiusEarth: 0.755 },
]
export const planetOmega = (periodDays: number) => perGyr((2 * Math.PI) / (periodDays * DAY))

// Star self-gravity. Mean density from mass and radius; the enclosed mean
// density rises toward the centre to ~6x the mean (n = 1.5 polytrope), so the
// core holds out longest. m(x) = 6 - 5 x^1.5 is a smooth fit to that profile.
const dwarfDensity = (0.0898 * 1.98847e30) / ((4 / 3) * Math.PI * (0.1192 * 6.957e8) ** 3)
export const dwarfSurfaceOmega = surfaceOmega(dwarfDensity)
export const enclosedDensity = (x: number) => 6 - 5 * x ** 1.5
export const dwarfOmegaAt = (x: number) => dwarfSurfaceOmega * Math.sqrt(enclosedDensity(x))
/** Inverse of enclosedDensity: radius fraction still holding together when the pull ratio at the surface is r. */
export const dwarfCoreRadius = (surfaceRatio: number) => (Math.min(Math.max((6 - surfaceRatio) / 5, 0), 1)) ** (2 / 3)

// Earth's own gravity: a surface orbit takes 84.5 minutes (dossier table).
export const earthOmega = perGyr((2 * Math.PI) / (84.5 * 60))

// Molecules and atoms. H2 bond: vibration at 4161 cm^-1 (heuristic: break when the
// pull matches the bond's restoring force). Hydrogen: classical Bohr orbit,
// P = 1.52e-16 s (dossier). Helium: orbit frequency scales with binding energy,
// 24.59 eV and 54.42 eV against hydrogen's 13.61 eV.
export const h2Omega = perGyr(2 * Math.PI * c * 416100)
export const hydrogenOmega = perGyr((2 * Math.PI) / 1.52e-16)
export const heliumOmega1 = hydrogenOmega * (24.587 / 13.606)
export const heliumOmega2 = hydrogenOmega * (54.418 / 13.606)

// Nuclei (heuristic, as in the dossier): helium-4 nucleons move at ~0.12 c
// (7.07 MeV binding per nucleon) inside a 1.68 fm radius; a proton's quarks
// at ~c inside 0.841 fm.
export const alphaOmega = perGyr((Math.sqrt((2 * 7.07) / 938.3) * c) / 1.68e-15)
export const protonOmega = perGyr(c / 0.841e-15)

/** Hubble rate at which known physics ends (one per Planck time). */
export const planckOmega = perGyr(1 / planckTime)

// ---------------------------------------------------------------------------
// The ladder of bound things, in the order they fall.

export const ladder = [
  { name: 'Galaxy clusters', hold: 'cluster gravity', omega: clusterOmega(0.15) },
  { name: 'Galaxies', hold: 'galaxy gravity', omega: galaxyOmega(0) },
  { name: 'Planetary systems', hold: 'planet orbits', omega: planetOmega(planets[0].periodDays) },
  { name: 'Planets and stars', hold: "a star's gravity", omega: dwarfOmegaAt(0) },
  { name: 'Molecules', hold: 'chemical bonds', omega: h2Omega },
  { name: 'Atoms', hold: 'atoms', omega: heliumOmega2 },
  { name: 'Nuclei', hold: 'nuclear force', omega: alphaOmega },
  { name: 'Protons', hold: 'quark bonds', omega: protonOmega },
].map((step) => ({ ...step, gone: releaseTime(step.omega) }))

// ---------------------------------------------------------------------------
// Film time. Each chapter spends its screen time where its structures fall;
// the quiet stretches between them fast-forward.

export const T_PLANETS = releaseTime(planetOmega(planets[6].periodDays))
export const T_END = releaseTime(planckOmega / Math.sqrt(KAPPA2)) - 400

const TIME: [number, number][] = [
  [0, 0],
  [0.07, 6],
  [0.11, 70],
  [0.15, 280],
  [0.27, 1200],
  [0.395, 2500],
  [0.41, 8850],
  [0.52, 10_050],
  [0.545, 11_300],
  [0.615, 11_780],
  [0.63, 11_900],
  [0.645, 24_300],
  [0.78, 26_900],
  [0.79, 30_000],
  [0.9, 31_700],
  [1, T_END],
]

/** Time from now in Gyr at a timeline progress. */
export const timeAt = keyframes(TIME)
/** Timeline progress at a time from now in Gyr. */
export const progressAt = inverseKeyframes(TIME)

/**
 * Visual stretch exponent. Once a system lets go its pieces really separate
 * almost instantly (they ride the expansion, which multiplies distances by
 * e^(H/lambda)); on screen each escape is slowed to a few seconds so you can
 * watch it. Positions after release scale by exp(K(p) - K(p_release)).
 */
const STRETCH_RATES: [number, number][] = [
  // [until progress, e-folds per unit progress]
  [0.4, 70],
  [0.52, 45],
  [0.645, 45],
  [0.79, 24],
  [0.93, 30],
  // The cascade of snapping quark strings keeps speeding up to the last frame.
  [0.965, 42],
  [1, 60],
]
const STRETCH: [number, number][] = [[0, 0]]
for (const [until, rate] of STRETCH_RATES) {
  const [p, k] = STRETCH[STRETCH.length - 1]
  STRETCH.push([until, k + (until - p) * rate])
}
export const stretchK = keyframes(STRETCH)
export const progressAtK = inverseKeyframes(STRETCH)

/** After release: distance factor 4/3 e^(K - K_release); before: the adiabatic swell. */
export function escapeFactor(progress: number, t: number, omega: number, releaseProgress: number) {
  if (progress >= releaseProgress) {
    return (4 / 3) * Math.exp(Math.min(stretchK(progress) - stretchK(releaseProgress), 40))
  }
  return swell(pullRatio(t, omega))
}

// ---------------------------------------------------------------------------
// Readout helpers in SI.

export const hubbleSIAt = (t: number) => hubble(t) / GYR_S
/** Distance to the edge of what can still reach you, c/H, in metres. */
export const hubbleRadius = (t: number) => c / hubbleSIAt(t)
/**
 * Temperature of empty space as the horizon closes in: the Gibbons-Hawking
 * temperature hbar H / (2 pi kB) of a near de Sitter universe (Gibbons & Hawking
 * 1977). Valid here because H changes slowly (H'/H^2 = lambda/H << 1).
 */
export const horizonTemperature = (t: number) => (hbar * hubbleSIAt(t)) / (2 * Math.PI * kB)

/** The film dives from the atoms to the nucleus between these two moments. */
export const NUCLEUS_DIVE = [0.762, 0.776] as const
/** Beyond this the horizon is so far outside the frame that the sky is just a direction. */
export const HORIZON_FAR = 1e4
/**
 * The horizon's radius around the particle at the origin, in the nucleus
 * stage's femtometres: 140 fm as the nucleus comes into view, 2.6 fm when
 * the protons let go. Before that stage it is far outside any frame.
 */
export function horizonRadius(progress: number) {
  return progress < NUCLEUS_DIVE[1] ? HORIZON_FAR : Math.min(HORIZON_FAR, hubbleRadius(timeAt(progress)) / 1e-15)
}
