import { blackbodyRgb } from '../physics/blackbody'
import { createRng } from '../random'

export type StarCloud = {
  positions: Float32Array
  colors: Float32Array
  sizes: Float32Array
  /** 0 = old population (bulge/disk), 1 = young arm stars, 2 = HII regions. */
  kinds: Uint8Array
  count: number
}

export type SpiralOptions = {
  seed: number
  stars?: number
  /** Disk scale length in scene units. The visible disk is ~4-5 scale lengths. */
  scaleLength?: number
  arms?: number
  /** Spiral pitch angle in degrees (Milky Way-like: ~12). */
  pitch?: number
  bulgeFraction?: number
  /** Base star size in scene units (default: 0.004 scale lengths). */
  starSize?: number
}

/** Corrugations and branches in a spiral density wave, in disk scale lengths.
 * Adjacent groups share a displacement, leaving gaps between stellar nurseries. */
export function spiralStructure(r: number, phase: number) {
  const bend = 0.18 * Math.sin(r * 2.7 + phase) + 0.095 * Math.sin(6.4 * r - 2 * phase)
  const spur = 0.08 * Math.sin(14 * r + phase) + 0.03 * Math.sin(38 * r - phase)
  return bend + spur
}

/** Patchy extinction in the plane of the disk. */
export function transmission(x: number, z: number) {
  const lane =
    0.5 * Math.sin(5 * x + Math.sin(7 * z)) + 0.28 * Math.sin(17 * z - 11 * x) + 0.22 * Math.sin(47 * x + 33 * z)
  return Math.min(1, 0.68 + 0.57 * lane)
}

/**
 * A spiral galaxy as a cloud of stars: exponential disk with logarithmic
 * spiral arms, a red bulge, blue young stars in the arms and pink HII knots.
 * Colours come from blackbody temperatures of each stellar population.
 */
export function makeSpiralGalaxy({
  seed,
  stars = 120_000,
  scaleLength = 1,
  arms = 2,
  pitch = 13,
  bulgeFraction = 0.18,
  starSize = 0.004 * scaleLength,
}: SpiralOptions): StarCloud {
  const rng = createRng(seed)
  const positions = new Float32Array(stars * 3)
  const colors = new Float32Array(stars * 3)
  const sizes = new Float32Array(stars)
  const kinds = new Uint8Array(stars)
  const tanPitch = Math.tan((pitch * Math.PI) / 180)
  const armPhase = rng.range(0, Math.PI * 2)
  const barLength = rng.range(0.3, 0.9) * scaleLength

  for (let i = 0; i < stars; i++) {
    const roll = rng.next()
    let x: number
    let y: number
    let z: number
    let temperature: number
    let brightness: number
    let kind = 0

    if (roll < bulgeFraction) {
      // Bulge: compact spheroid of old, cool stars, slightly barred.
      const r = Math.abs(rng.normal()) * 0.35 * scaleLength
      const [dx, dy, dz] = rng.direction()
      x = dx * r + rng.normal() * barLength * 0.35
      y = dy * r * 0.6
      z = dz * r * 0.8
      temperature = rng.range(3400, 5200)
      brightness = rng.range(0.5, 1.2)
    } else {
      // Disk radius from a Gamma(2) profile, i.e. an exponential surface density.
      const r = -scaleLength * Math.log(Math.max(1e-6, rng.next() * rng.next()))
      const young = rng.next() < 0.35
      const hii = young && rng.next() < 0.04
      // Logarithmic spiral: phase advances as ln(r) / tan(pitch).
      const arm = rng.int(0, arms)
      const spread = young ? 0.29 : 0.83
      const theta =
        armPhase +
        (arm * 2 * Math.PI) / arms +
        Math.log(Math.max(r, 0.05 * scaleLength) / scaleLength) / tanPitch +
        spiralStructure(r / scaleLength, armPhase + arm * 2.7) +
        rng.normal() * spread
      x = Math.cos(theta) * r
      z = Math.sin(theta) * r
      const thickness = (young ? 0.02 : 0.07) * scaleLength
      y = rng.normal() * thickness
      if (hii) {
        kind = 2
        temperature = 0
        brightness = rng.range(1.2, 2.4)
      } else if (young) {
        kind = 1
        temperature = 10 ** rng.range(3.85, 4.4)
        brightness = rng.range(0.9, 2.2)
      } else {
        temperature = rng.range(3600, 6500)
        brightness = rng.range(0.35, 0.9)
      }
      // Fade the outer disk.
      brightness *= Math.exp(-r / (6 * scaleLength)) * transmission(x / scaleLength, z / scaleLength)
    }

    positions.set([x, y, z], i * 3)
    const rgb: [number, number, number] = kind === 2 ? [1, 0.32, 0.5] : blackbodyRgb(temperature)
    colors.set([rgb[0] * brightness, rgb[1] * brightness, rgb[2] * brightness], i * 3)
    sizes[i] = starSize * (kind === 2 ? rng.range(2, 5) : rng.range(0.6, 1.6))
    kinds[i] = kind
  }

  return { positions, colors, sizes, kinds, count: stars }
}

/** Typical main-sequence star temperatures, weighted toward cool stars. */
export function sampleStellarTemperature(next: () => number) {
  const u = next()
  if (u < 0.6) return 2800 + next() * 1100 // M dwarfs
  if (u < 0.8) return 3900 + next() * 1300 // K
  if (u < 0.92) return 5200 + next() * 800 // G
  if (u < 0.98) return 6000 + next() * 1500 // F
  return 7500 + next() ** 3 * 25000 // A, B, rare O
}
