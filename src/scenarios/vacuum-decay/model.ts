import { clamp, keyframes, smoothstep } from '../../engine/mapping'
import { c, megaparsec, secondsPerYear } from '../../engine/physics/constants'
import { integrateExpansion, lambdaCdm } from '../../engine/physics/cosmology'
import { createRng, deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { makeCosmicWeb, type GalaxyInstances } from '../../engine/universe/cosmicWeb'
import { ATLAS_GRID } from '../../engine/universe/galaxyAtlas'

// Physical model of one vacuum-decay event, as a pure function of timeline
// progress. Source for every number: docs/universe-deaths/08-false-vacuum-decay.md.

/**
 * Critical bubble radius, R ~ 1/mu* with mu* = 3.11e17 GeV (Andreassen, Frost &
 * Schwartz 2018), about 6e-34 m or 40 Planck lengths (dossier, Deep physics 10).
 */
export const CRITICAL_RADIUS_M = 6e-34
/** Maximum possible warning: light from nucleation leads the wall by at most R/c. */
export const MAX_WARNING_S = CRITICAL_RADIUS_M / c
/** (Gamma/V)^(-1/4), published abstract of Andreassen, Frost & Schwartz (2018). */
export const LIFETIME_LOG10_YEARS = 139
/** Proper distance to today's cosmic event horizon, Planck 2018 LambdaCDM (dossier, Deep physics 11). */
export const EVENT_HORIZON_GLY = 16.7

const SECONDS_PER_GYR = secondsPerYear * 1e9
/** Distance light covers in one Gyr, in Mpc (about 306.6). */
const LIGHT_MPC_PER_GYR = (c * SECONDS_PER_GYR) / megaparsec
const MPC_PER_S = c / megaparsec

// Real LambdaCDM expansion (Planck 2018) while the wall travels. The wall moves
// on a light ray, so its comoving radius is chi(t) = integral of c dt / a.
const history = integrateExpansion(lambdaCdm(), { untilGyr: 5, steps: 5000 })
const chiTable = (() => {
  const s = history.samples
  const chi = new Float64Array(s.length)
  for (let i = 1; i < s.length; i++) {
    const dt = s[i].tGyr - s[i - 1].tGyr
    chi[i] = chi[i - 1] + LIGHT_MPC_PER_GYR * dt * 0.5 * (1 / s[i].a + 1 / s[i - 1].a)
  }
  return chi
})()
const tableStep = history.samples[1].tGyr

/** Comoving distance (Mpc) light travels from now until tGyr. */
function chiAt(tGyr: number) {
  const x = clamp(tGyr / tableStep, 0, chiTable.length - 1.001)
  const i = Math.floor(x)
  return chiTable[i] + (chiTable[i + 1] - chiTable[i]) * (x - i)
}

/** Inverse of chiAt (chi is monotonic). */
function timeAtChi(chi: number) {
  let lo = 0
  let hi = chiTable.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (chiTable[mid] < chi) lo = mid
    else hi = mid
  }
  const f = (chi - chiTable[lo]) / (chiTable[hi] - chiTable[lo])
  return (lo + f) * tableStep
}

export const scaleFactorAt = (tGyr: number) => history.aAt(tGyr)

type Vec3 = [number, number, number]
const len = (v: Vec3) => Math.hypot(v[0], v[1], v[2])
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k]

// --- Where it happens -------------------------------------------------------
// Scene units are Mpc, comoving, with the Sun at the origin. The seed picks the
// galaxy cluster where, by pure chance, the Higgs field tunnels.

export const web = makeCosmicWeb(sessionSeed)

function concat(parts: GalaxyInstances[]): GalaxyInstances {
  const join = (pick: (g: GalaxyInstances) => Float32Array) => {
    const out = new Float32Array(parts.reduce((n, g) => n + pick(g).length, 0))
    let at = 0
    for (const g of parts) {
      out.set(pick(g), at)
      at += pick(g).length
    }
    return out
  }
  return {
    offsets: join((g) => g.offsets),
    sizes: join((g) => g.sizes),
    rotations: join((g) => g.rotations),
    cells: join((g) => g.cells),
    tilts: join((g) => g.tilts),
    brightness: join((g) => g.brightness),
    count: parts.reduce((n, g) => n + g.count, 0),
    clusters: parts.flatMap((g) => g.clusters),
  }
}

/** Disk scale lengths in Mpc (Milky Way: about 3 kpc). */
export const HOME_SCALE = 0.003
export const VICTIM_SCALE = 0.0026
/** The Sun sits 8.2 kpc from the Galactic centre, in the disk plane (+x). */
export const SUN_RADIUS = 0.0082

