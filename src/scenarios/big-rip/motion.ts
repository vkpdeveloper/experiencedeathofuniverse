import { Vector3 } from 'three'
import { N, PATTERN_PERIOD, RIP_FACTOR } from './physics'

// How a bound piece moves once the rip overpowers what holds it. The same
// formulas run in the shaders (glsl.ts), so keep the two in sync.
//
// `s` is the number of decades since release: log10(t_release) - log10(t_left),
// both counted as time left before the rip. While bound (s < 0) a body stays
// on its orbit. Near release the orbit swells (Nesseris & Perivolaropoulos
// 2004: the effective potential loses its minimum and the orbit spirals out),
// then the body joins the expansion, r ∝ a ∝ t_left^-N. Nothing explodes:
// every piece is simply carried away from every other piece by growing space.

export const K_SWELL = 8
const swell = (s: number) => {
  const x = Math.min(Math.max(s, -10), 20)
  return x > 3 ? x : Math.log1p(Math.exp(K_SWELL * x)) / K_SWELL
}
/** How much a bound distance has grown, s decades after release. */
export const stretchOf = (s: number) => 10 ** (N * swell(s))

/**
 * Angular momentum is conserved after release, so the angle keeps advancing
 * by ∫Ω (r0/r)² dt = Ω t_rel / (2N + 1) at most: a fixed 0.48 rad.
 */
export const ESCAPE_TURN = (2 * Math.PI * RIP_FACTOR) / (2 * N + 1)
export const escapeAngle = (s: number) => ESCAPE_TURN * (1 - 10 ** (-(2 * N + 1) * Math.max(s, 0)))

/** Angle of a circular orbit (period P, released at dtRelease) at dt seconds before the rip. */
export function orbitAngle(phi0: number, period: number, dt: number, logRelease: number, logDt: number) {
  const turns = Math.max(dt, 10 ** logRelease) / period
  return phi0 - 2 * Math.PI * (turns - Math.floor(turns)) + escapeAngle(logRelease - logDt)
}

/** Position on a torn circular orbit in the xz plane. */
export function orbitPosition(
  radius: number,
  phi0: number,
  period: number,
  logRelease: number,
  logDt: number,
  out: Vector3,
  y = 0,
) {
  const k = stretchOf(logRelease - logDt)
  const angle = orbitAngle(phi0, period, 10 ** logDt, logRelease, logDt)
  return out.set(radius * k * Math.cos(angle), y * k, radius * k * Math.sin(angle))
}

/** A disc star: bound stars turn with the spiral pattern, then drift off. */
export function galaxyStarPosition(radius: number, phi0: number, y: number, logRelease: number, logDt: number, out: Vector3) {
  return orbitPosition(radius, phi0, PATTERN_PERIOD, logRelease, logDt, out, y)
}
