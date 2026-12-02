import { BufferAttribute, BufferGeometry } from 'three'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { createRng, deriveSeed, type Rng } from '../../engine/random'
import { makeSpiralGalaxy } from '../../engine/universe/makeGalaxy'
import { BRAIN, log10EvaporationYears, P, progressAtLog10Years, STAR } from './physics'

type Vec3 = [number, number, number]
type Times = [number, number, number, number]

const add3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scale3 = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k]
const randomVector = (rng: Rng, min: number, max: number) => scale3(rng.direction(), rng.range(min, max))
const shift = (t: Times, dt: number): Times => [t[0] + dt, t[1] + dt, t[2] + dt, t[3] + dt]

/** Collects particles for the fluctuation shader, then builds one geometry. */
function cloudBuilder() {
  const positions: number[] = []
  const colors: number[] = []
  const sizes: number[] = []
  const from: number[] = []
  const to: number[] = []
  const times: number[] = []
  return {
    add(position: Vec3, color: Vec3, size: number, fromOffset: Vec3, toOffset: Vec3, t: Times) {
      positions.push(...position)
      colors.push(...color)
      sizes.push(size)
      from.push(...fromOffset)
      to.push(...toOffset)
      times.push(...t)
    },
    build() {
      const g = new BufferGeometry()
      g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
      g.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3))
      g.setAttribute('size', new BufferAttribute(new Float32Array(sizes), 1))
      g.setAttribute('aFrom', new BufferAttribute(new Float32Array(from), 3))
      g.setAttribute('aTo', new BufferAttribute(new Float32Array(to), 3))
      g.setAttribute('aTimes', new BufferAttribute(new Float32Array(times), 4))
      return g
    },
  }
}

const tint = (temperature: number, k: number): Vec3 => scale3(blackbodyRgb(temperature), k)

// Main-sequence scalings: L ~ M^3.5 and R ~ M^0.8 give T ~ M^0.475, and the
// hydrogen-burning lifetime is ~1e10 yr (M / Msun)^-2.5. The smallest red
// dwarfs (0.08 Msun) last ~1e13 yr (Laughlin, Bodenheimer & Adams 1997).
const massFromTemperature = (t: number) => (t / 5772) ** (1 / 0.475)
function log10Lifetime(mass: number) {
  if (mass >= 0.35) return 10 - 2.5 * Math.log10(mass)
  const k = (Math.log10(mass) - Math.log10(0.08)) / (Math.log10(0.35) - Math.log10(0.08))
  return 13 + (10 - 2.5 * Math.log10(0.35) - 13) * Math.max(0, k)
}

/** Blue-to-red ratio of a blackbody, inverted by table lookup to recover the temperature. */
const ratioTable = Array.from({ length: 160 }, (_, i) => {
  const t = 10 ** (3.35 + (1.3 * i) / 159)
  const [r, , b] = blackbodyRgb(t)
  return { t, ratio: b / r }
})
function temperatureFromColor(r: number, b: number) {
  const ratio = b / Math.max(r, 1e-6)
  const hit = ratioTable.find((e) => e.ratio >= ratio)
  return hit?.t ?? ratioTable[ratioTable.length - 1].t
}