function makeLayout(seed: number) {
  const rng = createRng(deriveSeed(seed, 'vacuum-decay'))
  const target = rng.range(140, 210)
  const candidates = web.clusters.filter((p) => {
    const d = len(p)
    return d > 120 && d < 230
  })
  let cluster: Vec3
  if (candidates.length) {
    cluster = candidates.reduce((best, p) => (Math.abs(len(p) - target) < Math.abs(len(best) - target) ? p : best))
  } else {
    cluster = scale(rng.direction(), target)
  }
  const victimCenter = add(cluster, scale(rng.direction(), rng.range(0.6, 1.6)))
  const victimTilt: Vec3 = [rng.range(-1.2, 1.2), rng.range(0, Math.PI * 2), rng.range(-0.6, 0.6)]
  // Nucleation point inside the victim galaxy's disk (local frame, before tilt).
  const angle = rng.range(0, Math.PI * 2)
  const r = VICTIM_SCALE * rng.range(0.8, 1.8)
  const nucleationLocal: Vec3 = [Math.cos(angle) * r, 0, Math.sin(angle) * r]
  return { victimCenter, victimTilt, nucleationLocal }
}

export const layout = makeLayout(sessionSeed)

/** Rotates a local vector by the Euler XYZ angles three.js uses for `rotation`. */
function rotateXYZ([x, y, z]: Vec3, [ax, ay, az]: Vec3): Vec3 {
  // three.js Euler 'XYZ' applies Z, then Y, then X to the vector.
  let p: Vec3 = [x * Math.cos(az) - y * Math.sin(az), x * Math.sin(az) + y * Math.cos(az), z]
  p = [p[0] * Math.cos(ay) + p[2] * Math.sin(ay), p[1], -p[0] * Math.sin(ay) + p[2] * Math.cos(ay)]
  return [p[0], p[1] * Math.cos(ax) - p[2] * Math.sin(ax), p[1] * Math.sin(ax) + p[2] * Math.cos(ax)]
}

/** Comoving position of the nucleation event (Mpc, Sun at origin). */
export const nucleation = add(layout.victimCenter, rotateXYZ(layout.nucleationLocal, layout.victimTilt))
export const nucleationDistanceMpc = len(nucleation)
/**
 * The doomed galaxy's neighbours, out to 60 Mpc. Real galaxies cluster with a
 * correlation function close to r^-1.8 (Peebles), so the count within r grows
 * as r^1.2: at every zoom of the sweep there are galaxies at the wall's edge.
 * The first few are dwarf satellites within 250 kpc, like the Magellanic Clouds.
 */
export const neighbours = makeNeighbours(deriveSeed(sessionSeed, 'vacuum-neighbours'), {
  count: 4000,
  dwarfs: 60,
  centre: layout.victimCenter,
  reach: 60,
  closest: 0.25,
})

type Group = { count: number; dwarfs: number; centre: Vec3; reach: number; closest: number }

function makeNeighbours(seed: number, { count, dwarfs, centre, reach, closest }: Group): GalaxyInstances {
  const rng = createRng(seed)
  const offsets = new Float32Array(count * 3)
  const sizes = new Float32Array(count)
  const rotations = new Float32Array(count)
  const cells = new Float32Array(count)
  const tilts = new Float32Array(count)
  const brightness = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const dwarf = i < dwarfs
    // Inverse CDF of N(<r) ~ r^1.2. Around the doomed galaxy, big neighbours
    // come no closer than 0.25 Mpc (Andromeda is 0.77); dwarfs from 30 kpc
    // (the Clouds are at 50 to 60).
    const r = dwarf ? 0.03 + 0.22 * rng.next() ** (1 / 1.2) : Math.max(closest, reach * rng.next() ** (1 / 1.2))
    offsets.set(add(centre, scale(rng.direction(), r)), i * 3)
    sizes[i] = (dwarf ? 0.006 : 0.035) * Math.exp(rng.normal() * 0.45)
    rotations[i] = rng.range(0, Math.PI * 2)
    cells[i] = rng.int(0, ATLAS_GRID * ATLAS_GRID)
    tilts[i] = rng.range(0.15, 1)
    brightness[i] = Math.exp(rng.normal() * 0.5)
  }
  return { offsets, sizes, rotations, cells, tilts, brightness, count, clusters: [] }
}

/** Unit vector from us toward where the wall comes from. */
export const wallDirection = scale(nucleation, 1 / nucleationDistanceMpc)
/** Cosmic time (Gyr after "today") when the wall reaches the Sun. */
export const arrivalGyr = timeAtChi(nucleationDistanceMpc)
const arrivalSeconds = arrivalGyr * SECONDS_PER_GYR
const arrivalA = history.aAt(arrivalGyr)

