import { clamp, lerp, smoothstep } from '../../engine/mapping'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { planckTime, secondsPerYear } from '../../engine/physics/constants'
import {
  BOUNCE_END,
  BOUNCE_START,
  DURATION,
  REHEAT,
  bounceScale,
  createState,
  eFolds,
  inflationEnd,
  pulseAt,
  rhoMax,
  stateAt,
  timeAt,
} from './physics'

// Everything the scene shows, derived from timeline progress alone. Components
// read one shared object per frame; nothing accumulates between frames.

export type Look = ReturnType<typeof createLook>

const createLook = () => ({
  p: -1,
  state: createState(),
  /** log10(rho / rho_max). */
  densityLog: 0,

  // The universe we start in (scene units are Mpc).
  oldVisible: false,
  webSpacing: 1,
  webSize: 1,
  webOpacity: 1,
  webTint: 1,
  homeScale: 1,
  homeOpacity: 1,
  skyStarsOpacity: 1,

  // The sky: blackbody glow, turbulence, quantum grain, frozen ripples.
  skyColor: [0, 0, 0] as [number, number, number],
  skyLevel: 0,
  skyContrast: 0.3,
  skyGrain: 0,
  skyRipples: 0,
  skyDrift: 0,
  /** How much finer than their final size the ripples are drawn: inflation stretches them out. */
  skyStretch: 1,

  // Plasma flowing in (collapse) or out (expansion).
  flowLevel: 0,
  flowShift: 0,
  flowColor: [1, 1, 1] as [number, number, number],

  // Quantum geometry.
  netOpacity: 0,
  netScale: 1,
  netFlare: 0,
  netSpin: 0,
  /** Quantum flicker, 0 while time stands still. */
  netJitter: 1,
  /** Radius (lattice units) inside which the lattice is lit, and the glow of that shell's edge. */
  netLit: 9,
  netRim: 0,
  /** Pressure wave: how far the current one has run inward (0..1), and its strength. */
  netPulse: 0,
  netPulseAmp: 0,
  /** The glow at the heart of the lattice: radius in scene units, and brightness. */
  coreSize: 1,
  coreLevel: 0,

  // The camera and the lens in front of it.
  /** Field of view in degrees: it widens as space is squeezed and snaps tight on the rebound. */
  fov: 55,
  lensGain: 1,
  lensGrey: 0,
  lensFlash: 0,
  lensFlashSize: 1,
  lensRing: 0,
  lensRingAmp: 0,
  lensShake: 0,

  // The new universe.
  newVisible: false,
  newWebOpacity: 0,
  newWebSpacing: 1,
  newWebSize: 1,
  newTint: [1, 1, 1] as [number, number, number],
  firstStarsOpacity: 0,
  /** Hydrogen clouds collapsing in the dark ages: glow, and how far they have fallen in (0..1). */
  gasOpacity: 0,
  gasCollapse: 0,
  /** log10 of years since the bounce (for star birth). */
  newAge: -Infinity,
  newHomeOpacity: 0,
  newHomeScale: 1,
})

const look = createLook()

/** Display brightness of a blackbody sky at temperature T: a log "eye adaptation" curve. */
function glowLevel(temperature: number) {
  const lt = Math.log10(temperature)
  // From ~400 K (a dark-adapted eye; dull red glow starts near 800 K, the Draper point) to ~6300 K.
  const x = smoothstep(2.6, 3.8, lt)
  // Beyond white-hot the eye adapts: blue-white skies are shown a little dimmer.
  return 0.34 * x ** 1.2 * lerp(1, 0.8, smoothstep(3.75, 4.3, lt))
}

/** Infinite-zoom phase for the flow: one cycle per 2.5 decades of size. */
const ZOOM_DECADES = 2.5

/** Distant galaxies are drawn this many times their true size so the web reads on screen. */
const GALAXY_SIZE = 3

/** A long exposure while galaxies are faint specks, normal once they crowd in close. */
const exposure = (a: number) => lerp(4, 1.3, smoothstep(0.4, 0.03, a))

/** Average colour of the stars, a ~5000 K blend of the main sequence. */
const STARLIGHT = blackbodyRgb(5000)

/** Display colour for the inflaton field's ripples (a visual choice: the field emits no light). */
const FIELD_COLOR = [0.55, 0.4, 1] as const

/**
 * Tone mapping washes bright blackbody colours out toward white, so the sky's
 * colour is pushed back toward its hue. Hue is unchanged; only saturation.
 */
function saturate(rgb: [number, number, number], amount: number) {
  const luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
  for (let i = 0; i < 3; i++) rgb[i] = Math.max(0, luma + (rgb[i] - luma) * amount)
}

