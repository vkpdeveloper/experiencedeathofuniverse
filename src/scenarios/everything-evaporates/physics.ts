import { smoothstep } from '../../engine/mapping'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { solarMass } from '../../engine/physics/constants'
import { formatYears } from '../../engine/physics/format'

// Physics of "everything evaporates" (gravitational pair production).
// Sources (see docs/universe-deaths/10-everything-evaporates.md):
//   Wondrak, van Suijlekom & Falcke 2023, PRL 130, 221502: the mechanism.
//   Falcke, Wondrak & van Suijlekom 2025, JCAP 05 023: lifetimes and temperatures.
// The paper's lifetime is tau = M c^2 / Edot with Edot ~ M rho^(3/2). How the
// mass then falls depends on how density changes as the object shrinks.

// ---------------------------------------------------------------------------
// Bodies

/** Density rises as mass falls (rho ~ M^-2), so Edot ~ M^-2: M^3 falls linearly, ending at tau/3. */
type Runaway = { kind: 'runaway'; m0: number; tEnd: number; burstFraction: number }
/** Constant density: Edot ~ M, so mass decays exponentially with e-folding time tau. */
type Exponential = { kind: 'exponential'; m0: number; tau: number; endFraction: number }
export type Body = Runaway | Exponential

// Black hole, 1.44 Msun: Mc^2/Edot = 3.0e67 yr (Falcke+ 2025). Power scales
// like Hawking's (~M^-2), so it is gone after tau/3 = 1e67 yr ("~10^67 yr",
// Radboud press release, 12 May 2025).
export const blackHole: Runaway = { kind: 'runaway', m0: 1.44 * solarMass, tEnd: 3.0e67 / 3, burstFraction: 0 }

// Neutron star, 1.44 Msun, R = 6 GM/c^2 (12.8 km): tau = 3.4e68 yr at 25 nK
// (Falcke+ 2025). In their uniform-density model "rho scales as M^-2", the
// same runaway as a black hole, and it explodes at its minimum mass ~0.1 Msun.
export const neutronStar: Runaway = { kind: 'runaway', m0: 1.44 * solarMass, tEnd: 3.4e68 / 3, burstFraction: 0.1 / 1.44 }

// White dwarf, 1.3 Msun, R = 2550 km: tau = 3.3e78 yr at 5.5 pK (Falcke+ 2025).
// It ends "in an explosive event when it becomes unstable"; the paper gives
// no threshold, so we end it at its published lifetime (1/e of its mass left).
export const whiteDwarf: Exponential = { kind: 'exponential', m0: 1.3 * solarMass, tau: 3.3e78, endFraction: Math.exp(-1) }

// The Moon, rho ~3.4 g/cm^3: tau ~3e89 yr (Falcke+ 2025).
export const moon: Exponential = { kind: 'exponential', m0: 7.342e22, tau: 3e89, endFraction: 0.01 }

// A water-density body such as a person: tau ~1e90 yr (Falcke+ 2025).
export const human: Exponential = { kind: 'exponential', m0: 70, tau: 1e90, endFraction: 0.01 }

// Supercluster dark matter halo, 1e17 Msun across 160 Mpc: tau ~1e135 yr (Falcke+ 2025).
export const halo = { tau: 1e135 }

/** Years from now when a body ends (burst, or too little left to show). */
export function endTime(body: Body) {
  if (body.kind === 'runaway') return body.tEnd * (1 - body.burstFraction ** 3)
  return body.tau * Math.log(1 / body.endFraction)
}

/** Fraction of the starting mass left `years` from now (0 once it has ended). */
export function massFraction(body: Body, years: number) {
  if (years >= endTime(body)) return 0
  if (body.kind === 'runaway') return Math.cbrt(1 - years / body.tEnd)
  return Math.exp(-years / body.tau)
}

/**
 * Our white dwarf is newborn: 5,000 years old, still lighting the planetary
 * nebula it threw off. Central stars start near 100,000 K; later Mestel
 * cooling (L ~ t^-7/5 at fixed radius) gives T ~ t^-0.35. This reaches
 * ~10,000 K at 1 Gyr and ~4,500 K at 10 Gyr, close to real cooling tracks.
 */
export const NEBULA_AGE = 5000
export const whiteDwarfSurfaceT = (years: number) => 1.2e5 * (1 + (NEBULA_AGE + years) / 1e6) ** -0.35

