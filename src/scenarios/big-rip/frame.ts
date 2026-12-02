import type { Group, ShaderMaterial } from 'three'
import { Vector3 } from 'three'
import { keyframes, smoothstep } from '../../engine/mapping'
import { au, earthRadius } from '../../engine/physics/constants'
import { galaxyStarPosition, orbitPosition, stretchOf } from './motion'
import {
  cosmosAt,
  earthUnbindLog10,
  galaxyPeriod,
  KPC,
  logDtAt,
  P_PLANCK,
  secondsLeft,
  PLANETS,
  unbindAt,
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

/** The Sun's place in the galaxy: 8.2 kpc from the centre (Bland-Hawthorn & Gerhard 2016). */
export const SUN_IN_GALAXY = { radius: 8.2, phi: 2.2, y: 0.02 }
export const SUN_RELEASE = Math.log10(unbindAt(galaxyPeriod(SUN_IN_GALAXY.radius)))
export const EARTH_PHI = 0.9
export const EARTH_RELEASE = Math.log10(unbindAt(PLANETS[2].period))
/** Direction (Earth frame) of the bit of ocean we follow down to a single molecule. */
export const OCEAN_DIR = new Vector3(0.35, 0.42, 0.84).normalize()
export const OCEAN_RELEASE = earthUnbindLog10(1)

// While galaxies race away the view widens with the expansion (as a^0.7), so
// you see space grow while the horizon closes in.
const WEB_VIEW = 23.49 // 10 Mpc per unit today
const webView = (p: number) => WEB_VIEW + 0.7 * Math.log10(cosmosAt(secondsLeft(p), webState).a)
const webState: Cosmos = { dt: 0, a: 1, hubble: 0, horizon: 0 }
const WEB_END = 0.2

/** log10(metres per scene unit) along the timeline. */
const zoomAfterWeb = keyframes([
  [WEB_END, webView(WEB_END)],
  [0.235, 21.49], // 100 kpc: the home cluster
  [0.355, 21.4],
  [0.375, 19.49], // 1 kpc: the galaxy
  [0.5, 19.38],
  [0.508, 19.3],
  [0.53, 11.6], // 2.7 AU: the Solar System
  [0.625, 11.1],
  [0.628, 11.05],
  [0.637, 7.5], // 3e7 m: Earth and Moon
  [0.66, 7.45],
  [0.672, 6.18], // 1500 km: the Earth
  [0.78, 6.2],
  [0.784, 6.15],
  [0.786, -8.6], // a quick plunge: nothing to see between the Earth and its molecules
  [0.79, -9.6],
  [0.8, -10.7], // 0.2 Å: the molecule
  [0.945, -10.75],
  [0.956, -14.8], // 1.6 fm: the nucleus
  [1, -15],
])

/** Pans toward the next frame before diving into it. */
// At the very end the view shrinks with the horizon around the one quark at
// the centre, until the last Planck time; then the horizon closes on it.
const END_TRACK = 0.97
const endState: Cosmos = { dt: 0, a: 1, hubble: 0, horizon: 0 }
const endView = (p: number) => Math.log10(cosmosAt(secondsLeft(Math.min(p, P_PLANCK)), endState).horizon) - 0.1

const DIVES: [start: number, end: number][] = [
  [0.5, 0.508],
  [0.625, 0.628],
  [0.78, 0.784],
]

export const frame = {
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
}

const tmp = new Vector3()

export function updateFrame(p: number, width: number, height: number) {
  frame.p = p
  frame.logDt = logDtAt(p)
  frame.dt = 10 ** frame.logDt
  frame.lookback = Math.max(0, logDtAt(Math.max(0, p - 0.0012)) - frame.logDt)
  cosmosAt(p >= 1 ? 0 : frame.dt, frame.cosmos)
  if (p <= WEB_END) frame.logView = webView(p)
  else if (p < END_TRACK) frame.logView = zoomAfterWeb(p)
  else frame.logView = Math.min(zoomAfterWeb(p), endView(p))
  frame.view = 10 ** frame.logView
  frame.resolution = [width, height]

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
  }
}

/** 0..1 visibility for content best seen between view scales lo and hi (log10 m), fading over `soft` decades. */
export function viewBand(lo: number, hi: number, soft = 0.6) {
  const v = frame.logView
  return smoothstep(lo - soft, lo, v) * (1 - smoothstep(hi, hi + soft, v))
}
