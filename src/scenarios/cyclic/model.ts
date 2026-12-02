import { MathUtils } from 'three'
import { clamp, keyframes, lerp, smoothstep } from '../../engine/mapping'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { hubbleSI, planck2018, secondsPerYear } from '../../engine/physics/constants'
import { hubbleRatio, integrateExpansion, lambdaCdm } from '../../engine/physics/cosmology'
import { formatSeconds, formatTemperature, formatYears, powerOfTen } from '../../engine/physics/format'
import type { Readout } from '../../engine/types'

// One consistent model: the original cyclic universe of Steinhardt & Turok
// (2002), Science 296, 1436 and PRD 65, 126003 (arXiv:hep-th/0111098).
// Our 3D space is one of two parallel branes a tiny distance apart along a
// fifth dimension. Dark energy is the potential energy of the field that sets
// their separation. Stage timings follow PRD 65, 126003, Fig. 1:
//   1. dark energy dominates for at least a trillion years
//   2. about a billion years of deceleration, then H = 0 and contraction
//   4. density ripples form about 1 ms before the collision
//   5. kinetic domination about 1e-30 s before; 6. the branes collide
//   8. radiation era from about 1e-25 s after, peak temperature ~1e10 GeV
// The new hot big bang then repeats our own history (Planck 2018 LambdaCDM).

const YEAR = secondsPerYear
const GYR = 1e9 * YEAR
const H0 = hubbleSI(planck2018.H0) // 1/s

/** Stage 1: dark energy acceleration lasts at least a trillion years. */
const ACCEL_END_YEARS = 1000e9
/** Stage 2-3: about one billion years from the end of acceleration to the collision. */
const BANG_YEARS = 1001e9
/** H = 0 midway through that last billion years (our illustrative split). */
const TURN_TAU = 0.5 * GYR
/** Steepness of the negative well: c >= 10 for a realistic cosmology (S&T 2002). */
const C = 10
/** Ekpyrotic scaling a ∝ (-t)^p with p = 2/c^2, so w = c^2/3 - 1 ≈ 32 (Lehners 2008, eqs. 20-21). */
const P_EKP = 2 / C ** 2
/** Peak temperature ~1e10 GeV ≈ 1.2e23 K (S&T PRD 65, 126003, |V_min| ~ Planck scale). */
const T_PEAK = 1.16e23
/** Stage 8: radiation era begins ~1e-25 s after the collision. */
const REHEAT_S = 1e-25

// --- Our cycle: Planck 2018 expansion through the trillion-year dark energy era.
const history = integrateExpansion(lambdaCdm(), { untilGyr: ACCEL_END_YEARS / 1e9, steps: 8000 })
const A_ACCEL_END = history.aAt(ACCEL_END_YEARS / 1e9) // ≈ e^57 ≈ 10^24.8

// --- The next cycle: a hot big bang like ours. Tabulate t(a) for flat LambdaCDM
// (dt = dln a / H) so any time since the bang maps back to a scale factor.
const components = lambdaCdm()
const TABLE = 1600
const lnA = new Float64Array(TABLE)
const logT = new Float64Array(TABLE)
{
  const lnStart = Math.log(1e-32)
  const step = -lnStart / (TABLE - 1)
  const invH = (a: number) => 1 / (H0 * hubbleRatio(components, a))
  // Deep in the radiation era a = sqrt(2 H0 sqrt(omegaR) t).
  let t = Math.exp(2 * lnStart) / (2 * H0 * Math.sqrt(planck2018.omegaR))
  for (let i = 0; i < TABLE; i++) {
    const ln = lnStart + i * step
    if (i > 0) t += 0.5 * step * (invH(Math.exp(ln - step)) + invH(Math.exp(ln)))
    lnA[i] = ln
    logT[i] = Math.log10(t)
  }
}
/** Age of the new universe when it looks like ours today (≈13.8 Gyr). */
const AGE_S = 10 ** logT[TABLE - 1]
const CYCLE_YEARS = BANG_YEARS + AGE_S / YEAR

/** Scale factor of the new universe (1 when it looks like today) at a time since its bang. */
export function newScaleFactor(seconds: number) {
  const x = Math.log10(seconds)
  if (x <= logT[0]) return Math.exp(lnA[0]) * 10 ** ((x - logT[0]) / 2)
  if (x >= logT[TABLE - 1]) return 1
  let lo = 0
  let hi = TABLE - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (logT[mid] <= x) lo = mid
    else hi = mid
  }
  return Math.exp(MathUtils.mapLinear(x, logT[lo], logT[hi], lnA[lo], lnA[hi]))
}