const log10Years = (t: number) => Math.log10(Math.max(t, 1) / secondsPerYear)

export function getLook(p: number): Look {
  if (p === look.p) return look
  look.p = p
  const s = stateAt(timeAt(p), look.state)
  const t = s.t
  const lt = Math.log10(s.temperature)
  const lr = Math.log10(s.rho / rhoMax)
  look.densityLog = lr
  const before = t < 0 || p <= BOUNCE_END
  const hot = s.phase === 'hot'

  // --- Old universe: galaxies converge, swell and drown in the heating sky.
  const a = s.oldScale
  const frame = Math.min(1, a) ** 0.6 // the camera zooms in as space shrinks
  look.webSpacing = a / frame
  // Galaxies are drawn larger than life while far apart so the web reads, and
  // back at true size once they crowd together (else they pile up into a white blob).
  const boost = lerp(1, GALAXY_SIZE, smoothstep(0.012, 0.08, a)) * lerp(1, 2, smoothstep(0.5, 1.4, a))
  look.webSize = boost / frame
  const fog = smoothstep(3.2, 3.55, lt) // hydrogen ionises, the universe turns opaque
  // Galaxies run into each other and lose their identity below ~1/100 of today's size (Rees 1969).
  const merged = smoothstep(0.012, 0.0025, a)
  look.oldVisible = before && fog < 1
  look.webOpacity = before ? (1 - fog) * (1 - merged) : 0
  // The crowd brightens the view as it packs in; the eye adapts (dimmer per galaxy).
  look.webTint = exposure(a) * Math.min(1, a / 0.25) ** 0.55 * Math.min(1, a / 0.02) ** 0.8
  look.homeScale = 1 / frame
  // Our galaxy is torn apart in the crowd: it fades as its stars mix with everyone else's.
  look.homeOpacity = before ? (1 - fog) * Math.min(1, a / 0.04) ** 1.2 : 0
  // Our galaxy's own stars only make sense while we are at home.
  look.skyStarsOpacity = before ? (1 - smoothstep(0.065, 0.095, p)) * (1 - smoothstep(2.6, 3.3, lt)) : 0

  // --- Sky glow. Colour is the blackbody colour of the radiation; brightness
  // is eye-adapted, with a boost as density nears the quantum limit.
  const bb = blackbodyRgb(s.temperature)
  const bounceBoost = smoothstep(-3.5, 0, lr)
  let level = glowLevel(s.temperature)
  if (s.phase === 'inflation') level *= Math.exp(-s.inflated / 7)
  // Reheating: the inflaton's energy floods space with new light.
  const reheatFlash = hot ? 1 - smoothstep(Math.log10(inflationEnd), -24, Math.log10(t)) : 0
  // Near the bounce the eye adapts to the blazing quantum geometry, so the sky
  // behind it sinks, almost to black by the last instant.
  level *= (1 - 0.45 * bounceBoost) * (1 - 0.72 * smoothstep(-1.2, 0, lr))
  level += 0.22 * reheatFlash
  const whiten = 0.25 * reheatFlash
  for (let i = 0; i < 3; i++) look.skyColor[i] = lerp(bb[i], 1, whiten)
  // Inflation: the old light is diluted away (by e^-60 in brightness and more),
  // leaving only the inflaton field. Its quantum ripples, stretched to cosmic size
  // and frozen, are drawn as a faint violet glow; the field itself emits no light.
  const field = s.phase === 'inflation' ? smoothstep(0, 18, s.inflated) : 0
  for (let i = 0; i < 3; i++) look.skyColor[i] = lerp(look.skyColor[i], FIELD_COLOR[i], field)
  level = Math.max(level, 0.13 * field)
  // Orange-white fire is the colour range tone mapping bleaches most: push it hardest.
  const fire = smoothstep(3.35, 3.55, lt) * smoothstep(3.85, 3.7, lt)
  // Past ~100,000 K a blackbody's colour stops changing; only its glare grows.
  // The view overexposes: paler and brighter, from royal blue toward ice white.
  const glare = before ? smoothstep(4.5, 20, lt) : 0
  // Once the lattice shows, the eye adapts to it and the sky sinks to a deep indigo.
  const sunk = smoothstep(-9, -3, lr)
  saturate(look.skyColor, (hot ? 1.9 : 1.6) + 0.5 * fire - 0.6 * whiten - 0.85 * glare * (1 - sunk) + 0.5 * bounceBoost)
  look.skyLevel = level * (1 - 0.2 * fire) * (1 + 1.2 * glare * (1 - sunk))

  // The bounce itself. One instant, held: "no light that travels any distance"
  // (05 research), so the light drains inward to a last point and goes out.
  // Then the rebound floods everything.
  const hold = clamp((p - BOUNCE_START) / (BOUNCE_END - BOUNCE_START))
  /** Seconds since the rebound began (negative before it). */
  const since = p > BOUNCE_END ? (p - BOUNCE_END) * DURATION : -1
  const rebound = since >= 0
  const drained = rebound ? 1 : 1 - smoothstep(0, 0.3, hold)
  // The newborn sky is overexposed to white, and takes a few seconds to settle back to blue.
  const kick = rebound ? Math.exp(-since / 1.5) : 0
  look.skyLevel = look.skyLevel * drained + 0.75 * kick
  for (let i = 0; i < 3; i++) look.skyColor[i] = lerp(look.skyColor[i], 1, 0.9 * kick)
  look.skyGrain = smoothstep(-9, -2, lr) * (s.phase === 'hot' ? 0 : 1) * drained
  // Primordial ripples: quantum jitters stretched by inflation, later seen in
  // the new universe's background glow (amplitude exaggerated ~1e4 to be visible).
  // Some turbulence stays mixed in while the new fireball is opaque, so it keeps flowing.
  look.skyRipples = s.phase === 'inflation' ? smoothstep(0, eFolds, s.inflated) : hot ? lerp(0.35, 1, smoothstep(3.55, 3.4, lt)) : 0
  // Bright filaments on a darker sky while the fireball is opaque; soft ripples once it clears.
  // White-hot plasma only reads as white (not grey) when bright with dark lanes, like a star's surface.
  if (hot) look.skyContrast = lerp(lerp(1.05, 1.45, smoothstep(3.6, 3.85, lt) * smoothstep(4.1, 3.9, lt)), 0.45, smoothstep(3.6, 3.4, lt))
  else look.skyContrast = lerp(lerp(0.35, 0.8, smoothstep(3.3, 3.8, lt)) + 0.3 * glare, 1.2, field)
  look.skyDrift = before ? -Math.log10(a) : Math.log10(a)
  // Inflation blows the ripples up ninefold on screen (10^26-fold in truth) and leaves them frozen.
  look.skyStretch = s.phase === 'inflation' ? 9 ** (1 - s.inflated / eFolds) : 1

  // --- Plasma flow: visible while the universe is an opaque fireball.
  // Before the fog it is a crowd of loose stars (Rees: "like the molecules of a gas").
  const opaque = smoothstep(3.3, 3.6, lt)
  // Dimmer while the fire is orange-white, so it doesn't wash the sky out to beige.
  const fireDim = lerp(1, 0.55, smoothstep(3.4, 3.6, lt) * smoothstep(3.95, 3.75, lt))
  let flow = before ? Math.max(merged * 0.45 * (1 - opaque), opaque * 0.9 * fireDim) : opaque * lerp(0.9, 0.45, smoothstep(3.5, 3.9, lt))
  // During inflation the flow streams outward at full speed, a trace of the stretching.
  if (s.phase === 'inflation') flow = Math.max(flow * Math.exp(-s.inflated / 9), 0.35)
  flow *= 1 - 0.55 * smoothstep(-2.5, 0, lr) // the lattice takes over at the bounce
  // Drained with the rest of the light in the hold, then hurled out by the rebound.
  look.flowLevel = flow * drained * (1 + 2.2 * (rebound ? Math.exp(-since / 0.8) : 0))
  const sizeForFlow = hot ? s.newScale * 1e30 : a
  // Space changes size by under a factor of two in the last Planck time, too
  // little to see. The flow's travel there is exaggerated: it pours in, stalls
  // and is thrown back out.
  const stall = Math.log10(a / bounceScale)
  const rush = hot ? 0 : 1.2 * (1 - Math.exp(-stall / 0.3))
  look.flowShift = Math.log10(sizeForFlow) / ZOOM_DECADES + rush
  for (let i = 0; i < 3; i++) {
    look.flowColor[i] = lerp(lerp(lerp(STARLIGHT[i], bb[i], opaque), 1, 0.35 * bounceBoost), FIELD_COLOR[i], field)
  }
  saturate(look.flowColor, 1.4)

  // --- Quantum geometry: fades in as density climbs toward rho_max.
  look.netOpacity = s.phase === 'hot' ? 0 : smoothstep(-9, -2.5, lr)
  // The lattice is squeezed toward its densest packing, then thrown apart.
  const squeeze = a / bounceScale
  look.netScale = clamp(squeeze ** 0.35, 1, 3.5)
  look.netFlare = smoothstep(-1.3, 0, lr)
  // A slow turn tied to the timeline, frozen while time stands still.
  const tp = t / planckTime
  look.netSpin = p < BOUNCE_START || p > BOUNCE_END ? Math.sign(tp) * Math.log10(1 + Math.abs(tp)) * 0.12 : 0
  const pulse = pulseAt(p)
  look.netPulse = pulse.count % 1
  look.netPulseAmp = pulse.strength
  look.netJitter = 1 - smoothstep(0, 0.08, hold)
  // The hold: a shell of light closes in on the centre, brighter as it shrinks,
  // down to one point that winks out. The rebound relights it from the centre.
  const closing = smoothstep(0.1, 0.62, hold) ** 1.5
  if (rebound) {
    look.netLit = 0.2 + 16 * since
    look.netRim = 5 * Math.exp(-since / 0.35)
  } else {
    look.netLit = hold > 0 ? 3.4 * (1 - closing) : 9
    look.netRim = hold > 0 ? 2.2 * smoothstep(0.1, 0.5, hold) : 0
  }
  const press = smoothstep(-2.2, 0, lr)
  const lastPoint = smoothstep(0.62, 0.74, hold)
  look.coreSize = hold > 0 && !rebound ? lerp(Math.max(0.85 * look.netLit, 0.16), 0.07, lastPoint) : 2.8 * look.netScale
  look.coreLevel = rebound
    ? 1.4 * Math.exp(-since / 1.4) * (s.phase === 'hot' ? 0 : 1)
    : lerp(0.26 * press * look.netOpacity, 3.2, smoothstep(0.1, 0.62, hold)) * (1 - smoothstep(0.74, 0.78, hold))

  // --- Camera and lens.
  // Squeezed, the view widens so everything is pulled toward the middle; the
  // rebound snaps it tight, then lets go.
  look.fov = rebound ? 55 - 12 * Math.exp(-since / 1.1) : 55 + 24 * (before ? smoothstep(-2.6, 0, lr) : 0)
  look.lensGrey = rebound ? 0 : 0.9 * smoothstep(0, 0.25, hold)
  // True black for the last beat of the hold.
  look.lensGain = rebound ? 1 : 1 - smoothstep(0.74, 0.78, hold)
  // The rebound: a point of light that swallows the view, and a shock front
  // crossing the lens. Reheating flashes too, everywhere at once.
  const reheated = (p - REHEAT) * DURATION
  const reheatGlare = reheated >= 0 ? 1.1 * Math.exp(-reheated / 0.45) : 0
  look.lensFlash = rebound ? 14 * Math.exp(-since / 0.17) + reheatGlare : 0
  look.lensFlashSize = reheated >= 0 ? 6 : 0.05 + 9 * since
  // The front trails the flash, so it is seen crossing the lattice as the white clears.
  look.lensRing = rebound ? 0.2 + 1.5 * since : 0
  look.lensRingAmp = rebound ? 0.08 * Math.exp(-since / 0.8) : 0
  // The view trembles under the pressure, and is jolted by the rebound.
  look.lensShake = rebound ? 0.012 * Math.exp(-since / 0.4) : 0.0022 * press * look.netJitter * (before ? 1 : 0)

  // --- New universe: first stars, then galaxies on a new cosmic web.
  const ly = hot ? log10Years(t) : -Infinity
  const an = s.newScale
  const newFrame = Math.max(an, 1e-6) ** 0.7
  look.newWebSpacing = an / newFrame
  look.newWebSize = GALAXY_SIZE / newFrame
  look.newAge = ly
  look.firstStarsOpacity = smoothstep(7.6, 7.8, ly) * (1 - smoothstep(9.45, 9.85, ly))
  // Dark ages: gas falls into the new web's dark matter clumps, heats up and
  // glows faintly (Lyman-alpha and H-alpha cooling radiation, boosted here to
  // be visible). The clouds shrink and brighten until stars ignite inside them.
  look.gasCollapse = smoothstep(6.2, 8.1, ly)
  look.gasOpacity = smoothstep(5.9, 6.6, ly) * (1 - smoothstep(8.3, 9.0, ly))
  look.newWebOpacity = smoothstep(8.6, 9.4, ly)
  look.newHomeOpacity = smoothstep(9.05, 9.5, ly)
  look.newHomeScale = 1 / newFrame
  const young = 1 - smoothstep(8.8, 10.1, ly) // young galaxies are bluer
  const newExposure = exposure(an)
  look.newTint[0] = lerp(1, 0.7, young) * newExposure
  look.newTint[1] = lerp(1, 0.85, young) * newExposure
  look.newTint[2] = lerp(1, 1.25, young) * newExposure
  look.newVisible = look.firstStarsOpacity > 0 || look.newWebOpacity > 0 || look.gasOpacity > 0
  return look
}