/** The starting galaxy, plus per-star lifetimes and where its matter scatters to. */
export function makeHomeGalaxy(seed: number) {
  const rng = createRng(deriveSeed(seed, 'bb-home'))
  const cloud = makeSpiralGalaxy({
    seed: deriveSeed(seed, 'bb-galaxy'),
    stars: 110_000,
    scaleLength: 0.004,
    arms: rng.pick([2, 2, 3, 4]),
    pitch: rng.range(10, 20),
    bulgeFraction: rng.range(0.12, 0.24),
  })
  const life = new Float32Array(cloud.count)
  const seeds = new Float32Array(cloud.count)
  const scatter = new Float32Array(cloud.count * 3)

  for (let i = 0; i < cloud.count; i++) {
    const o = i * 3
    const kind = cloud.kinds[i]
    if (kind === 2) {
      // HII regions are lit by O and B stars that live a few million years.
      life[i] = rng.range(6.2, 7.2)
    } else if (kind === 0 && rng.next() < 0.3) {
      // Red dwarfs: most stars by number, a sliver of the light, the last to go.
      const t = rng.range(2700, 3300)
      const mass = 0.08 + ((t - 2700) / 600) * 0.22
      const [r, g, b] = tint(t, rng.range(0.12, 0.3))
      cloud.colors.set([r, g, b], o)
      life[i] = log10Lifetime(mass) + Math.log10(rng.range(0.9, 1))
    } else {
      const t = temperatureFromColor(cloud.colors[o], cloud.colors[o + 2])
      // Already part-way through life: remaining = lifetime x random fraction.
      life[i] = log10Lifetime(massFromTemperature(t)) + Math.log10(rng.range(kind === 1 ? 0.05 : 0.3, 1))
    }
    seeds[i] = rng.next()
    const [dx, dy, dz] = rng.direction()
    const r = 0.008 + 0.032 * rng.next() ** 0.7
    scatter.set([dx * r, dy * r * 0.6, dz * r], o)
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(cloud.positions, 3))
  geometry.setAttribute('color', new BufferAttribute(cloud.colors, 3))
  geometry.setAttribute('size', new BufferAttribute(cloud.sizes, 1))
  geometry.setAttribute('aLife', new BufferAttribute(life, 1))
  geometry.setAttribute('aSeed', new BufferAttribute(seeds, 1))
  geometry.setAttribute('aScatter', new BufferAttribute(scatter, 3))
  return geometry
}

/** 1s-orbital electron cloud: radial density r^2 e^(-2r/a0), i.e. r ~ Gamma(3, a0/2). */
function electronCloud(rng: Rng, a0: number) {
  const r = -(a0 / 2) * Math.log(Math.max(1e-9, rng.next() * rng.next() * rng.next()))
  return randomVector(rng, r, r)
}

/**
 * When the leftover black holes finish evaporating (timeline progress), in
 * order of mass: stellar ones first, then rarer heavy ones, and last the
 * galaxy's central hole (~4e6 Msun, like Sgr A*). Shared with the sound.
 */
export function blackHoleFlashes(seed: number) {
  const rng = createRng(deriveSeed(seed, 'bb-holes'))
  const masses = [
    ...Array.from({ length: 12 }, () => 10 ** rng.range(0.5, 1.6)),
    ...Array.from({ length: 5 }, () => 10 ** rng.range(2, 4.5)),
  ]
  return {
    holes: masses.map((m) => progressAtLog10Years(log10EvaporationYears(m))).sort((a, b) => a - b),
    last: progressAtLog10Years(log10EvaporationYears(4.3e6)),
  }
}

/**
 * When each electron-positron pair appears and annihilates. Shared with the
 * sound. None while the brain lives and dies: that stretch is its alone.
 */
export function pairTimes(seed: number) {
  const rng = createRng(deriveSeed(seed, 'bb-pairs'))
  const starts: number[] = []
  for (let t = P.pairs - 0.004; t < P.atoms; t += rng.range(0.0035, 0.006)) starts.push(t)
  for (let i = 0; i < 10; i++) starts.push(rng.range(P.atoms, BRAIN.formed - 0.02))
  for (let i = 0; i < 14; i++) starts.push(rng.range(P.outnumber + 0.02, P.recurrence - 0.015))
  return starts.sort((a, b) => a - b).map((start) => ({ start, end: start + rng.range(0.006, 0.01) }))
}

/** When each small thing has finished forming: two atoms, a molecule, water, a dust grain. Shared with the sound. */
export const FORMED = [P.atoms + 0.014, P.atoms + 0.026, P.atoms + 0.036, P.atoms + 0.048, P.dust + 0.014] as const

/**
 * Small fluctuations: electron-positron pairs that blink in and annihilate,
 * then atoms, molecules and a dust grain, plus the last black hole's final
 * flash at the end of heat death.
 */