// --- The film's clock --------------------------------------------------------

/** Progress marks for the story beats. */
export const P = {
  nucleate: 0.105,
  sweepStart: 0.24,
  sweepEnd: 0.47,
  seenStart: 0.575,
  seenEnd: 0.61,
  earth: 0.64,
  /** Earth's last day starts here (before it, the spin is a time-lapse). */
  lastDay: 0.73,
  lastSecond: 0.765,
  arrive: 0.85,
  /** End of the black, silent beat after the wall passes. */
  far: 0.892,
  /** The wall reaches the last camera: black and silent to the end. */
  engulf: 0.984,
}

/** Time since nucleation, log10(seconds): sub-Planckian start, then a galaxy-crossing. */
const logSinceNucleation = keyframes([
  [P.nucleate, Math.log10(1e-42)],
  [0.12, 0], // 1 s
  [0.13, Math.log10(secondsPerYear)], // 1 year
  [0.15, Math.log10(1000 * secondsPerYear)],
  [0.205, Math.log10(2.2e5 * secondsPerYear)], // the wall has crossed its home galaxy
  [P.sweepStart, Math.log10(1e7 * secondsPerYear)],
])

/** Time left before the wall reaches us, log10(seconds). */
const logUntilArrival = keyframes([
  [P.sweepEnd, Math.log10(3e7 * secondsPerYear)],
  [P.seenStart, Math.log10(1e6 * secondsPerYear)],
  [P.earth, Math.log10(1000 * secondsPerYear)],
  [0.69, Math.log10(secondsPerYear)],
  [P.lastDay, Math.log10(86400)],
  [P.lastSecond, 0], // 1 second
  [0.79, Math.log10(0.0425)], // Earth's diameter in light-time (dossier: 43 ms)
  [0.815, Math.log10(7e-9)], // a 2 m person in light-time (dossier: 7 ns)
  [0.845, Math.log10(MAX_WARNING_S)],
  [P.arrive, -44],
])

/** After the wall has passed us, log10(seconds). */
const logSinceArrival = keyframes([
  [P.arrive, -9],
  [P.far, Math.log10(1e6 * secondsPerYear)],
])

/** Years shown in the last view after the black beat. */
const FAR_SPAN_YEARS = 3.6e9

/**
 * 0..1 through the last view. Its clock runs as the square of this, so the
 * wall starts slowly and is rushing by the time it reaches the camera.
 */
export const lastViewProgress = (p: number) => clamp((p - P.far) / (P.engulf - P.far))

export type VacuumState = {
  phase: 'before' | 'growing' | 'after'
  /** Seconds since nucleation (approximate once the wall is near us). */
  sinceNucleation: number
  /** Seconds until the wall reaches the Sun. */
  untilArrival: number
  /** Seconds since the wall passed us. */
  sinceArrival: number
  /** Wall radius, comoving Mpc. */
  radius: number
  /** Proper distance from us to the wall in metres (negative once passed). */
  wallDistance: number
  /** Scale factor (1 today). */
  a: number
  /** Wall Lorentz factor, gamma = r / R_c for the hyperbolic wall trajectory (Coleman 1977). */
  gamma: number
  /** 0 = god's-eye view of where the wall truly is, 1 = what Earth can see. */
  seen: number
}