// --- Timeline. `vp` is the position within one cycle, from today (0) to the
// same moment of the next cycle (CYCLE_END). After that the final chapter
// replays whole cycles, faster, so the repetition is felt.

export const VP = {
  emptying: 0.07,
  branes: 0.22,
  accelEnd: 0.31,
  turn: 0.4,
  ripples: 0.48,
  kinetic: 0.55,
  bang: 0.57,
  reheat: 0.585,
  recombination: 0.7,
  firstStars: 0.74,
  cycleEnd: 0.88,
} as const
const LOOPS = 2

const log10 = Math.log10
/** log10 of seconds until the collision, from the end of acceleration on. */
const tauLog = keyframes([
  [VP.accelEnd, log10(GYR)],
  [VP.turn, log10(TURN_TAU)],
  [VP.ripples, -3],
  [VP.kinetic, -30],
  [VP.bang, -40],
])
/** log10 of seconds since the collision. */
const sinceLog = keyframes([
  [VP.bang, -40],
  [VP.reheat, -25],
  [0.66, 11],
  [VP.recombination, log10(380e3 * YEAR)],
  [VP.firstStars, log10(1e8 * YEAR)],
  [VP.cycleEnd, log10(AGE_S)],
])

export type Moment = {
  vp: number
  /** Whole cycles completed before this pass through `vp` (0 for our own). */
  base: number
  /** Collisions since today: 0 is our universe. */
  cycle: number
  before: boolean
  /** Before the collision: seconds until it. After: seconds since. */
  seconds: number
  /** Years since today. */
  yearsFromNow: number
  /** In the final, repeating chapter. */
  loop: boolean
}

export function momentAt(p: number): Moment {
  let vp = p
  let base = 0
  const loop = p > VP.cycleEnd
  if (loop) {
    const u = ((p - VP.cycleEnd) / (1 - VP.cycleEnd)) * LOOPS
    const k = Math.min(Math.floor(u), LOOPS - 1)
    vp = (u - k) * VP.cycleEnd
    base = 1 + k
  }
  const offset = base * CYCLE_YEARS
  if (vp < VP.bang) {
    let years: number
    let tau: number
    if (vp < VP.accelEnd) {
      years = vp < VP.emptying ? (vp / VP.emptying) * 1e9 : 10 ** MathUtils.mapLinear(vp, VP.emptying, VP.accelEnd, 9, 12)
      tau = (BANG_YEARS - years) * YEAR
    } else {
      tau = 10 ** tauLog(vp)
      years = BANG_YEARS - tau / YEAR
    }
    return { vp, base, cycle: base, before: true, seconds: tau, yearsFromNow: offset + years, loop }
  }
  const since = 10 ** sinceLog(vp)
  return { vp, base, cycle: base + 1, before: false, seconds: since, yearsFromNow: offset + BANG_YEARS + since / YEAR, loop }
}

/** Scale factor of our cycle (1 today) while before the collision. */
function scaleBefore(m: Moment) {
  const years = m.yearsFromNow - m.base * CYCLE_YEARS
  if (years <= ACCEL_END_YEARS) return history.aAt(years / 1e9)
  if (m.seconds > TURN_TAU) return A_ACCEL_END
  // Slow contraction: a ∝ tau^p shrinks only ~8x all the way to 1e-30 s.
  return A_ACCEL_END * (m.seconds / TURN_TAU) ** P_EKP
}

/** Temperature of the background radiation in kelvin. */
export function temperature(m: Moment) {
  if (m.before) return planck2018.tCmb / scaleBefore(m)
  if (m.seconds < REHEAT_S) return T_PEAK
  return Math.min(T_PEAK, planck2018.tCmb / newScaleFactor(m.seconds))
}

/** Hubble rate in 1/s (negative while contracting). */
function hubble(m: Moment) {
  if (!m.before) {
    // Kinetic phase between collision and reheating: a ∝ t^(1/3).
    if (m.seconds < REHEAT_S) return 1 / (3 * m.seconds)
    return H0 * hubbleRatio(components, newScaleFactor(m.seconds))
  }
  const years = m.yearsFromNow - m.base * CYCLE_YEARS
  if (years <= ACCEL_END_YEARS) return H0 * history.hAt(years / 1e9)
  const hEnd = H0 * history.hAt(ACCEL_END_YEARS / 1e9)
  // Deceleration to H = 0 (illustrative shape between published stages 2 and 3).
  if (m.seconds > TURN_TAU) return hEnd * ((m.seconds - TURN_TAU) / (GYR - TURN_TAU)) ** 1.5
  // Ekpyrotic contraction: H = -p / tau, eased in from H = 0 at the turnaround.
  return -(P_EKP / m.seconds) * (1 - (m.seconds / TURN_TAU) ** 2)
}