export function makeSmallFluctuations(seed: number) {
  const rng = createRng(deriveSeed(seed, 'bb-small'))
  const cloud = cloudBuilder()
  const electron = tint(14000, 1.6)
  const positron = tint(3600, 1.6)

  // Black holes in the scattered remains each end in a burst hotter than 1e9 K.
  const { holes, last } = blackHoleFlashes(seed)
  for (const t of holes) {
    cloud.add(randomVector(rng, 0.008, 0.05), tint(1e9, 3), 0.0016, [0, 0, 0], [0, 0, 0], [t - 0.0025, t - 0.0002, t, t + 0.003])
  }
  cloud.add([0, 0, 0], tint(1e9, 5), 0.003, [0, 0, 0], [0, 0, 0], [last - 0.005, last - 0.0004, last, last + 0.0045])
  // Its last light: a shell of radiation racing outward into the empty horizon.
  for (let i = 0; i < 2500; i++) {
    const out = scale3(rng.direction(), rng.range(0.045, 0.055))
    cloud.add([0, 0, 0], tint(rng.range(8000, 30000), 0.35), 0.0005, [0, 0, 0], out, [last - 0.0004, last, last + 0.0004, last + rng.range(0.04, 0.05)])
  }

  // Pairs blink out of the bath, fall back together and annihilate into two
  // gamma rays flying apart. Shown thousands of times larger than life.
  for (const { start: t0, end } of pairTimes(seed)) {
    const busy = t0 >= P.atoms
    const center = randomVector(rng, busy ? 0.015 : 0, busy ? 0.05 : 0.011)
    const axis = rng.direction()
    const sep = rng.range(0.003, 0.0065)
    const dur = end - t0
    const times: Times = [t0, t0 + dur * 0.35, t0 + dur * 0.55, t0 + dur]
    for (const side of [1, -1]) {
      for (let k = 0; k < 6; k++) {
        const offset = scale3(axis, side * sep)
        const head = k === 0
        const color = scale3(side > 0 ? electron : positron, head ? 1 : 0.35 * (1 - k / 6))
        cloud.add(add3(center, offset), color, head ? 0.0014 : 0.0007, scale3(offset, -1), scale3(offset, -1), shift(times, k * dur * 0.035))
      }
    }
    // Annihilation: the pair meets and vanishes in a brief flash.
    cloud.add(center, tint(9000, 2.2), 0.003, [0, 0, 0], [0, 0, 0], [end - dur * 0.1, end, end, end + dur * 0.15])
    const gamma = scale3(rng.direction(), 0.03)
    for (const side of [1, -1]) {
      const path = scale3(gamma, side)
      cloud.add(add3(center, path), tint(30000, 1.6), 0.0006, scale3(path, -1), [0, 0, 0], [end - 0.0003, end + 0.005, end + 0.005, end + 0.0065])
    }
  }

  const a0 = 0.0007
  const nucleus = tint(4800, 2.4)
  const orbital = tint(16000, 0.13)
  const assemble = (center: Vec3, t: Times, parts: { at: Vec3; electrons: number; spread: number }[]) => {
    for (const part of parts) {
      const at = add3(center, part.at)
      cloud.add(at, nucleus, 0.00035, randomVector(rng, 0.006, 0.014), randomVector(rng, 0.008, 0.02), t)
      for (let i = 0; i < part.electrons; i++) {
        const jitter = rng.range(-0.002, 0.002)
        cloud.add(
          add3(at, electronCloud(rng, a0 * part.spread)),
          orbital,
          0.00018,
          randomVector(rng, 0.004, 0.014),
          randomVector(rng, 0.006, 0.02),
          shift(t, jitter),
        )
      }
    }
  }
  const spot = () => randomVector(rng, 0.002, 0.011)
  // Hydrogen atoms: one proton, one electron cloud.
  const lifeFrom = (formed: number, hold = 0.016): Times => [formed - 0.012, formed, formed + hold, formed + hold + 0.013]
  assemble(spot(), lifeFrom(FORMED[0]), [{ at: [0, 0, 0], electrons: 1400, spread: 1 }])
  assemble(spot(), lifeFrom(FORMED[1]), [{ at: [0, 0, 0], electrons: 1400, spread: 1 }])
  // H2: nuclei 1.4 Bohr radii apart.
  assemble(spot(), lifeFrom(FORMED[2]), [
    { at: [-0.7 * a0, 0, 0], electrons: 700, spread: 1.1 },
    { at: [0.7 * a0, 0, 0], electrons: 700, spread: 1.1 },
  ])
  // Water: O-H bonds of 1.81 Bohr radii at 104.5 degrees.
  const bond = 1.81 * a0
  const half = (104.5 / 2) * (Math.PI / 180)
  assemble(spot(), lifeFrom(FORMED[3]), [
    { at: [0, 0, 0], electrons: 1400, spread: 1.3 },
    { at: [Math.sin(half) * bond, -Math.cos(half) * bond, 0], electrons: 350, spread: 0.9 },
    { at: [-Math.sin(half) * bond, -Math.cos(half) * bond, 0], electrons: 350, spread: 0.9 },
  ])
  // A dust grain: a lumpy clump of many atoms.
  const grain = add3(spot(), [0, 0.002, 0])
  const lumps = Array.from({ length: 7 }, () => randomVector(rng, 0, 0.0018))
  const dustTimes = lifeFrom(FORMED[4], 0.02)
  for (let i = 0; i < 2600; i++) {
    const lump = rng.pick(lumps)
    const p = add3(add3(grain, lump), randomVector(rng, 0, 0.0011 * rng.next() ** 0.5))
    cloud.add(p, tint(rng.range(2400, 3600), rng.range(0.25, 0.5)), 0.00022, randomVector(rng, 0.006, 0.016), randomVector(rng, 0.008, 0.02), shift(dustTimes, rng.range(-0.003, 0.003)))
  }

  return cloud.build()
}