/**
 * A planetary nebula expands at ~25 km/s (0.4 light-years across at 5,000
 * years) and fades within a few tens of thousands of years as it thins out
 * and its star cools. Returns its size relative to today and its brightness.
 */
export function nebulaAt(years: number) {
  const scale = (NEBULA_AGE + years) / NEBULA_AGE
  // Emission goes as density squared, so it fades steeply; softened to stay
  // visible for the first few seconds.
  return { scale, brightness: Math.exp(-years / 2e4) / scale }
}

/**
 * Starlight of a galaxy, relative to today. Star formation keeps it lit for
 * ~1e11 yr, then only long-lived red dwarfs are left and the last die by
 * ~1e14 yr (Adams & Laughlin 1997). A smooth fit to that story, with the
 * colour of the remaining light (kelvin) reddening as hot stars die first.
 */
export function starlightAt(years: number) {
  const light = Math.exp(-years / 3e13) / (1 + (years / 3e11) ** 0.6)
  const colorK = 3000 + 2800 / (1 + Math.sqrt(years / 1e11))
  return { light, colorK }
}

/**
 * Galaxies evaporate dynamically: close encounters fling dead stars out over
 * ~1e19-1e20 yr (Adams & Laughlin 1997), so the band of remnants on the sky
 * spreads into an even scatter. 0 = a galaxy, 1 = fully scattered.
 */
export const galaxyDissolved = (logYears: number) => Math.min(Math.max((logYears - 18) / 2, 0), 1)

// ---------------------------------------------------------------------------
// Timeline: progress (0..1) to years from now. Mostly log time. Some stretches
// run in linear time (or ease into an end) so a body's final shrinking plays
// out on screen instead of in the last instant of a log scale.

type Mode = 'log' | 'linear' | 'ease'
const BH_END = endTime(blackHole)
const NS_END = endTime(neutronStar)
const WD_END = endTime(whiteDwarf)
const MOON_END = endTime(moon)
const HUMAN_END = endTime(human)

const points: [progress: number, years: number, mode: Mode][] = [
  [0, 0, 'log'],
  [0.045, 9000, 'linear'], // the nebula visibly expands
  [0.07, 1e10, 'log'],
  [0.118, 3e13, 'log'],
  [0.132, 10 ** 14.6, 'log'], // last red dwarfs die ~1e13-1e14 yr (Adams & Laughlin 1997)
  [0.15, 1e16, 'log'],
  [0.17, 1e18, 'log'],
  [0.205, 1e20, 'log'], // the galaxy dissolves
  [0.225, 1e62, 'log'],
  [0.245, 10 ** 66.3, 'log'],
  [0.3, BH_END, 'ease'],
  [0.32, 10 ** 67.45, 'log'],
  [0.345, 10 ** 67.7, 'log'],
  [0.395, NS_END, 'ease'],
  [0.42, 1e70, 'log'],
  [0.46, 10 ** 77.8, 'log'],
  [0.515, WD_END, 'linear'],
  [0.535, 1e80, 'log'],
  [0.565, 1e88, 'log'],
  [0.7, MOON_END, 'linear'],
  [0.76, HUMAN_END, 'linear'],
  [0.78, 1e92, 'log'],
  [0.8, 10 ** 130.2, 'log'], // the halo's dense middle starts to go
  [0.975, 1e137, 'log'],
  [1, 1e140, 'log'],
]

/** Years from now at timeline progress p. */
export function yearsAt(p: number) {
  if (p <= 0) return 0
  for (let i = 1; i < points.length; i++) {
    const [p1, y1, mode] = points[i]
    if (p > p1) continue
    const [p0, y0] = points[i - 1]
    const f = (p - p0) / (p1 - p0)
    if (mode === 'linear') return y0 + (y1 - y0) * f
    if (mode === 'ease') return y1 - (y1 - y0) * (1 - f) ** 2
    const l0 = Math.log10(1 + y0)
    return 10 ** (l0 + (Math.log10(1 + y1) - l0) * f) - 1
  }
  return points[points.length - 1][1]
}

/** log10(1 + years). */
export const logYearsAt = (p: number) => Math.log10(1 + yearsAt(p))

// Inverse lookup table: log10(1 + years) sampled over progress.
const TABLE = 8192
const logTable = new Float64Array(TABLE + 1)
for (let i = 0; i <= TABLE; i++) logTable[i] = logYearsAt(i / TABLE)

