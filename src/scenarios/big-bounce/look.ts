import { clamp, lerp, smoothstep } from '../../engine/mapping'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { planckTime, secondsPerYear } from '../../engine/physics/constants'
import { BOUNCE_END, BOUNCE_START, bounceScale, createState, eFolds, inflationEnd, rhoMax, stateAt, timeAt } from './physics'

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

  // Plasma flowing in (collapse) or out (expansion).
  flowLevel: 0,
  flowShift: 0,
  flowColor: [1, 1, 1] as [number, number, number],

  // Quantum geometry.
  netOpacity: 0,
  netScale: 1,
  netFlare: 0,
  netSpin: 0,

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
  look.skyStarsOpacity = before ? (1 - smoothstep(0.07, 0.1, p)) * (1 - smoothstep(2.6, 3.3, lt)) : 0

  // --- Sky glow. Colour is the blackbody colour of the radiation; brightness
  // is eye-adapted, with a boost as density nears the quantum limit.
  const bb = blackbodyRgb(s.temperature)
  const bounceBoost = smoothstep(-3.5, 0, lr)
  let level = glowLevel(s.temperature)
  if (s.phase === 'inflation') level *= Math.exp(-s.inflated / 7)
  // Reheating: the inflaton's energy floods space with new light.
  const reheatFlash = hot ? 1 - smoothstep(Math.log10(inflationEnd), -24, Math.log10(t)) : 0
  // Near the bounce the eye adapts to the quantum geometry, so the sky behind it dims.
  level *= 1 - 0.55 * bounceBoost
  level += 0.22 * reheatFlash
  const whiten = 0.3 * bounceBoost + 0.25 * reheatFlash
  for (let i = 0; i < 3; i++) look.skyColor[i] = lerp(bb[i], 1, whiten)
  // Inflation: the old light is diluted away (by e^-60 in brightness and more),
  // leaving only the inflaton field. Its quantum ripples, stretched to cosmic size
  // and frozen, are drawn as a faint violet glow; the field itself emits no light.
  const field = s.phase === 'inflation' ? smoothstep(0, 18, s.inflated) : 0
  for (let i = 0; i < 3; i++) look.skyColor[i] = lerp(look.skyColor[i], FIELD_COLOR[i], field)
  level = Math.max(level, 0.07 * field)
  // Orange-white fire is the colour range tone mapping bleaches most: push it hardest.
  const fire = smoothstep(3.35, 3.55, lt) * smoothstep(3.85, 3.7, lt)
  saturate(look.skyColor, (hot ? 1.9 : 1.6) + 0.5 * fire - 0.6 * whiten)
  look.skyLevel = level * (1 - 0.2 * fire)
  // The bounce itself: the sky dims while everything is held at the limit,
  // then the rebound lights it for an instant.
  const held = p <= BOUNCE_END ? smoothstep(BOUNCE_START - 0.012, BOUNCE_START, p) : 0
  const kick = p > BOUNCE_END ? Math.exp(-(p - BOUNCE_END) / 0.0035) : 0
  look.skyLevel = look.skyLevel * (1 - 0.7 * held) + 1.6 * kick
  for (let i = 0; i < 3; i++) look.skyColor[i] = lerp(look.skyColor[i], 1, 0.85 * kick)
  look.skyGrain = smoothstep(-9, -2, lr) * (s.phase === 'hot' ? 0 : 1)
  // Primordial ripples: quantum jitters stretched by inflation, later seen in
  // the new universe's background glow (amplitude exaggerated ~1e4 to be visible).
  // Some turbulence stays mixed in while the new fireball is opaque, so it keeps flowing.
  look.skyRipples = s.phase === 'inflation' ? smoothstep(0, eFolds, s.inflated) : hot ? lerp(0.35, 1, smoothstep(3.55, 3.4, lt)) : 0
  // Bright filaments on a darker sky while the fireball is opaque; soft ripples once it clears.
  // White-hot plasma only reads as white (not grey) when bright with dark lanes, like a star's surface.
  if (hot) look.skyContrast = lerp(lerp(1.05, 1.45, smoothstep(3.6, 3.85, lt) * smoothstep(4.1, 3.9, lt)), 0.45, smoothstep(3.6, 3.4, lt))
  else look.skyContrast = lerp(lerp(0.35, 0.8, smoothstep(3.3, 3.8, lt)), 1.2, field)
  look.skyDrift = before ? -Math.log10(a) : Math.log10(a)

  // --- Plasma flow: visible while the universe is an opaque fireball.
  // Before the fog it is a crowd of loose stars (Rees: "like the molecules of a gas").
  const opaque = smoothstep(3.3, 3.6, lt)
  // Dimmer while the fire is orange-white, so it doesn't wash the sky out to beige.
  const fireDim = lerp(1, 0.55, smoothstep(3.4, 3.6, lt) * smoothstep(3.95, 3.75, lt))
  let flow = before ? Math.max(merged * 0.45 * (1 - opaque), opaque * 0.9 * fireDim) : opaque * lerp(0.9, 0.45, smoothstep(3.5, 3.9, lt))
  // During inflation the flow streams outward at full speed, a trace of the stretching.
  if (s.phase === 'inflation') flow = Math.max(flow * Math.exp(-s.inflated / 9), 0.35)
  flow *= 1 - 0.55 * smoothstep(-2.5, 0, lr) // the lattice takes over at the bounce
  look.flowLevel = flow
  const sizeForFlow = hot ? s.newScale * 1e30 : a
  look.flowShift = Math.log10(sizeForFlow) / ZOOM_DECADES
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
