import { createRng, deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { makeCosmicWeb, type GalaxyInstances } from '../../engine/universe/cosmicWeb'
import { lnAWhenHorizonIs, logEvaporationYears } from './physics'

// Everything seeded for this visit: the patch of cosmic web, its black holes,
// the gravitational-wave shells from their collisions, and the marks they leave
// on the next aeon's sky. Positions are comoving Mpc with us at the origin.

const web = makeCosmicWeb(sessionSeed)

/** Distant galaxies, minus any that would sit on top of our own. */
export const galaxies: GalaxyInstances = (() => {
  const keep: number[] = []
  for (let i = 0; i < web.count; i++) {
    const o = web.offsets.subarray(i * 3, i * 3 + 3)
    if (Math.hypot(o[0], o[1], o[2]) > 1.5) keep.push(i)
  }
  const pick = <T extends Float32Array>(src: T, n: number) => {
    const out = new Float32Array(keep.length * n)
    keep.forEach((i, k) => out.set(src.subarray(i * n, i * n + n), k * n))
    return out
  }
  const offsets = pick(web.offsets, 3)
  // Drawn far larger than life, more so with distance, so the sky behind our
  // galaxy reads as a deep field of galaxies and not as dust.
  const sizes = pick(web.sizes, 1).map((s, k) => {
    const d = Math.hypot(offsets[k * 3], offsets[k * 3 + 1], offsets[k * 3 + 2])
    return s * Math.max(1, d / 9)
  })
  return {
    offsets,
    sizes,
    rotations: pick(web.rotations, 1),
    cells: pick(web.cells, 1),
    tilts: pick(web.tilts, 1),
    brightness: pick(web.brightness, 1),
    count: keep.length,
    clusters: web.clusters,
  }
})()

/** Matches the `kind` attribute the black-hole shader branches on. */
export const BhKind = { Galaxy: 0, Cluster: 1, Stellar: 2, Home: 3 } as const
type BhKind = (typeof BhKind)[keyof typeof BhKind]

export type BlackHole = {
  position: [number, number, number]
  /** log10 of the mass in solar masses. */
  logMass: number
  /** log10 of the cosmic age (years) at which it finishes evaporating. */
  logTau: number
  kind: BhKind
}

const rng = createRng(deriveSeed(sessionSeed, 'ccc-black-holes'))

// Brightest cluster galaxies end with 10^10-10^11 suns (research file: N ~ 10^10
// to 10^11). The largest is exactly 10^11, so the last one goes at 10^100 years.
const clusterHoles: BlackHole[] = web.clusters.map((c, i) => {
  const logMass = i === 0 ? 11 : rng.range(10, 10.9)
  return { position: c, logMass, logTau: logEvaporationYears(logMass), kind: BhKind.Cluster }
})

// Ordinary galaxies: 10^6 (dwarfs) to ~10^9.5 suns, most of them small.
const galaxyHoles: BlackHole[] = []
for (let k = 0; k < 1200; k++) {
  const i = rng.int(0, galaxies.count)
  const o = galaxies.offsets
  const logMass = 6 + 3.5 * rng.next() ** 1.6
  galaxyHoles.push({
    position: [o[i * 3], o[i * 3 + 1], o[i * 3 + 2]],
    logMass,
    logTau: logEvaporationYears(logMass),
    kind: BhKind.Galaxy,
  })
}

// Stellar-mass black holes (3-60 suns): tokens scattered around galaxies.
const stellarHoles: BlackHole[] = []
for (let k = 0; k < 2500; k++) {
  const i = rng.int(0, galaxies.count)
  const o = galaxies.offsets
  const logMass = rng.range(Math.log10(3), Math.log10(60))
  stellarHoles.push({
    position: [o[i * 3] + rng.normal() * 0.8, o[i * 3 + 1] + rng.normal() * 0.8, o[i * 3 + 2] + rng.normal() * 0.8],
    logMass,
    logTau: logEvaporationYears(logMass),
    kind: BhKind.Stellar,
  })
}

// Our own: Sagittarius A* (4 million suns) merged with Andromeda's (~10^8):
// about 1.4 x 10^8 suns, gone around 10^91 years.
const HOME_LOG_MASS = Math.log10(1.4e8)
export const homeHole: BlackHole = {
  position: [0, 0, 0],
  logMass: HOME_LOG_MASS,
  logTau: logEvaporationYears(HOME_LOG_MASS),
  kind: BhKind.Home,
}

export const blackHoles = [homeHole, ...clusterHoles, ...galaxyHoles, ...stellarHoles]
/** The largest black hole (10^11 suns): the last thing left in the universe. */
export const lastHole = clusterHoles[0]
export const largestLogMass = Math.max(...clusterHoles.map((b) => b.logMass))

const unit = (p: readonly number[]) => {
  const l = Math.hypot(p[0], p[1], p[2])
  return [p[0] / l, p[1] / l, p[2] / l] as [number, number, number]
}

// Hawking points: the whole mass of each big black hole lands on one point of
// the crossover and becomes a warm disc in the next sky. An et al. (2020)
// report angular radii of 0.03-0.04 rad; Meissner & Penrose (2025) tie the
// warmth to the parent mass.
export type SkySpot = { dir: [number, number, number]; radius: number; strength: number }
export const MAX_SPOTS = 48
export const skySpots: SkySpot[] = [...clusterHoles, ...galaxyHoles.toSorted((a, b) => b.logMass - a.logMass)]
  .slice(0, MAX_SPOTS)
  .map((b) => ({
    dir: unit(b.position),
    radius: 0.03 + 0.012 * Math.min(1, Math.max(0, (b.logMass - 9) / 2)),
    strength: 0.35 + 0.65 * Math.min(1, Math.max(0, (b.logMass - 8.5) / 2.5)),
  }))

// Gravitational-wave shells from black-hole encounters in clusters. A shell
// launched when the comoving event horizon is r keeps growing until it is r
// across, then freezes: conformal time runs out. Where it meets the crossover it
// becomes a ring in the next sky. Gurzadyan & Penrose (2013): radii up to ~15
// degrees, none above 20.
export type Shell = {
  center: [number, number, number]
  /** Final comoving radius in Mpc. */
  radius: number
  /** ln(a) at which it was launched. */
  lnAEmit: number
  /** Orbital axis of the pair that made it: the waves are strongest along it. */
  axis: [number, number, number]
}
export type RingFamily = { dir: [number, number, number]; radii: number[]; distance: number; shells: Shell[] }

export const MAX_RINGS = 24
export const ringFamilies: RingFamily[] = (() => {
  const candidates = web.clusters
    .map((c) => ({ c, d: Math.hypot(...c) }))
    .filter(({ d }) => d > 50)
    .sort((a, b) => Math.abs(a.d - 150) - Math.abs(b.d - 150))
    .slice(0, 6)
  const deg = Math.PI / 180
  return candidates.map(({ c, d }, f) => {
    const n = f === 0 ? 4 : rng.int(2, 4)
    const radii = Array.from({ length: n }, (_, k) => (4 + (11 * (k + rng.next() * 0.6)) / n) * deg)
    const shells = radii.map((theta) => {
      const radius = d * Math.sin(theta)
      return { center: c, radius, lnAEmit: lnAWhenHorizonIs(radius), axis: rng.direction() }
    })
    return { dir: unit(c), radii, distance: d, shells }
  })
})()

export const shells = ringFamilies.flatMap((f) => f.shells)

/** The Hawking point of the largest black hole (10^11 suns): the last to go. */
export const lastSpotDir = skySpots[0].dir

/** The family the camera frames in the new sky. */
export const heroDir = ringFamilies[0]?.dir ?? ([0, 0, 1] as [number, number, number])
