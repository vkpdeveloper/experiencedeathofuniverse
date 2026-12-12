import { spiralStructure, transmission } from '../../engine/universe/makeGalaxy'
import { lerp } from '../../engine/mapping'
import { createRng, deriveSeed, type Rng } from '../../engine/random'
import {
  EJECT_ETA,
  EJECT_FRACTION,
  LAST_STAR_ETA,
  lifetimeYears,
  log10EvaporationYears,
  mainSequenceTemperature,
  SINK_ETA,
} from './model'

// Every star of the Local Group as one point cloud. Each point carries its
// whole future: where it sits in its own galaxy, where it ends up in the
// merged elliptical, when it dies and what it leaves behind, when it is flung
// out of the galaxy or swallowed, and (for black holes) when it evaporates.
// The shader turns all of that into a picture for any moment in time.

// Shared with the star shader, which compares these as floats.
export const Kind = {
  Old: 0, // main sequence star from an old or intermediate population
  Young: 1, // hot young stars, replenished until star formation stops
  Gas: 2, // glowing star-forming gas (HII regions)
} as const

export const Remnant = {
  WhiteDwarf: 0, // after a red giant phase
  HeliumDwarf: 1, // red dwarf: brightens, turns blue, fades to a helium white dwarf
  NeutronStar: 2,
  BlackHole: 3,
  None: 4, // gas
} as const

export type GalaxySpec = {
  frame: number
  /** Galaxy whose disk this one's stars join first (the LMC joins the Milky Way). */
  host: number
  stars: number
  /** Disk scale length in Mpc. */
  scaleLength: number
  arms: number
  pitch: number
  bulgeFraction: number
  youngFraction: number
  /** Gyr window in which this galaxy's stars settle into the merged elliptical. */
  merge: [number, number]
  irregular?: boolean
}

// Disk scale lengths: Milky Way ~2.6 kpc, Andromeda ~5 kpc, M33 ~1.5 kpc, LMC ~1.4 kpc.
export const GALAXIES: GalaxySpec[] = [
  { frame: 0, host: 0, stars: 119_000, scaleLength: 0.0026, arms: 2, pitch: 16, bulgeFraction: 0.16, youngFraction: 0.32, merge: [4.2, 9.6] },
  { frame: 1, host: 1, stars: 92_000, scaleLength: 0.0045, arms: 2, pitch: 13, bulgeFraction: 0.24, youngFraction: 0.22, merge: [4.2, 9.6] },
  { frame: 2, host: 2, stars: 12_000, scaleLength: 0.0015, arms: 2, pitch: 24, bulgeFraction: 0.02, youngFraction: 0.42, merge: [11, 32] },
  { frame: 3, host: 0, stars: 7_000, scaleLength: 0.0013, arms: 1, pitch: 30, bulgeFraction: 0, youngFraction: 0.4, merge: [4.2, 9.6], irregular: true },
]

/** Stellar black holes we follow (they are the last lights before the central one). */
const BLACK_HOLES = 120
/**
 * Share of red dwarfs that belong to the last generation: born from the last
 * gas, long after today, so a thinning handful still shines up to 10^14 years.
 */
const LATE_FRACTION = 0.13
/** When the first of the last generation dies, and how steeply their numbers fall. */
const LATE_FROM_ETA = 13.0
const LATE_FALLOFF = 2.5
const LATE_UNTIL_ETA = 13.9
/**
 * The final handful go out one at a time between these decades, and all but
 * the very last are gone by the second, so the last is seen alone.
 */
const FAREWELLS = 14
const FAREWELL_ETA: [number, number] = [13.9, 13.962]
/**
 * Dead stars that collide and light a new star (brown dwarf mergers, eta 15-23,
 * Adams & Laughlin 1997). Only a few shine at any moment.
 */
const SPARKS = 260
export const SPARK_ETA: [number, number] = [15, 23]
/** Hernquist scale radius of the merged elliptical (effective radius ~1.8x this). */
const REMNANT_SCALE = 0.0042

export type LocalGroupCloud = {
  count: number
  local: Float32Array
  hostLocal: Float32Array
  remnant: Float32Array
  outward: Float32Array
  frame: Float32Array
  merge: Float32Array
  life: Float32Array
  fate: Float32Array
  late: Float32Array
}

function oldStarMass(rng: Rng, bulge: boolean) {
  // Weighted toward red dwarfs (most stars by number) but with enough Sun-like
  // stars to give the disk its real colour.
  const u = rng.next()
  if (u < 0.5) return 0.08 * (0.35 / 0.08) ** rng.next() // red dwarfs, log-uniform
  if (u < 0.74) return rng.range(0.35, 0.7)
  if (u < 0.92 || bulge) return rng.range(0.7, bulge ? 0.95 : 1.05)
  return rng.range(1.05, 1.7)
}

