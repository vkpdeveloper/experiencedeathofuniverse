import type { Group, ShaderMaterial } from 'three'
import { Vector3 } from 'three'
import { invLerp, keyframes, smoothstep } from '../../engine/mapping'
import { au, earthRadius } from '../../engine/physics/constants'
import { galaxyStarPosition, orbitPosition, stretchOf } from './motion'
import {
  cosmosAt,
  earthUnbindLog10,
  galaxyPeriod,
  KPC,
  logDtAt,
  P_PLANCK,
  progressOf,
  secondsLeft,
  PLANETS,
  RIP_FACTOR,
  unbindAt,
  YEAR,
  type Cosmos,
} from './physics'

// The camera always looks at the origin. Instead of flying a camera across
// 40 orders of magnitude, the world is scaled and shifted around it: one scene
// unit is `view` metres, and the thing we are watching sits at the origin.
//
// Space is a chain of nested frames, each placed inside its parent:
//   0 our galaxy (also the centre of the cluster and cosmic web views)
//   1 the Sun, a star in that galaxy
//   2 the Earth, a planet of that Sun
//   3 a water molecule from the Earth's ocean (and its oxygen nucleus)
// Offsets are summed in float64 relative to the target, so each frame stays
// precise while it is on screen.

export type Level = 0 | 1 | 2 | 3

/** Camera position of the opening shot (Scene.tsx); the home cluster is placed behind it. */
export const OPENING_CAMERA = [13, 11, 27] as const

/** The Sun's place in the galaxy: 8.2 kpc from the centre (Bland-Hawthorn & Gerhard 2016). */
export const SUN_IN_GALAXY = { radius: 8.2, phi: 2.2, y: 0.02 }
export const SUN_RELEASE = Math.log10(unbindAt(galaxyPeriod(SUN_IN_GALAXY.radius)))
export const EARTH_PHI = 0.9
export const EARTH_RELEASE = Math.log10(unbindAt(PLANETS[2].period))
/** Direction (Earth frame) of the bit of ocean we follow down to a single molecule. */
export const OCEAN_DIR = new Vector3(0.35, 0.42, 0.84).normalize()
export const OCEAN_RELEASE = earthUnbindLog10(1)

// The opening starts close on our galaxy turning, pulls back through its
// satellites and the cluster, and reveals the cosmic web. Then the view widens
// only as a^0.5 while space grows as a, so you watch the galaxies rush outward
// ever faster. Once the horizon has shrunk to the size of the view, the view
// follows it (radius ~12 units), so galaxies stream out to the red edge.
const WEB_VIEW = 23.73 // 17.5 Mpc per unit today: the 280 Mpc web fills the frame
const webState: Cosmos = { dt: 0, a: 1, hubble: 0, horizon: 0 }
const webView = (p: number) => {
  cosmosAt(secondsLeft(p), webState)
  return Math.min(WEB_VIEW + 0.5 * Math.log10(webState.a), Math.log10(webState.horizon / 12))
}
const OPENING_END = 0.12
const WEB_END = 0.2
const opening = keyframes([
  [0, 19.4], // 0.8 kpc per unit: the galaxy fills the screen
  [0.035, 19.62],
  [0.065, 20.35], // 7 kpc per unit: the satellites and nearest cluster galaxies
  [0.1, 22.7],
  [OPENING_END, webView(OPENING_END)],
])

// In the Solar System the view follows the orbit that is letting go right
// now (period = time left / 0.28): it sits ~12 units from the Sun, the planets
// inside still circle, the ones outside it fly off.
const SOLAR_START = 0.53
const SOLAR_END = 0.606
const solarView = (p: number) => Math.log10((au * (secondsLeft(p) / RIP_FACTOR / YEAR) ** (2 / 3)) / 12)

