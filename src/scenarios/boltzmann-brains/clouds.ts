import { BufferAttribute, BufferGeometry } from 'three'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { createRng, deriveSeed, type Rng } from '../../engine/random'
import { makeSpiralGalaxy } from '../../engine/universe/makeGalaxy'
import { BRAIN, log10EvaporationYears, P, progressAtLog10Years } from './physics'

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
  const seeds: number[] = []
  const normals: number[] = []
  return {
    /** `normal` (optional) marks a surface point; the shader dims it when facing away. */
    add(position: Vec3, color: Vec3, size: number, fromOffset: Vec3, toOffset: Vec3, t: Times, seed: number, normal: Vec3 = [0, 0, 0]) {
      normals.push(...normal)
      positions.push(...position)
      colors.push(...color)
      sizes.push(size)
      from.push(...fromOffset)
      to.push(...toOffset)
      times.push(...t)
      seeds.push(seed)
    },
    build() {
      const g = new BufferGeometry()
      g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
      g.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3))
      g.setAttribute('size', new BufferAttribute(new Float32Array(sizes), 1))
      g.setAttribute('aFrom', new BufferAttribute(new Float32Array(from), 3))
      g.setAttribute('aTo', new BufferAttribute(new Float32Array(to), 3))
      g.setAttribute('aTimes', new BufferAttribute(new Float32Array(times), 4))
      g.setAttribute('aSeed', new BufferAttribute(new Float32Array(seeds), 1))
      g.setAttribute('aNormal', new BufferAttribute(new Float32Array(normals), 3))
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

/** When each electron-positron pair appears and annihilates. Shared with the sound. */
export function pairTimes(seed: number) {
  const rng = createRng(deriveSeed(seed, 'bb-pairs'))
  const starts: number[] = []
  for (let t = P.pairs - 0.004; t < P.atoms; t += rng.range(0.0035, 0.006)) starts.push(t)
  for (let i = 0; i < 30; i++) starts.push(rng.range(P.atoms, P.recurrence - 0.015))
  return starts.sort((a, b) => a - b).map((start) => ({ start, end: start + rng.range(0.006, 0.01) }))
}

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
    cloud.add(randomVector(rng, 0.008, 0.05), tint(1e9, 3), 0.0016, [0, 0, 0], [0, 0, 0], [t - 0.0025, t - 0.0002, t, t + 0.003], rng.next())
  }
  cloud.add([0, 0, 0], tint(1e9, 5), 0.003, [0, 0, 0], [0, 0, 0], [last - 0.005, last - 0.0004, last, last + 0.0045], 0.5)
  // Its last light: a shell of radiation racing outward into the empty horizon.
  for (let i = 0; i < 2500; i++) {
    const out = scale3(rng.direction(), rng.range(0.045, 0.055))
    cloud.add([0, 0, 0], tint(rng.range(8000, 30000), 0.35), 0.0005, [0, 0, 0], out, [last - 0.0004, last, last + 0.0004, last + rng.range(0.04, 0.05)], rng.next())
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
        cloud.add(add3(center, offset), color, head ? 0.0014 : 0.0007, scale3(offset, -1), scale3(offset, -1), shift(times, k * dur * 0.035), rng.next())
      }
    }
    // Annihilation: the pair meets and vanishes in a brief flash.
    cloud.add(center, tint(9000, 2.2), 0.003, [0, 0, 0], [0, 0, 0], [end - dur * 0.1, end, end, end + dur * 0.15], rng.next())
    const gamma = scale3(rng.direction(), 0.03)
    for (const side of [1, -1]) {
      const path = scale3(gamma, side)
      cloud.add(add3(center, path), tint(30000, 1.6), 0.0006, scale3(path, -1), [0, 0, 0], [end - 0.0003, end + 0.005, end + 0.005, end + 0.0065], rng.next())
    }
  }

  const a0 = 0.0007
  const nucleus = tint(4800, 2.4)
  const orbital = tint(16000, 0.13)
  const assemble = (center: Vec3, t: Times, parts: { at: Vec3; electrons: number; spread: number }[]) => {
    for (const part of parts) {
      const at = add3(center, part.at)
      cloud.add(at, nucleus, 0.00035, randomVector(rng, 0.006, 0.014), randomVector(rng, 0.008, 0.02), t, rng.next())
      for (let i = 0; i < part.electrons; i++) {
        const jitter = rng.range(-0.002, 0.002)
        cloud.add(
          add3(at, electronCloud(rng, a0 * part.spread)),
          orbital,
          0.00018,
          randomVector(rng, 0.004, 0.014),
          randomVector(rng, 0.006, 0.02),
          shift(t, jitter),
          rng.next(),
        )
      }
    }
  }
  const spot = () => randomVector(rng, 0.002, 0.011)
  // Hydrogen atoms: one proton, one electron cloud.
  assemble(spot(), [0.403, 0.418, 0.438, 0.452], [{ at: [0, 0, 0], electrons: 1400, spread: 1 }])
  assemble(spot(), [0.418, 0.433, 0.452, 0.466], [{ at: [0, 0, 0], electrons: 1400, spread: 1 }])
  // H2: nuclei 1.4 Bohr radii apart.
  assemble(spot(), [0.435, 0.45, 0.47, 0.485], [
    { at: [-0.7 * a0, 0, 0], electrons: 700, spread: 1.1 },
    { at: [0.7 * a0, 0, 0], electrons: 700, spread: 1.1 },
  ])
  // Water: O-H bonds of 1.81 Bohr radii at 104.5 degrees.
  const bond = 1.81 * a0
  const half = (104.5 / 2) * (Math.PI / 180)
  assemble(spot(), [0.452, 0.467, 0.487, 0.502], [
    { at: [0, 0, 0], electrons: 1400, spread: 1.3 },
    { at: [Math.sin(half) * bond, -Math.cos(half) * bond, 0], electrons: 350, spread: 0.9 },
    { at: [-Math.sin(half) * bond, -Math.cos(half) * bond, 0], electrons: 350, spread: 0.9 },
  ])
  // A dust grain: a lumpy clump of many atoms.
  const grain = add3(spot(), [0, 0.002, 0])
  const lumps = Array.from({ length: 7 }, () => randomVector(rng, 0, 0.0018))
  const dustTimes: Times = [0.47, 0.487, 0.505, 0.526]
  for (let i = 0; i < 2600; i++) {
    const lump = rng.pick(lumps)
    const p = add3(add3(grain, lump), randomVector(rng, 0, 0.0011 * rng.next() ** 0.5))
    cloud.add(p, tint(rng.range(2400, 3600), rng.range(0.25, 0.5)), 0.00022, randomVector(rng, 0.006, 0.016), randomVector(rng, 0.008, 0.02), shift(dustTimes, rng.range(-0.003, 0.003)), rng.next())
  }

  return cloud.build()
}