/**
 * Potential energy of the brane field relative to today's dark energy.
 * Deep in the well the scaling solution gives V = -2 / (c^2 t^2) in units
 * 8 pi G = 1 (Lehners 2008, eq. 20), and today's dark energy is 3 H0^2 omegaLambda.
 */
const wellDepth = (seconds: number) => -2 / (3 * C ** 2 * planck2018.omegaLambda * (H0 * seconds) ** 2)

function darkEnergy(m: Moment) {
  if (!m.before) return m.seconds < REHEAT_S ? wellDepth(m.seconds) : 1
  const years = m.yearsFromNow - m.base * CYCLE_YEARS
  if (years <= ACCEL_END_YEARS) return lerp(1, 0.3, smoothstep(ACCEL_END_YEARS - 2e9, ACCEL_END_YEARS, years))
  if (m.seconds > TURN_TAU) return lerp(0.3, wellDepth(TURN_TAU), smoothstep(GYR, TURN_TAU, m.seconds))
  return wellDepth(m.seconds)
}

/**
 * Rounds to two significant figures first, so the engine's powerOfTen never
 * shows a mantissa of 10 (9.99e-36 would print as "10 × 10⁻³⁶").
 */
const tidy = (x: number) => Number(x.toPrecision(2))
const formatDuration = (seconds: number) =>
  seconds >= YEAR ? formatYears(Number((seconds / YEAR).toPrecision(3))) : formatSeconds(tidy(seconds))

function formatDarkEnergy(x: number) {
  if (x >= 0.995) return 'Same as today'
  if (x >= 0) return `${Math.round(x * 100)}% of today`
  const v = -x
  return v < 1000 ? `−${tidy(v)} × today` : `−${powerOfTen(tidy(v))} × today`
}

function formatRate(h: number) {
  if (Math.abs(h) < 1e-4 * H0) return 'Standing still'
  return `${h > 0 ? 'Grows' : 'Shrinks'} 1% every ${formatDuration(0.01 / Math.abs(h))}`
}

export function readouts(p: number): Readout[] {
  const m = momentAt(p)
  let time: Readout
  if (!m.before) time = { label: 'Since the bang', value: formatDuration(m.seconds) }
  else if (m.vp < VP.accelEnd) time = { label: 'From now', value: m.yearsFromNow < 1e6 ? 'Today' : formatYears(m.yearsFromNow) }
  else time = { label: 'Until collision', value: formatDuration(m.seconds) }
  return [
    time,
    { label: 'Bangs since today', value: String(m.cycle) },
    { label: 'Space', value: formatRate(hubble(m)) },
    { label: 'Temperature', value: formatTemperature(tidy(temperature(m))) },
    { label: 'Dark energy', value: formatDarkEnergy(darkEnergy(m)) },
  ]
}

// --- What the scene shows. Everything is a pure function of progress.

/** Visual zoom of the brane grid in octaves of 4 (log-compressed expansion). */
const zoomAt = keyframes([
  [0, 0],
  [VP.emptying, 0.2],
  [VP.branes, 0.5],
  [0.27, 2],
  [VP.accelEnd, 6.5],
  [0.36, 7.1],
  [VP.turn, 7.2],
  [VP.bang, 6.9],
  [0.66, 9.5],
  [VP.recombination, 10.3],
  [VP.cycleEnd, 11],
])
const ZOOM_PER_CYCLE = zoomAt(VP.cycleEnd) - zoomAt(0)
/** The repeating final chapter flows slower so it stays calm. */
const LOOP_ZOOM_RATE = 0.3

/** Display brightness of the hot sheet, log-compressed against log10 T. */
const glowAt = keyframes([
  [2.75, 0],
  [3.2, 0.14],
  [3.5, 0.32],
  [4, 0.45],
  [10, 0.7],
  [log10(T_PEAK), 1],
])

export const GAP = 120
const WRINKLE = 12
const RIPPLE = 1.8
const LOG_TAU_TODAY = log10(BANG_YEARS * YEAR)
const LOG_SINCE_TODAY = log10(AGE_S)

