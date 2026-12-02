import { createRng, deriveSeed } from '../random'
import { ATLAS_GRID, ATLAS_KINDS } from './galaxyAtlas'

export type GalaxyInstances = {
  /** Comoving positions in Mpc, observer at the origin. */
  offsets: Float32Array
  /** Apparent diameter in Mpc (visible disk of a real galaxy is ~0.01-0.1 Mpc). */
  sizes: Float32Array
  rotations: Float32Array
  /** Atlas cell index. */
  cells: Float32Array
  /** cos(inclination): 1 = face-on, ~0 = edge-on. */
  tilts: Float32Array
  brightness: Float32Array
  count: number
  /** Positions of the cluster nodes in Mpc. */
  clusters: [number, number, number][]
}

/**
 * Galaxies arranged like the real large-scale structure: dense clusters at
 * nodes, filaments between neighbouring nodes, and sparse field galaxies in
 * between. The seed picks a different patch of the universe every visit.
 */
export function makeCosmicWeb(seed: number, { count = 9000, radius = 260 } = {}): GalaxyInstances {
  const rng = createRng(deriveSeed(seed, 'cosmic-web'))
  const nodeCount = 34
  const clusters: [number, number, number][] = []
  for (let i = 0; i < nodeCount; i++) {
    const [dx, dy, dz] = rng.direction()
    const r = radius * Math.cbrt(rng.next())
    clusters.push([dx * r, dy * r, dz * r])
  }
  const filaments: [number, number][] = []
  clusters.forEach((a, i) => {
    const nearest = clusters
      .map((b, j) => ({ j, d: Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) }))
      .filter(({ j }) => j !== i)
      .sort((p, q) => p.d - q.d)
      .slice(0, 3)
    for (const { j } of nearest) if (i < j) filaments.push([i, j])
  })

  const offsets = new Float32Array(count * 3)
  const sizes = new Float32Array(count)
  const rotations = new Float32Array(count)
  const cells = new Float32Array(count)
  const tilts = new Float32Array(count)
  const brightness = new Float32Array(count)
  const ellipticals = ATLAS_KINDS.flatMap((k, i) => (k === 'elliptical' ? [i] : []))

  for (let i = 0; i < count; i++) {
    const roll = rng.next()
    let p: [number, number, number]
    let inCluster = false
    if (roll < 0.28) {
      const c = rng.pick(clusters)
      const s = rng.range(1.2, 3.5)
      p = [c[0] + rng.normal() * s, c[1] + rng.normal() * s, c[2] + rng.normal() * s]
      inCluster = true
    } else if (roll < 0.8) {
      const [ia, ib] = rng.pick(filaments)
      const a = clusters[ia]
      const b = clusters[ib]
      const t = rng.next()
      const s = 2.2
      p = [
        a[0] + (b[0] - a[0]) * t + rng.normal() * s,
        a[1] + (b[1] - a[1]) * t + rng.normal() * s,
        a[2] + (b[2] - a[2]) * t + rng.normal() * s,
      ]
    } else {
      const [dx, dy, dz] = rng.direction()
      const r = radius * Math.cbrt(rng.next())
      p = [dx * r, dy * r, dz * r]
    }
    offsets.set(p, i * 3)
    // Cluster cores are elliptical-rich (morphology-density relation).
    cells[i] =
      inCluster && rng.next() < 0.6
        ? rng.pick(ellipticals)
        : rng.int(0, ATLAS_GRID * ATLAS_GRID)
    sizes[i] = 0.035 * Math.exp(rng.normal() * 0.45)
    rotations[i] = rng.range(0, Math.PI * 2)
    tilts[i] = rng.range(0.15, 1)
    brightness[i] = Math.exp(rng.normal() * 0.5)
  }

  return { offsets, sizes, rotations, cells, tilts, brightness, count, clusters }
}