/**
 * A human-sized brain as a ghostly cloud: two folded hemispheres, cerebellum
 * and brainstem. Scene units: about 0.016 long. Points concentrate in the
 * cortex; grooves (sulci) are dimmer than ridges (gyri).
 */
export function makeBrain(seed: number) {
  const rng = createRng(deriveSeed(seed, 'bb-brain'))
  const cloud = cloudBuilder()
  const ghost = blackbodyRgb(9500)
  const t0: Times = [BRAIN.start, BRAIN.formed, BRAIN.thinkEnd, BRAIN.end]
  const timesFor = (): Times => {
    const early = rng.next()
    const late = rng.next()
    return [t0[0] + early * 0.014, t0[1] - (1 - early) * 0.006, t0[2] + late * 0.01, t0[3] - (1 - late) * 0.008]
  }
  const push = (p: Vec3, brightness: number, size: number, normal?: Vec3) =>
    cloud.add(p, scale3(ghost, brightness), size, randomVector(rng, 0.005, 0.018), randomVector(rng, 0.012, 0.045), timesFor(), rng.next(), normal)
  // Ellipsoid surface normal for a point (a dx, b dy, c dz) is along (dx / a, dy / b, dz / c).
  const ellipsoidNormal = (dx: number, dy: number, dz: number, a: number, b: number, c: number): Vec3 => {
    const n: Vec3 = [dx / a, dy / b, dz / c]
    return scale3(n, 1 / Math.hypot(...n))
  }

  // Cerebral hemispheres (+z is the front). The cortex is folded: grooves
  // (sulci) are contour lines of two warped fields, so they wind and branch.
  let placed = 0
  while (placed < 30000) {
    const side = placed % 2 === 0 ? 1 : -1
    let [dx, dy, dz] = rng.direction()
    const f1 = dz + 0.32 * Math.sin(3.1 * dy + 1.7 * Math.sin(2.3 * dx)) + 0.2 * Math.sin(4.3 * dx * side + 2.9 * dy)
    const f2 = dy - 0.3 * dz + 0.28 * Math.sin(3.7 * dz + 1.9 * Math.sin(3.3 * dx)) + 0.15 * Math.sin(5.1 * dz)
    const groove = Math.min(Math.abs(Math.sin(f1 * 22)), Math.abs(Math.sin(f2 * 17 + 1.3)))
    let gyrus = Math.min(1, groove / 0.45)
    // Lateral (Sylvian) fissure: a deep groove across each outer face, separating the temporal lobe.
    const sylvian = Math.abs(dy - (-0.3 + (0.45 - dz) * 0.48))
    if (dx * side > 0.35 && dz > -0.35 && sylvian < 0.07) gyrus *= sylvian / 0.07
    const surface = rng.next() < 0.9
    if (surface && rng.next() > 0.06 + 0.94 * gyrus ** 3) continue
    placed++
    const depth = surface ? 1 - 0.05 * rng.next() ** 2 - 0.05 * (1 - gyrus) : rng.next() ** 0.5 * 0.9
    // Flatten the inner face of each hemisphere and the underside.
    if (dx * side < 0) dx *= 0.42
    if (dy < 0) dy *= 0.7
    // Taller at the back, lower at the front.
    const height = 0.0052 * (1 - 0.12 * dz)
    const p: Vec3 = [side * 0.0037 + dx * 0.0035 * depth, 0.0006 + dy * height * depth, dz * 0.0079 * depth]
    // Temporal lobes bulge down at the sides, toward the front.
    if (dy < -0.2 && dz > -0.3 && dz < 0.6) p[1] -= 0.0009 * Math.abs(dx)
    const brightness = surface ? 0.08 + 0.42 * gyrus : 0.05
    push(p, brightness, surface ? 0.00007 : 0.00006, surface ? ellipsoidNormal(dx, dy, dz, 0.0035, height, 0.0079) : undefined)
  }
  // Cerebellum: tucked under the back, finely striped.
  for (let i = 0; i < 5000; i++) {
    const [dx, dy, dz] = rng.direction()
    const stripes = 0.5 + 0.5 * Math.sin(dy * 70 + dz * 18)
    const r = 1 - 0.08 * rng.next() ** 2
    push([dx * 0.0043 * r, -0.0043 + dy * 0.0021 * r, -0.0058 + dz * 0.0026 * r], 0.12 + 0.28 * stripes, 0.00006, ellipsoidNormal(dx, dy, dz, 0.0043, 0.0021, 0.0026))
  }
  // Brainstem.
  for (let i = 0; i < 1800; i++) {
    const h = rng.next()
    const ang = rng.range(0, Math.PI * 2)
    const rad = 0.0011 * (1 - 0.3 * h) * Math.sqrt(rng.next() * 0.3 + 0.7)
    push([Math.cos(ang) * rad, -0.0025 - h * 0.0065, -0.0022 - h * 0.0016 + Math.sin(ang) * rad], 0.14, 0.00006, [Math.cos(ang), 0, Math.sin(ang)])
  }
  return cloud.build()
}

