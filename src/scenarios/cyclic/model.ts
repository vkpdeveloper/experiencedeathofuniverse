import { MathUtils } from 'three'
import { clamp, keyframes, lerp, smoothstep } from '../../engine/mapping'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { hubbleSI, planck2018, secondsPerYear } from '../../engine/physics/constants'
import { hubbleRatio, integrateExpansion, lambdaCdm } from '../../engine/physics/cosmology'
import { formatSeconds, formatYears } from '../../engine/physics/format'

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
function newScaleFactor(seconds: number) {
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
  emptying: 0.06,
  branes: 0.17,
  accelEnd: 0.31,
  turn: 0.385,
  ripples: 0.455,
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
  // 3,000 years old, about 40,000 K: from here the glow cools through white to orange.
  [0.635, 11],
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

/**
 * Rounds before formatting, so the engine's powerOfTen never shows a mantissa
 * of 10 (9.99e-36 would print as "10 × 10⁻³⁶").
 */
const formatDuration = (seconds: number) =>
  seconds >= YEAR ? formatYears(Number((seconds / YEAR).toPrecision(3))) : formatSeconds(Number(seconds.toPrecision(2)))

/** Where we are in the cycle, in a few words. Universes after ours are numbered. */
export function clock(p: number) {
  const m = momentAt(p)
  let text: string
  if (!m.before) text = `${formatDuration(m.seconds)} old`
  else if (m.vp >= VP.accelEnd) text = `${formatDuration(m.seconds)} to collision`
  else if (m.cycle === 0) text = m.yearsFromNow < 1e6 ? 'Today' : `${formatYears(m.yearsFromNow)} from now`
  else text = `${formatYears(m.yearsFromNow - m.base * CYCLE_YEARS + AGE_S / YEAR)} old`
  return m.cycle === 0 ? text : `Universe ${m.cycle + 1}: ${text}`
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
  [0.635, 9.2],
  [VP.recombination, 10.3],
  [VP.cycleEnd, 11],
])
const ZOOM_PER_CYCLE = zoomAt(VP.cycleEnd) - zoomAt(0)
/** The repeating final chapter flows slower so it stays calm. */
const LOOP_ZOOM_RATE = 0.3

/** Display brightness of the hot sheet, log-compressed against log10 T. */
const glowAt = keyframes([
  [2.75, 0],
  [3.2, 0.16],
  [3.5, 0.5],
  [4, 0.64],
  [10, 0.78],
  [log10(T_PEAK), 1],
])

export const GAP = 120
const WRINKLE = 12
const RIPPLE = 1.8

/**
 * The last second before the sheets touch. The soundtrack falls silent here
 * and the picture holds still, so the strike lands out of nothing.
 */
export const HUSH = VP.bang - 0.01

/**
 * Gap between the branes. Its true size is unknown and tiny; here it is
 * hugely enlarged and eased so the approach is always visibly moving, closing
 * fastest in the final moments as the branes speed toward each other.
 */
export const gapAt = keyframes([
  [0, GAP],
  [VP.accelEnd, GAP * 0.93],
  [VP.turn, GAP * 0.72],
  [VP.ripples, GAP * 0.42],
  [VP.kinetic, GAP * 0.05],
  // Through the hush the sheets hang a hair apart, almost still.
  [HUSH, GAP * 0.012],
  [VP.bang - 0.0004, GAP * 0.008],
  [VP.bang, 0],
  [0.6, GAP * 0.25],
  [VP.recombination, GAP * 0.75],
  [VP.cycleEnd, GAP],
])

/**
 * The quantum ripples jitter while they form, then freeze in (kinetic
 * domination, 1e-30 s before the collision). This is the jitter's phase.
 */
const shimmerAt = keyframes([
  [VP.ripples - 0.02, 0],
  // Whole turns, so the frozen pattern is the one the fireball inherits.
  [VP.kinetic, 10 * Math.PI],
])

/**
 * Sound waves cross the hot plasma until atoms form 380,000 years in, then
 * freeze where they are (the baryon acoustic rings seen in today's galaxy
 * maps). 0..1: how far each ring has travelled from its seed.
 */
const soundAt = keyframes([
  [VP.reheat, 0],
  [0.635, 0.55],
  [VP.recombination, 1],
])

export type Look = {
  p: number
  m: Moment
  /** Opacity of the brane view, today's 3D universe and the next one. */
  sheets: number
  /** The other brane is revealed a moment after ours. */
  hidden: number
  oldUniverse: number
  /** Today's galaxy shrinks to a glint on our sheet as the view pulls far out. */
  oldShrink: number
  newUniverse: number
  /** The brane view is on screen: the camera stays inside the gap. */
  between: boolean
  /** The camera keeps its relative place in the gap as the sheets close and part. */
  ride: boolean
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
  /** 0..1: energy of the approaching branes, which brightens the sheets. */
  charge: number
  /** 0..1: how visible the frozen quantum ripples are. */
  rippleShow: number
  /** Phase of the ripples' jitter, frozen from kinetic domination on. */
  shimmer: number
  /** 0..1 over the last instants: the sheets touch at the ripple crests first. */
  ignite: number
  /** White-out as the sheets meet. */
  flash: number
  /** 0..1: how far sound waves have travelled through the plasma. */
  rings: number
  /** Slow flow of the membrane; holds still through the hush. */
  drift: number
  /** Faint glow of the new universe's gas web through the dark ages (0..1). */
  gas: number
  oldScale: number
  newScale: number
}