/** Timeline progress at which a smoothstep(from, to) sweep reaches `level`. */
function sweepAt(from: number, to: number, level: number) {
  const x = Math.min(1, Math.max(0, level))
  return from + (to - from) * (0.5 - Math.sin(Math.asin(1 - 2 * x) / 3))
}

/**
 * The brain's matter in flight: sparks that fall in from all around and land
 * on its surface just as that patch of surface forms, then lift off again as
 * cold dust when it crumbles. Timings mirror the brain shader's sweeps.
 */
export function makeBrainDust(seed: number, brain: BufferGeometry, count = 26000) {
  const rng = createRng(deriveSeed(seed, 'bb-dust'))
  const cloud = cloudBuilder()
  const position = brain.getAttribute('position')
  const normal = brain.getAttribute('normal')
  const order = brain.getAttribute('aOrder')
  const spark = blackbodyRgb(11000)
  for (let i = 0; i < count; i++) {
    const v = rng.int(0, position.count)
    // Just above the surface, so the dust isn't buried in it.
    const lift = 0.00006
    const at: Vec3 = [
      position.getX(v) + normal.getX(v) * lift,
      position.getY(v) + normal.getY(v) * lift,
      position.getZ(v) + normal.getZ(v) * lift,
    ]
    const land = sweepAt(BRAIN.start + 0.006, BRAIN.formed - 0.004, (order.getX(v) * 0.8 + 0.1 + 0.15) / 1.3)
    const leave = sweepAt(BRAIN.cut + 0.008, BRAIN.end, (order.getY(v) * 0.75 + 0.125 + 0.15) / 1.3)
    const times: Times = [Math.max(BRAIN.start, land - rng.range(0.016, 0.03)), land, leave, leave + rng.range(0.03, 0.05)]
    cloud.add(at, scale3(spark, rng.range(0.25, 0.6)), 0.00008, randomVector(rng, 0.006, 0.03), randomVector(rng, 0.004, 0.02), times)
  }
  return cloud.build()
}

/**
 * The other brains near enough to see: where each is, how it is turned, and
 * `life` = (when it starts, how many times faster than the first it lives, a
 * random seed). Few at first, then more and more. Shared with the sound.
 */
