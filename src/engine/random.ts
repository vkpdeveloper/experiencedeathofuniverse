// Seeded randomness so every visit lands somewhere new in space, while a given
// seed (e.g. `?seed=42` in the URL) always reproduces the same view.

export type Rng = {
  next: () => number
  range: (min: number, max: number) => number
  int: (min: number, maxExclusive: number) => number
  normal: () => number
  pick: <T>(items: readonly T[]) => T
  /** Uniform random direction on the unit sphere. */
  direction: () => [number, number, number]
}

export function createRng(seed: number): Rng {
  let s = seed >>> 0 || 1
  // mulberry32
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const normal = () => {
    const u = 1 - next()
    const v = next()
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
  }
  return {
    next,
    range: (min, max) => min + (max - min) * next(),
    int: (min, max) => min + Math.floor(next() * (max - min)),
    normal,
    pick: (items) => items[Math.floor(next() * items.length)],
    direction: () => {
      const z = 2 * next() - 1
      const phi = 2 * Math.PI * next()
      const r = Math.sqrt(1 - z * z)
      return [r * Math.cos(phi), r * Math.sin(phi), z]
    },
  }
}

/** Derives an independent seed for a named sub-system from the session seed. */
export function deriveSeed(seed: number, label: string) {
  let hash = seed ^ 0x9e3779b9
  for (let i = 0; i < label.length; i++) {
    hash = Math.imul(hash ^ label.charCodeAt(i), 0x01000193)
  }
  return hash >>> 0
}
