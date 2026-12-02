// Helpers for turning timeline progress (0..1) into physical quantities.
// Endings span 1e-43 s to 1e100 years, so most mappings are piecewise in log10.

export const clamp = (x: number, min = 0, max = 1) => Math.min(max, Math.max(min, x))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const invLerp = (a: number, b: number, x: number) => clamp((x - a) / (b - a))
export const smoothstep = (a: number, b: number, x: number) => {
  const t = invLerp(a, b, x)
  return t * t * (3 - 2 * t)
}

/**
 * Piecewise-linear function through [x, y] points (x ascending), clamped at
 * the ends. Typical use: keyframes([[0, 9], [0.4, 14], [1, 100]]) maps progress
 * to log10(years).
 */
export function keyframes(points: readonly (readonly [number, number])[]) {
  return (x: number) => {
    if (x <= points[0][0]) return points[0][1]
    for (let i = 1; i < points.length; i++) {
      const [x1, y1] = points[i]
      if (x <= x1) {
        const [x0, y0] = points[i - 1]
        return lerp(y0, y1, (x - x0) / (x1 - x0))
      }
    }
    return points[points.length - 1][1]
  }
}

/** Inverse of `keyframes` for monotonically increasing y. */
export function inverseKeyframes(points: readonly (readonly [number, number])[]) {
  return keyframes(points.map(([x, y]) => [y, x] as const))
}