export function lookAt(p: number): Look {
  const m = momentAt(p)
  const { vp } = m
  const before = m.before

  const gap = gapAt(vp)

  // Lumps and curvature come with structure. The squeeze crushes them: the
  // ekpyrotic energy grows as a^-(c^2) against a^-6 for anisotropy (Lehners
  // 2008). The true suppression, (tau/tau_turn)^1.88, is shown slowed down.
  let wrinkle: number
  if (!before) wrinkle = WRINKLE * smoothstep(VP.firstStars, VP.cycleEnd, vp)
  else if (m.seconds >= TURN_TAU) wrinkle = WRINKLE
  else wrinkle = WRINKLE * 10 ** (0.06 * (log10(m.seconds) - log10(TURN_TAU)))

  // Kept well under the gap, so the sheets only meet at the collision itself.
  const ripple = Math.min(
    0.12 * gap,
    before ? RIPPLE * smoothstep(VP.ripples, VP.kinetic, vp) : RIPPLE * (1 - smoothstep(VP.bang, 0.6, vp)),
  )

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
      [VP.accelEnd, 0.5],
      [VP.kinetic, 0.35],
      [VP.bang - 0.004, 0],
    ])(vp)
    dotBright = fade
    homeBright = fade
    dotTemperature = lerp(5200, 3300, smoothstep(0, VP.accelEnd, vp))
  } else {
    const form = smoothstep(VP.firstStars - 0.01, VP.cycleEnd - 0.04, vp)
    dotBright = form
    homeBright = form
    dotTemperature = lerp(9000, 5200, smoothstep(VP.firstStars, VP.cycleEnd, vp))
  }

  const T = temperature(m)
  // A brief flash as the branes meet, then the glow follows the temperature.
  // Remembered cycles replay about 15 times faster, so their flash lingers in proportion.
  const flashTau = m.loop ? 0.04 : 0.006
  const flash = before ? 0 : Math.exp(-(vp - VP.bang) / flashTau)
  // After the flash the fireball stays dazzling for a while as the eye recovers.
  const afterglow = before ? 0 : 2 * Math.exp(-(vp - VP.bang) / (5 * flashTau))
  const glow = before ? 1 : glowAt(log10(T)) * (1 + 2.5 * flash + afterglow)
  const glowColor = blackbodyRgb(T)
  const mottle = before ? 0.5 : lerp(0.5, 0.65, smoothstep(0.64, VP.recombination, vp))

  let sheets: number
  // The sheets return just before the repeating chapter, so the camera has
  // them to glide back to.
  const returning = smoothstep(VP.cycleEnd - 0.014, VP.cycleEnd + 0.004, p)
  if (m.loop) sheets = returning
  else sheets = smoothstep(VP.branes - 0.025, VP.branes + 0.005, p) * (1 - smoothstep(0.705, 0.722, p)) + returning

  return {
    p,
    m,
    sheets,
    hidden: m.loop ? 1 : smoothstep(VP.branes + 0.012, VP.branes + 0.05, p),
    oldUniverse: m.loop ? 0 : 1 - smoothstep(VP.branes - 0.012, VP.branes + 0.012, p),
    oldShrink: 1 - 0.96 * smoothstep(VP.branes - 0.03, VP.branes + 0.012, p),
    between: (p >= VP.branes + 0.02 && p < 0.705) || p >= VP.cycleEnd + 0.02,
    ride: (p >= VP.ripples && p < 0.705) || p >= VP.cycleEnd + 0.02,
    newUniverse: smoothstep(0.708, 0.724, p) * (1 - smoothstep(0.884, 0.9, p)),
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
    charge: before ? clamp(1 - gap / (GAP * 0.93)) ** 1.5 : 0,
    rippleShow: before ? smoothstep(VP.ripples - 0.02, VP.kinetic, vp) : 1 - smoothstep(VP.bang, 0.62, vp),
    shimmer: shimmerAt(vp),
    ignite: before ? smoothstep(VP.bang - 0.0045, VP.bang, vp) ** 1.5 : 0,
    flash,
    rings: before ? 0 : soundAt(vp),
    drift: (p - clamp(p - HUSH, 0, VP.bang - HUSH)) * 9,
    // The dark ages are truly dark (the gas glows only in radio and infrared).
    // The web is drawn faintly here so the screen never goes black.
    gas: m.loop ? 0 : smoothstep(0.7, 0.715, p) * (1 - smoothstep(0.745, 0.79, p)),
    oldScale: before && !m.loop ? scaleBefore(m) : 1,
    newScale: m.loop ? 1 : before ? 1e-30 : newScaleFactor(m.seconds),
  }
}