/** log10(metres per scene unit) along the timeline. */
const zoomAfterWeb = keyframes([
  [WEB_END, webView(WEB_END)],
  [0.2025, webView(WEB_END) - 0.15],
  // Cut to the cluster: the last bright thing in reach, alone in the void.
  [0.2027, 21.7],
  [0.21, 21.4],
  [0.235, 20.95], // 30 kpc: the home cluster
  [0.3, 21.05],
  [0.356, 21.25],
  // Cut back to our galaxy, now ~1 Mpc from the cluster: nothing to see between.
  [0.3562, 19.95],
  [0.375, 19.49], // 1 kpc: the galaxy
  [0.5, 19.38],
  // Cut to the Sun, by now ~500 kpc from what is left of the galaxy core. Its
  // neighbours are long gone: dive straight on to its comets.
  [0.5008, 18.6],
  [0.5025, 15.6],
  [0.505, solarView(0.505)], // ~2000 AU per unit: the Oort cloud
  [SOLAR_START, solarView(SOLAR_START)], // ~4 AU per unit: Neptune lets go
  [0.57, solarView(0.57)],
  [SOLAR_END, solarView(SOLAR_END)], // the Earth lets go: cut to it
  [SOLAR_END + 0.0002, 6.75],
  [0.617, 6.5],
  [0.632, 6.4], // 2500 km: the Earth, turning
  [0.66, 6.4],
  [0.672, 6.18], // 1500 km
  [0.772, 6.2],
  [0.776, 6.1],
  [0.7795, 4.6], // through the debris, toward a drop of ocean
  [0.7805, -8.6], // nothing to see for 12 decades: rush through them
  [0.7855, -8.9], // the water molecules
  [0.79, -9.6],
  [0.8, -10.7], // 0.2 Å: the molecule
  [0.918, -10.75],
  [0.934, -11.25],
  [0.935, -14.6], // cut in to the nucleus as its last electrons fly off
  [0.956, -14.8], // 1.6 fm: the nucleus
  [1, -15],
])

// From the nucleus on the view follows the horizon down around the one quark
// at the centre, so the red edge stays on screen. Once the horizon comes
// inside the frame it is held there: it squeezes steadily while the nucleus
// and then the quarks are swallowed, and snaps shut on the last quark at the
// Planck time.
export const END_CAMERA = [5, 3, 13] as const
const END_DISTANCE = Math.hypot(...END_CAMERA)
const TAN_HALF_FOV = Math.tan((55 / 2) * (Math.PI / 180)) // the Stage camera
const END_TRACK = 0.964
const endState: Cosmos = { dt: 0, a: 1, hubble: 0, horizon: 0 }
/**
 * log10 of the view that keeps the horizon just inside the short side of a
 * `width / height` screen, shrinking as the real seconds to the end run out.
 */
function endView(p: number, shape: number) {
  const fit = END_DISTANCE * Math.sin(Math.atan(TAN_HALF_FOV * Math.min(1, shape)))
  const u = invLerp(progressOf(END_TRACK), progressOf(P_PLANCK), progressOf(p))
  const size = 1.05 * 10 ** (-0.5 * u ** 1.5 - 2.2 * u ** 24)
  const { horizon } = cosmosAt(secondsLeft(Math.min(p, P_PLANCK)), endState)
  return Math.log10(horizon / (fit * size))
}

/** Pans toward the next frame before diving into it. */
const DIVES: [start: number, end: number][] = [
  [0.5, 0.5008],
  [SOLAR_END, SOLAR_END + 0.0002],
  [0.772, 0.776],
]

export const frame = {
  /** Story position (physics.ts), not the player's progress. */
  p: 0,
  dt: 0,
  logDt: 0,
  /** log10 of time left a moment earlier, minus logDt (for motion streaks). */
  lookback: 0,
  cosmos: { dt: 0, a: 1, hubble: 0, horizon: 0 } as Cosmos,
  logView: 0,
  view: 1,
  level: 0 as Level,
  /** 0..1 pan from the current level toward the next one. */
  blend: 0,
  /** offsets[i] = origin of level i inside level i - 1, in metres. */
  offsets: [new Vector3(), new Vector3(), new Vector3(), new Vector3()],
  resolution: [1, 1] as [number, number],
  pixelRatio: 1,
}

const tmp = new Vector3()