export function vacuumState(p: number): VacuumState {
  const seen = p >= P.arrive ? 0 : smoothstep(P.seenStart, P.seenEnd, p)
  if (p < P.nucleate) {
    return { phase: 'before', sinceNucleation: 0, untilArrival: Infinity, sinceArrival: 0, radius: 0, wallDistance: Infinity, a: 1, gamma: 1, seen }
  }
  if (p < P.arrive) {
    let since: number
    let until: number
    let radius: number
    if (p < P.sweepStart) {
      since = 10 ** logSinceNucleation(p)
      until = arrivalSeconds - since
      // Wall worldline |x|^2 - t^2 = R_c^2 (c = 1), Coleman 1977.
      radius = Math.hypot(CRITICAL_RADIUS_M, c * since) / megaparsec
    } else if (p < P.sweepEnd) {
      const t0 = (1e7 * secondsPerYear) / SECONDS_PER_GYR
      const t1 = arrivalGyr - (3e7 * secondsPerYear) / SECONDS_PER_GYR
      const tGyr = t0 + ((p - P.sweepStart) / (P.sweepEnd - P.sweepStart)) * (t1 - t0)
      since = tGyr * SECONDS_PER_GYR
      until = arrivalSeconds - since
      radius = chiAt(tGyr)
    } else {
      until = 10 ** logUntilArrival(p)
      since = arrivalSeconds - until
      radius = nucleationDistanceMpc - (MPC_PER_S * until) / arrivalA
    }
    const tGyr = since / SECONDS_PER_GYR
    const a = history.aAt(tGyr)
    const wallDistance = until < 1e6 * secondsPerYear
      ? c * until
      : a * (nucleationDistanceMpc - radius) * megaparsec
    return {
      phase: 'growing',
      sinceNucleation: since,
      untilArrival: until,
      sinceArrival: 0,
      radius,
      wallDistance,
      a,
      gamma: Math.hypot(CRITICAL_RADIUS_M, c * since) / CRITICAL_RADIUS_M,
      seen,
    }
  }
  // After arrival: log clock through the black, then 3.6 Gyr of the last view.
  const after = p < P.far ? 10 ** logSinceArrival(p) : (1e6 + lastViewProgress(p) ** 2 * FAR_SPAN_YEARS) * secondsPerYear
  const tGyr = arrivalGyr + after / SECONDS_PER_GYR
  const a = history.aAt(tGyr)
  const radius = chiAt(tGyr)
  return {
    phase: 'after',
    sinceNucleation: arrivalSeconds + after,
    untilArrival: 0,
    sinceArrival: after,
    radius,
    wallDistance: -c * after,
    a,
    gamma: (radius * megaparsec) / CRITICAL_RADIUS_M,
    seen,
  }
}

// --- The last view ------------------------------------------------------------
// A camera that rides the Hubble flow on the far side of us from the bubble,
// placed where the wall arrives exactly at P.engulf.

/** Comoving distance from the nucleation point to the last camera (Mpc). */
export const lastCameraDistance = vacuumState(P.engulf).radius

/** Comoving position of the last camera: past us, a little off the wall's axis. */
export const lastCamera: Vec3 = (() => {
  const n = wallDirection
  const up: Vec3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]
  const side: Vec3 = [up[1] * n[2] - up[2] * n[1], up[2] * n[0] - up[0] * n[2], up[0] * n[1] - up[1] * n[0]]
  const dir = add(scale(n, -0.9), scale(side, 0.44 / len(side)))
  return add(nucleation, scale(dir, lastCameraDistance / len(dir)))
})()

/**
 * The galaxies around the last camera, clustered the same way as the doomed
 * galaxy's neighbours, so there are galaxies at every distance in front of
 * the wall as it closes in. None within 4 Mpc: the camera drifts a little.
 */
export const lastNeighbours = makeNeighbours(deriveSeed(sessionSeed, 'vacuum-last'), {
  count: 3000,
  dwarfs: 0,
  centre: lastCamera,
  reach: 120,
  closest: 4,
})

/**
 * The web beyond the central patch: more patches of the same web, twelve
 * around us (on the corners of an icosahedron) and five from there out to
 * the last camera. One huge patch would stretch its filaments into hairlines
 * hundreds of Mpc long; real filaments are tens of Mpc long, like these.
 */
export const outerWeb = (() => {
  const seed = deriveSeed(sessionSeed, 'vacuum-outer')
  const rng = createRng(seed)
  // Icosahedron corners: (0, +-1, +-phi) and its cyclic permutations.
  const phi = (1 + Math.sqrt(5)) / 2
  const corners: Vec3[] = []
  for (const a of [-1, 1]) for (const b of [-phi, phi]) corners.push([0, a, b], [a, b, 0], [b, 0, a])
  const tilt: Vec3 = [rng.range(0, Math.PI), rng.range(0, Math.PI), rng.range(0, Math.PI)]
  const centres = corners.map((corner) => scale(rotateXYZ(corner, tilt), 410 / Math.hypot(1, phi)))
  // Toward us from the last camera, fanned out so the gap between is filled.
  const home = scale(lastCamera, -1 / len(lastCamera))
  centres.push(lastCamera)
  for (const fan of [[0.9, 0], [-0.9, 0], [0, 0.9], [0, -0.9]] as const) {
    const lean = rotateXYZ([fan[0], fan[1], 0], tilt)
    const dir = add(home, lean)
    centres.push(add(lastCamera, scale(dir, 340 / len(dir))))
  }
  return concat(
    centres.map((centre, i) => {
      const patch = makeCosmicWeb(deriveSeed(seed, `patch-${i}`), { count: 2200, radius: 260 })
      for (let j = 0; j < patch.offsets.length; j++) patch.offsets[j] += centre[j % 3]
      return { ...patch, clusters: patch.clusters.map((c) => add(c, centre)) }
    }),
  )
})()