export function otherBrains(seed: number, count = 26) {
  const rng = createRng(deriveSeed(seed, 'bb-others'))
  const span = BRAIN.end - BRAIN.start
  return Array.from({ length: count }, (_, i) => {
    const rate = rng.range(2.6, 3.6)
    // Starts bunch up toward the end of the chapter: the crowd keeps growing.
    const k = (i / (count - 1)) ** 0.6
    const start = P.outnumber - 0.012 + k * (P.star - 0.012 - span / rate - (P.outnumber - 0.012))
    const r = i === 0 ? 0.035 : rng.range(0.045, 0.22)
    return {
      position: scale3(rng.direction(), r),
      rotation: [rng.range(-0.6, 0.6), rng.range(0, Math.PI * 2), rng.range(-0.5, 0.5)] as Vec3,
      scale: rng.range(0.8, 1.15),
      life: [start, rate, rng.next()] as Vec3,
      /** When this one stops, in timeline progress. */
      cut: start + (BRAIN.cut - BRAIN.start) / rate,
    }
  })
}

/** Brains too far away to be more than points, out to hundreds of brain-lengths. */
export function makeCrowd(seed: number, count = 14000) {
  const rng = createRng(deriveSeed(seed, 'bb-crowd'))
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const sizes = new Float32Array(count)
  const seeds = new Float32Array(count * 2)
  for (let i = 0; i < count; i++) {
    // Nearer than this they are drawn as whole brains instead.
    const r = 0.45 + 6 * rng.next() ** 1.7
    positions.set(randomVector(rng, r, r), i * 3)
    const k = rng.range(0.5, 1.2)
    colors.set([k, k, k], i * 3)
    // About as wide as the glow of one brain.
    sizes[i] = rng.range(0.008, 0.012)
    seeds.set([rng.next(), rng.next()], i * 2)
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(positions, 3))
  g.setAttribute('color', new BufferAttribute(colors, 3))
  g.setAttribute('size', new BufferAttribute(sizes, 1))
  g.setAttribute('aSeed', new BufferAttribute(seeds, 2))
  return g
}

/** Radius of the star's surface in scene units. */
export const STAR_RADIUS = 0.0042

/**
 * A Sun-like star (5772 K): `gas` falls together onto the surface and later
 * blows away; `glow` is its light in the space around it while it shines.
 */
export function makeStar(seed: number) {
  const rng = createRng(deriveSeed(seed, 'bb-star'))
  const gas = cloudBuilder()
  const times: Times = [STAR.start - 0.006, STAR.lit, STAR.fade, STAR.end + 0.008]
  for (let i = 0; i < 12000; i++) {
    const r = STAR_RADIUS * (1 + 0.04 * rng.next())
    // Cool gas glows red as it falls; it is the star's own colour by the time it lands.
    const color = tint(rng.range(2600, 5772), 0.07)
    gas.add(randomVector(rng, r, r), color, 0.0007, randomVector(rng, 0.02, 0.07), randomVector(rng, 0.03, 0.08), shift(times, rng.range(-0.004, 0.004)))
  }
  const glow = cloudBuilder()
  const lit: Times = [STAR.lit - 0.004, STAR.lit + 0.004, STAR.fade, STAR.fade + 0.01]
  glow.add([0, 0, 0], tint(5772, 0.4), 0.03, [0, 0, 0], [0, 0, 0], lit)
  glow.add([0, 0, 0], tint(5772, 0.12), 0.07, [0, 0, 0], [0, 0, 0], lit)
  return { gas: gas.build(), glow: glow.build() }
}

/** The thermal bath: points that blink briefly at random. */
export function makeFlickerField(seed: number, count = 9000) {
  const rng = createRng(deriveSeed(seed, 'bb-flicker'))
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const sizes = new Float32Array(count)
  const seeds = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const r = 0.3 * Math.cbrt(rng.next())
    positions.set(randomVector(rng, r, r), i * 3)
    colors.set(tint(rng.range(5000, 20000), rng.range(0.5, 1.4)), i * 3)
    sizes[i] = rng.range(0.00015, 0.0004)
    seeds[i] = rng.next()
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(positions, 3))
  g.setAttribute('color', new BufferAttribute(colors, 3))
  g.setAttribute('size', new BufferAttribute(sizes, 1))
  g.setAttribute('aSeed', new BufferAttribute(seeds, 1))
  return g
}