export type Look = {
  p: number
  m: Moment
  /** Opacity of the brane view, today's 3D universe and the next one. */
  sheets: number
  oldUniverse: number
  newUniverse: number
  /** Gap between the branes along the hidden dimension (scene units). */
  gap: number
  /** Large wrinkles (curvature, lumps) and fine quantum ripples, in scene units. */
  wrinkle: number
  ripple: number
  zoom: number
  dotScale: number
  /** How far the wrinkle and ripple patterns have been stretched by expansion. */
  wrinkleScale: number
  rippleScale: number
  dotBright: number
  homeBright: number
  dotTemperature: number
  /** Hot glow after (or during) the collision. */
  hot: boolean
  glow: number
  glowColor: [number, number, number]
  mottle: number
  /** log10 years since our bang, and since the next one. */
  oldAgeLog: number
  newAgeLog: number
  oldScale: number
  newScale: number
}

export function lookAt(p: number): Look {
  const m = momentAt(p)
  const { vp } = m
  const before = m.before

  // The gap shrinks steadily in log time to the collision, and springs open after.
  const gap = before
    ? GAP * clamp((log10(m.seconds) + 32) / (LOG_TAU_TODAY + 32))
    : GAP * clamp((log10(m.seconds) + 32) / (LOG_SINCE_TODAY + 32))

  // Lumps and curvature come with structure. The squeeze crushes them: the
  // ekpyrotic energy grows as a^-(c^2) against a^-6 for anisotropy (Lehners
  // 2008). The true suppression, (tau/tau_turn)^1.88, is shown slowed down.
  let wrinkle: number
  if (!before) wrinkle = WRINKLE * smoothstep(VP.firstStars, VP.cycleEnd, vp)
  else if (m.seconds >= TURN_TAU) wrinkle = WRINKLE
  else wrinkle = WRINKLE * 10 ** (0.06 * (log10(m.seconds) - log10(TURN_TAU)))

  const ripple = before
    ? RIPPLE * smoothstep(VP.ripples, VP.kinetic, vp)
    : RIPPLE * (1 - smoothstep(VP.bang, 0.6, vp))

  const zRaw = zoomAt(vp)
  const zRef = before ? zoomAt(0) : zoomAt(VP.cycleEnd)
  const rate = m.loop ? LOOP_ZOOM_RATE : 1
  const zoom = m.loop ? zoomAt(VP.cycleEnd) + rate * ((m.base - 1) * ZOOM_PER_CYCLE + zRaw - zoomAt(0)) : zRaw
  const dotScale = 4 ** (rate * (zRaw - zRef))

  let dotBright: number
  let homeBright: number
  let dotTemperature: number
  if (before) {
    // Galaxies redden and dim as their big stars die, then the collision vaporizes them.
    const fade = keyframes([
      [0, 1],
      [VP.accelEnd, 0.3],
      [VP.kinetic, 0.25],
      [VP.bang - 0.004, 0],
    ])(vp)
    dotBright = fade
    homeBright = fade
    dotTemperature = lerp(5200, 3300, smoothstep(0, VP.accelEnd, vp))
  } else {
    const form = smoothstep(VP.firstStars, VP.cycleEnd - 0.02, vp)
    dotBright = form
    homeBright = form
    dotTemperature = lerp(9000, 5200, smoothstep(VP.firstStars, VP.cycleEnd, vp))
  }

  const T = temperature(m)
  const glow = before ? 1 : glowAt(log10(T))
  const glowColor = blackbodyRgb(T)
  const mottle = before ? 0.35 : lerp(0.35, 0.6, smoothstep(0.64, VP.recombination, vp))

  let sheets: number
  if (m.loop) sheets = smoothstep(VP.cycleEnd, VP.cycleEnd + 0.012, p)
  else sheets = smoothstep(0.205, 0.235, p) * (1 - smoothstep(0.706, 0.726, p))

  const oldYears = m.loop ? 0 : m.yearsFromNow
  const sinceYears = before ? 1 : m.seconds / YEAR

  return {
    p,
    m,
    sheets,
    oldUniverse: m.loop ? 0 : 1 - smoothstep(0.215, 0.24, p),
    newUniverse: smoothstep(0.726, 0.745, p) * (1 - smoothstep(0.884, 0.9, p)),
    gap,
    wrinkle,
    ripple,
    zoom,
    dotScale,
    wrinkleScale: dotScale ** 0.05,
    rippleScale: 4 ** (0.25 * rate * (zRaw - zoomAt(VP.bang))),
    dotBright,
    homeBright,
    dotTemperature,
    hot: !before,
    glow,
    glowColor,
    mottle,
    oldAgeLog: log10(AGE_S / YEAR + oldYears),
    newAgeLog: log10(Math.max(sinceYears, 1)),
    oldScale: before && !m.loop ? scaleBefore(m) : 1,
    newScale: before ? 1e-30 : newScaleFactor(m.seconds),
  }
}

export const AGE_YEARS = AGE_S / YEAR