export function updateFrame(p: number, width: number, height: number, pixelRatio: number) {
  frame.p = p
  frame.logDt = logDtAt(p)
  frame.dt = 10 ** frame.logDt
  frame.lookback = Math.max(0, logDtAt(Math.max(0, p - 0.0012)) - frame.logDt)
  cosmosAt(p >= 1 ? 0 : frame.dt, frame.cosmos)
  if (p <= OPENING_END) frame.logView = opening(p)
  else if (p <= WEB_END) frame.logView = webView(p)
  else frame.logView = zoomAfterWeb(p)
  // Round subjects are framed for the short side of the screen: pull back on
  // narrow screens once the Earth fills the frame, and move in on wide ones,
  // where the Sun, the Earth and the nucleus would otherwise look small.
  const aspect = Math.log10(height / width)
  const onEarth = (p >= SOLAR_END ? 1 : 0) * (1 - smoothstep(0.772, 0.776, p))
  const closeUp = smoothstep(0.662, 0.674, p) * onEarth
  const nucleus = smoothstep(0.934, 0.935, p) * (1 - smoothstep(0.96, 0.975, p))
  const onSun = p > DIVES[0][1] && p < SOLAR_END ? 0.7 : 0
  const wide = Math.max(onSun, onEarth - 0.5 * closeUp, nucleus)
  frame.logView += 0.45 * closeUp * Math.max(0, aspect) + wide * Math.min(0, aspect)
  if (p > 0.95) frame.logView = Math.min(frame.logView, endView(p, width / height))
  frame.view = 10 ** frame.logView
  frame.resolution = [width, height]
  frame.pixelRatio = pixelRatio

  let level: Level = 0
  let blend = 0
  for (let i = 0; i < DIVES.length; i++) {
    const [start, end] = DIVES[i]
    if (p >= end) level = (i + 1) as Level
    else {
      if (p > start) blend = smoothstep(start, end, p)
      break
    }
  }
  frame.level = level
  frame.blend = blend

  const { logDt } = frame
  const [, sun, earth, ocean] = frame.offsets
  galaxyStarPosition(SUN_IN_GALAXY.radius, SUN_IN_GALAXY.phi, SUN_IN_GALAXY.y, SUN_RELEASE, logDt, sun).multiplyScalar(KPC)
  orbitPosition(PLANETS[2].a, EARTH_PHI, PLANETS[2].period, EARTH_RELEASE, logDt, earth).multiplyScalar(au)
  ocean.copy(OCEAN_DIR).multiplyScalar(earthRadius * stretchOf(OCEAN_RELEASE - logDt))
}

/** Where level j's origin is, in metres from the camera target. */
export function levelOrigin(j: Level, out: Vector3) {
  out.set(0, 0, 0)
  const k = frame.level
  if (j > k) for (let i = k + 1; i <= j; i++) out.add(frame.offsets[i])
  else for (let i = j + 1; i <= k; i++) out.sub(frame.offsets[i])
  if (k < 3) out.addScaledVector(frame.offsets[k + 1], -frame.blend)
  return out
}

/**
 * Places a group whose local unit is `unitMeters` inside frame `level`, and
 * fills the shared tearing uniforms of the given materials.
 */
export function placeGroup(group: Group, level: Level, unitMeters: number, materials: ShaderMaterial[] = []) {
  levelOrigin(level, tmp)
  group.position.copy(tmp).divideScalar(frame.view)
  group.scale.setScalar(unitMeters / frame.view)
  for (const m of materials) {
    const u = m.uniforms
    u.uLogDt.value = frame.logDt
    u.uLookback.value = frame.lookback
    u.uObserver.value.copy(tmp).divideScalar(-unitMeters)
    u.uHorizon.value = frame.cosmos.horizon / unitMeters
    u.uResolution.value.set(frame.resolution[0], frame.resolution[1])
    u.uPixelRatio.value = frame.pixelRatio
  }
}

/** 0..1 visibility for content best seen between view scales lo and hi (log10 m), fading over `soft` decades. */
export function viewBand(lo: number, hi: number, soft = 0.6) {
  const v = frame.logView
  return smoothstep(lo - soft, lo, v) * (1 - smoothstep(hi, hi + soft, v))
}