/** Timeline progress at which `log10(1 + years)` is reached (1 if never). */
export function progressAtLog(logYears: number) {
  if (logYears <= 0) return 0
  if (logYears > logTable[TABLE]) return 1.01
  let lo = 0
  let hi = TABLE
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (logTable[mid] < logYears) lo = mid
    else hi = mid
  }
  const span = logTable[hi] - logTable[lo]
  return (lo + (span > 0 ? (logYears - logTable[lo]) / span : 1)) / TABLE
}

/** Exact progress for a time, by bisection (for the few key events). */
function progressAt(years: number) {
  let lo = 0
  let hi = 1
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2
    if (yearsAt(mid) < years) lo = mid
    else hi = mid
  }
  return hi
}

/** Where each chapter starts. */
export const CH = {
  today: 0,
  starsOut: 0.05,
  glow: 0.15,
  blackHole: 0.215,
  neutronStar: 0.32,
  whiteDwarf: 0.42,
  moon: 0.535,
  you: 0.62,
  halo: 0.775,
  nothing: 0.968,
}

/** The curvature glow is introduced in the third chapter and shown from then on. */
export const emberGain = (p: number) => smoothstep(CH.glow - 0.001, CH.glow + 0.018, p)

/** Progress at which each featured body ends. */
export const ends = {
  blackHole: progressAt(BH_END),
  neutronStar: progressAt(NS_END),
  whiteDwarf: progressAt(WD_END),
  moon: progressAt(MOON_END),
  human: progressAt(HUMAN_END),
}

// ---------------------------------------------------------------------------
// Colour. The real glow is radio waves far too faint to see (25 nK peaks at
// ~120 km wavelength), so it is shown as a dim ember whose colour heats up as
// the true temperature climbs above where it started.
export const EMBER_K = 1500

/**
 * Where each body starts on the ember scale, hotter for denser things as in
 * the paper: a black hole glows at 72 nK, a neutron star at 25 nK, a white
 * dwarf at 5.5 pK (Falcke+ 2025), rock and water far colder still.
 */
export const EMBER_START = { blackHole: 1.4, neutronStar: 1.2, whiteDwarf: 0.78, cold: 0.66 }

const EMBER_MIN = 0.6
const EMBER_LUT = Array.from({ length: 73 }, (_, i) => blackbodyRgb(EMBER_K * EMBER_MIN * 2 ** (i / 8)))

/** Ember colour at `heating` times EMBER_K, written into `out`. */
export function emberColor(heating: number, out: { setRGB: (r: number, g: number, b: number) => unknown }, gain = 1) {
  const x = Math.min(Math.max(Math.log2(Math.max(heating, EMBER_MIN) / EMBER_MIN) * 8, 0), 72)
  const i = Math.min(Math.floor(x), 71)
  const t = x - i
  const a = EMBER_LUT[i]
  const b = EMBER_LUT[i + 1]
  out.setRGB((a[0] + (b[0] - a[0]) * t) * gain, (a[1] + (b[1] - a[1]) * t) * gain, (a[2] + (b[2] - a[2]) * t) * gain)
}

// Thermal colour of the cooling white dwarf, tabulated in log10(years).
const WD_LUT = Array.from({ length: 129 }, (_, i) => blackbodyRgb(whiteDwarfSurfaceT(10 ** ((i / 128) * 16) - 1)))

export function whiteDwarfThermal(years: number, out: { setRGB: (r: number, g: number, b: number) => unknown }) {
  const T = whiteDwarfSurfaceT(years)
  // Exposure falls with temperature, compressed so the cooling reads on screen.
  const brightness = 1.1 * Math.min(1, (T / 12000) ** 1.6) * Math.max(0, 1 - 300 / T)
  const x = Math.min(Math.max((Math.log10(1 + years) / 16) * 128, 0), 128)
  const i = Math.min(Math.floor(x), 127)
  const t = x - i
  const a = WD_LUT[i]
  const b = WD_LUT[i + 1]
  out.setRGB(
    (a[0] + (b[0] - a[0]) * t) * brightness,
    (a[1] + (b[1] - a[1]) * t) * brightness,
    (a[2] + (b[2] - a[2]) * t) * brightness,
  )
}

/** Where we are in time, for the clock. */
export const formatTime = (years: number) => (years < 0.5 ? 'Today' : `${formatYears(years)} from now`)