/** log10(t) of a time given in years, never below 1 year. */
const log = (years: number) => Math.log10(Math.max(years, 1))

export function makeLocalGroup(seed: number): LocalGroupCloud {
  const count = GALAXIES.reduce((n, g) => n + g.stars, 0)
  const cloud: LocalGroupCloud = {
    count,
    local: new Float32Array(count * 3),
    hostLocal: new Float32Array(count * 3),
    remnant: new Float32Array(count * 3),
    outward: new Float32Array(count * 3),
    frame: new Float32Array(count * 2),
    merge: new Float32Array(count * 2),
    life: new Float32Array(count * 4),
    fate: new Float32Array(count * 4),
    late: new Float32Array(count * 4),
  }
  const rng = createRng(deriveSeed(seed, 'heat-death-local-group'))
  const remnantAxes = [1, rng.range(0.7, 0.85), rng.range(0.8, 0.95)]
  let blackHolesLeft = BLACK_HOLES
  let i = 0
  const late: number[] = []

  for (const g of GALAXIES) {
    const tanPitch = Math.tan((g.pitch * Math.PI) / 180)
    const armPhase = rng.range(0, Math.PI * 2)
    const bar = rng.range(0.3, 0.9) * g.scaleLength
    const starSize = 0.028 * g.scaleLength

    for (let n = 0; n < g.stars; n++, i++) {
      let x: number
      let y: number
      let z: number
      let kind: number = Kind.Old
      let radius: number
      const bulge = rng.next() < g.bulgeFraction

      if (bulge) {
        const r = Math.abs(rng.normal()) * 0.35 * g.scaleLength
        const [dx, dy, dz] = rng.direction()
        x = dx * r + rng.normal() * bar * 0.35
        y = dy * r * 0.6
        z = dz * r * 0.8
        radius = r
      } else if (g.irregular) {
        // LMC-like: an off-centre bar inside a lopsided disk.
        const inBar = rng.next() < 0.4
        const r = inBar ? Math.abs(rng.normal()) * 0.5 * g.scaleLength : -g.scaleLength * Math.log(Math.max(1e-6, rng.next() * rng.next()))
        const theta = rng.range(0, Math.PI * 2)
        x = inBar ? rng.normal() * 1.4 * g.scaleLength : Math.cos(theta) * r + 0.6 * g.scaleLength
        z = inBar ? rng.normal() * 0.35 * g.scaleLength : Math.sin(theta) * r * 0.85
        y = rng.normal() * 0.08 * g.scaleLength
        radius = Math.hypot(x, z)
        kind = rng.next() < g.youngFraction ? Kind.Young : Kind.Old
      } else {
        // Exponential disk (Gamma(2) radius) with logarithmic spiral arms.
        const r = -g.scaleLength * Math.log(Math.max(1e-6, rng.next() * rng.next()))
        const young = rng.next() < g.youngFraction
        const arm = rng.int(0, g.arms)
        const spread = young ? 0.38 : 1.1
        const theta =
          armPhase +
          (arm * 2 * Math.PI) / g.arms +
          Math.log(Math.max(r, 0.05 * g.scaleLength) / g.scaleLength) / tanPitch +
          spiralStructure(r / g.scaleLength, armPhase + arm * 2.7) + rng.normal() * spread
        x = Math.cos(theta) * r
        z = Math.sin(theta) * r
        y = rng.normal() * (young ? 0.025 : 0.08) * g.scaleLength
        radius = r
        if (young) kind = Kind.Young
      }
      if (kind === Kind.Young && rng.next() < 0.035) kind = Kind.Gas

      cloud.local.set([x, y, z], i * 3)
      cloud.frame.set([g.frame, g.host], i * 2)

      // Satellite stars spread into their host's halo once they merge.
      if (g.host !== g.frame) {
        const [dx, dy, dz] = rng.direction()
        const r = rng.range(0.004, 0.013)
        cloud.hostLocal.set([dx * r, dy * r * 0.5, dz * r], i * 3)
      } else {
        cloud.hostLocal.set([x, y, z], i * 3)
      }

      // Place in the merged elliptical: Hernquist profile, inner stars stay inner.
      // Hernquist enclosed mass M(<r)/M = (r / (r + a))^2, so r = a s / (1 - s) with s = sqrt(u).
      let u = (radius / (g.scaleLength * 6)) * 0.6 + rng.next() * 0.3
      if (u > 0.8) u = rng.next() * 0.8 // keep the halo inside ~35 kpc without a hard edge
      const s = Math.sqrt(u)
      const rr = (REMNANT_SCALE * s) / (1 - s)
      const [ex, ey, ez] = rng.direction()
      const rem = [ex * rr * remnantAxes[0], ey * rr * remnantAxes[1], ez * rr * remnantAxes[2]]
      cloud.remnant.set(rem, i * 3)

      const jitter = rng.next()
      const [m0, m1] = g.merge
      const start = m0 + (m1 - m0) * 0.55 * jitter
      cloud.merge.set([start, start + (m1 - m0) * rng.range(0.3, 0.45)], i * 2)

      // ---- life and death (times are log10 years from now)
      let etaDeath: number
      let etaSecond: number
      let temperature: number
      let brightness: number
      let remnant: number
      let supernova = 0

      let born = 0
      if (kind === Kind.Old) {
        let mass = oldStarMass(rng, bulge)
        let tau = lifetimeYears(mass)
        const maxAge = bulge ? rng.range(10e9, 12e9) : rng.range(0, 10e9)
        const age = maxAge < tau ? maxAge : rng.next() * tau
        let left = tau - age
        if (mass < 0.35 && rng.next() < LATE_FRACTION) {
          // Last generation: pick when it dies (ever fewer as the gas runs out),
          // then count back one lifetime of a very small star to its birth.
          mass = rng.range(0.08, 0.13)
          const v = 1 - rng.next() ** (1 / LATE_FALLOFF)
          left = 10 ** (LATE_FROM_ETA + (LATE_UNTIL_ETA - LATE_FROM_ETA) * v)
          tau = Math.min(lifetimeYears(mass), 0.9 * left)
          born = log(left - tau)
          late.push(i)
        }
        etaDeath = log(left)
        temperature = mainSequenceTemperature(mass) * rng.range(0.97, 1.03)
        // Display brightness ~ L^0.35 (L ~ M^4, or 0.23 M^2.3 below 0.43 Msun):
        // a compressed scale so red dwarfs show, as in a long exposure.
        const lum = mass > 0.43 ? mass ** 4 : 0.23 * mass ** 2.3
        brightness = (bulge ? 0.8 : 0.55) * lum ** 0.35 * rng.range(0.7, 1.2)
        if (mass < 0.35) {
          // Fully convective red dwarf: no giant phase. It heats up over the
          // last ~30% of its life (Laughlin, Bodenheimer & Adams 1997).
          remnant = Remnant.HeliumDwarf
          etaSecond = log(left - 0.3 * tau)
        } else {
          // Red giant for ~10% of the main-sequence lifetime, then a white dwarf.
          remnant = Remnant.WhiteDwarf
          etaSecond = log(left + 0.1 * tau)
        }
      } else {
        // The young population lives as long as star formation goes on. Most
        // gas is used up in the merger's starburst; a trickle continues until
        // eta ~12-12.5 (Adams & Laughlin: gas exhausted at eta 12-14).
        const quench = rng.next() < 0.8 ? log(rng.range(6e9, 1.4e10)) : rng.range(10.2, 12.4)
        etaDeath = g.frame === 2 && quench < 10.8 ? quench + 0.6 : quench
        etaSecond = etaDeath
        temperature = kind === Kind.Gas ? 0 : 10 ** rng.range(3.9, 4.45)
        brightness = kind === Kind.Gas ? rng.range(0.5, 1.1) : rng.range(0.8, 2.0)
        remnant = kind === Kind.Gas ? Remnant.None : rng.next() < 0.7 ? Remnant.WhiteDwarf : Remnant.NeutronStar
        if (kind === Kind.Young && blackHolesLeft > 0 && g.frame < 2 && rng.next() < 0.004) {
          remnant = Remnant.BlackHole
          blackHolesLeft--
        }
        // A few supernovae sparkle while the young population still exists.
        if (kind === Kind.Young && rng.next() < 0.007) supernova = rng.range(8.2, Math.min(etaDeath, 10.4))
      }
      if (!bulge) brightness *= transmission(x / g.scaleLength, z / g.scaleLength)
      cloud.life.set([etaDeath, etaSecond, temperature, brightness], i * 4)
      // fate.z is a moment in the star's story: its supernova (young stars) or its late birth.
      cloud.fate.set([kind, remnant, supernova || born, starSize * (kind === Kind.Gas ? rng.range(1.2, 2.2) : rng.range(0.7, 1.5))], i * 4)

      // ---- after the stars: evaporation, mass segregation, swallowing, evaporation
      const rand = rng.next()
      if (remnant === Remnant.BlackHole) {
        // Heavy remnants sink to the core while light ones are flung out.
        const scale = rng.range(0.03, 0.12)
        cloud.outward.set([rem[0] * (scale - 1), rem[1] * (scale - 1), rem[2] * (scale - 1)], i * 3)
        const mass = 5 + 55 * rng.next() ** 2.5
        cloud.late.set([16.8, 0, log10EvaporationYears(mass), rand], i * 4)
      } else if (remnant !== Remnant.None && rng.next() < EJECT_FRACTION) {
        const len = Math.hypot(rem[0], rem[1], rem[2]) || 1
        const dist = rng.range(0.04, 0.22)
        const [jx, jy, jz] = rng.direction()
        cloud.outward.set([(rem[0] / len + jx * 0.5) * dist, (rem[1] / len + jy * 0.5) * dist, (rem[2] / len + jz * 0.5) * dist], i * 3)
        cloud.late.set([rng.range(EJECT_ETA[0], EJECT_ETA[1]), 0, 0, rand], i * 4)
      } else {
        cloud.late.set([0, rng.range(SINK_ETA[0], SINK_ETA[1]), 0, rand], i * 4)
      }
    }
  }

  // The final handful, and the very last star at 10^14 years: the smallest
  // kind (0.08 solar masses), each living its ~10^13 years. Chosen near the
  // middle of the galaxy so they are on screen when they go.
  const radius = (n: number) => Math.hypot(cloud.remnant[n * 3], cloud.remnant[n * 3 + 1], cloud.remnant[n * 3 + 2])
  const central = late.filter((n) => radius(n) > 0.0012 && radius(n) < 0.0045)
  const tau = lifetimeYears(0.08)
  const smallest = (n: number, etaDeath: number) => {
    const years = 10 ** etaDeath
    cloud.life.set([etaDeath, log(years - 0.3 * tau), mainSequenceTemperature(0.08), 0.05], n * 4)
    cloud.fate[n * 4 + 2] = log(years - tau)
  }
  central.slice(0, FAREWELLS).forEach((n, k) => {
    smallest(n, lerp(FAREWELL_ETA[0], FAREWELL_ETA[1], ((k + 1) / FAREWELLS) ** 0.8))
  })
  smallest(central[FAREWELLS] ?? late[0], LAST_STAR_ETA)

  // Sparks: a few dead stars near the crowded middle collide and burn again.
  const dead: number[] = []
  for (let n = 0; n < count; n++) {
    const quiet = cloud.fate[n * 4] === Kind.Old && cloud.fate[n * 4 + 2] === 0
    if (quiet && cloud.fate[n * 4 + 1] !== Remnant.BlackHole && radius(n) < 0.009) dead.push(n)
  }
  for (let k = 0; k < SPARKS && dead.length; k++) {
    const n = dead.splice(rng.int(0, dead.length), 1)[0]
    // Collisions need crowding, so they thin out as the galaxy empties.
    cloud.fate[n * 4 + 2] = SPARK_ETA[0] + (SPARK_ETA[1] - SPARK_ETA[0]) * rng.next() ** 2.2
  }
  return cloud
}