/** A Sun-like star (5772 K) condensing out of the void, then dispersing. */
export function makeStar(seed: number) {
  const rng = createRng(deriveSeed(seed, 'bb-star'))
  const cloud = cloudBuilder()
  const times: Times = [P.star - 0.006, 0.738, 0.77, 0.798]
  for (let i = 0; i < 12000; i++) {
    // Denser toward the centre, so the disc is brighter in the middle (limb darkening).
    const r = 0.005 * Math.sqrt(rng.next())
    const p = randomVector(rng, r, r)
    cloud.add(p, tint(5772, 0.05), 0.0008, randomVector(rng, 0.02, 0.07), randomVector(rng, 0.03, 0.08), shift(times, rng.range(-0.004, 0.004)), rng.next())
  }
  // Its glow switches on once the gas is dense enough to fuse.
  const glow: Times = [times[1] - 0.006, times[1], times[2], times[2] + 0.008]
  cloud.add([0, 0, 0], tint(5772, 0.5), 0.018, [0, 0, 0], [0, 0, 0], glow, 0.5)
  for (let i = 0; i < 40; i++) {
    cloud.add(randomVector(rng, 0, 0.003), tint(5772, 0.12), 0.004, [0, 0, 0], randomVector(rng, 0.01, 0.03), shift(glow, rng.range(0, 0.002)), rng.next())
  }
  return cloud.build()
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