let cached: { seed: number; cloud: LocalGroupCloud } | undefined

/** The cloud for this visit, built once and shared by the scene and the soundtrack. */
export function localGroupFor(seed: number) {
  if (cached?.seed !== seed) cached = { seed, cloud: makeLocalGroup(seed) }
  return cached.cloud
}

/** log10(years) at which each spark lights, ascending. */
export function sparkEtas(cloud: LocalGroupCloud) {
  const etas: number[] = []
  for (let i = 0; i < cloud.count; i++) {
    const moment = cloud.fate[i * 4 + 2]
    if (cloud.fate[i * 4] === Kind.Old && moment >= SPARK_ETA[0]) etas.push(moment)
  }
  return etas.sort((a, b) => a - b)
}

/** log10(years) at which the last few stars die, ascending (the final entry is the very last star). */
export function lastStarDeaths(cloud: LocalGroupCloud, howMany: number) {
  const etas: number[] = []
  for (let i = 0; i < cloud.count; i++) {
    const born = cloud.fate[i * 4 + 2]
    if (cloud.fate[i * 4] === Kind.Old && born > 0 && born < SPARK_ETA[0]) etas.push(cloud.life[i * 4])
  }
  return etas.sort((a, b) => a - b).slice(-howMany)
}

/** log10(years) at which each stellar black hole evaporates, ascending. */
export function blackHoleEtas(cloud: LocalGroupCloud) {
  const etas: number[] = []
  for (let i = 0; i < cloud.count; i++) {
    if (cloud.fate[i * 4 + 1] === Remnant.BlackHole) etas.push(cloud.late[i * 4 + 2])
  }
  return etas.sort((a, b) => a - b)
}
