import { au, c, earthRadius, lightYear, megaparsec, parsec, planckLength, secondsPerYear, solarRadius } from '../../engine/physics/constants'
import { integrateExpansion, lambdaCdm } from '../../engine/physics/cosmology'
import { keyframes, lerp, smoothstep } from '../../engine/mapping'
import { createRng, deriveSeed } from '../../engine/random'
import { makeCosmicWeb } from '../../engine/universe/cosmicWeb'

// Physics and timeline of Witten's bubble of nothing. Everything here is a
// pure function of timeline progress (plus the session seed). Sources are in
// docs/universe-deaths/09-bubble-of-nothing.md.

export type Vec3 = [number, number, number]

export const kpc = parsec * 1e3

// Reduced Planck length hbar / (M_Pl c) = sqrt(8 pi) l_P = 8.1e-35 m (dossier §13).
export const L_RED = planckLength * Math.sqrt(8 * Math.PI)
// Radius of the hidden circle. We pick the smallest one that lets our universe
// have survived this long: R >= 8 / M_Pl (Draper, Garcia Garcia & Lillard 2021).
export const R_KK = 8 * L_RED
// Tunnelling exponent B = pi^2 M_Pl^2 R^2 = pi^2 (R / l_red)^2 ~ 632
// (Garcia Etxebarria et al. 2020 eq. 3.9; Draper et al. 2021 eq. 12).
export const BOUNCE_ACTION = Math.PI ** 2 * (R_KK / L_RED) ** 2
// Expected wait for a bubble to reach us: rate per volume ~ (c / R^4) e^-B
// over the future event-horizon sphere of radius c / H_inf ~ 17.5 Gly
// (dossier §13, an estimate: the prefactor has never been computed).
export const LOG10_WAIT_YEARS = (() => {
  const horizon = 17.5e9 * lightYear
  const log10Volume = Math.log10((4 / 3) * Math.PI) + 3 * Math.log10(horizon)
  const log10Rate = Math.log10(c) - 4 * Math.log10(R_KK) - BOUNCE_ACTION / Math.LN10 + log10Volume
  return -log10Rate - Math.log10(secondsPerYear)
})()

// The Sun sits ~8.2 kpc from the galactic centre (Bland-Hawthorn & Gerhard 2016).
const SUN_GALACTIC_RADIUS = 8.2 * kpc
// Milky Way thin-disk scale length ~2.6 kpc (Bland-Hawthorn & Gerhard 2016).
export const DISK_SCALE_KPC = 2.6
const DISK_EDGE = 15 * kpc
const EARTH_CROSSING = (2 * 6.371e6) / c // 43 ms (dossier timeline)

/** Timeline anchors (progress) for chapters and camera moves. */
export const P = {
  zoomOut: 0.035,
  dive: 0.075,
  circle: 0.165,
  pinch: 0.265,
  nucleate: 0.315,
  edge: 0.345,
  galaxies: 0.47,
  home: 0.62,
  sun: 0.76,
  sunCross: 0.8,
  earth: 0.865,
  after: 0.9,
} as const

const AFTER_SPAN = 120e6 * secondsPerYear // last chapter: 120 million years

// Today's universe, Planck 2018 LambdaCDM. Over a few hundred million years
// the expansion stretches distances by ~2%, which the wall has to cross too.
const GYR = secondsPerYear * 1e9
const history = integrateExpansion(lambdaCdm(), { untilGyr: 3, steps: 6000 })
const aAt = (t: number) => history.aAt(Math.max(t, 0) / GYR)

// Comoving distance a light-speed front covers, chi(t) = integral of c dt / a.
const chiTable = (() => {
  const s = history.samples
  const table = new Float64Array(s.length)
  for (let i = 1; i < s.length; i++) {
    const dt = (s[i].tGyr - s[i - 1].tGyr) * GYR
    table[i] = table[i - 1] + c * dt * 0.5 * (1 / s[i - 1].a + 1 / s[i].a)
  }
  return table
})()
function chiAt(t: number) {
  const s = history.samples
  const last = s[s.length - 1].tGyr * GYR
  const x = (Math.min(Math.max(t, 0), last) / last) * (s.length - 1)
  const i = Math.min(Math.floor(x), s.length - 2)
  return chiTable[i] + (chiTable[i + 1] - chiTable[i]) * (x - i)
}

/**
 * Radius of the hole t seconds after it forms. The wall follows Witten's
 * hyperbola x^2 - c^2 t^2 = R^2 (dossier §3); at cosmic times the light-speed
 * front is also carried by the expansion (proper radius a(t) chi(t)).
 */
export function holeRadius(t: number) {
  const r = t < 1e12 ? c * t : aAt(t) * chiAt(t)
  return Math.sqrt(R_KK * R_KK + r * r)
}

/** 1 - v/c of the wall: R^2 / (x (x + ct)), exact for the hyperbola. */
export function speedDeficit(t: number) {
  const x = holeRadius(t)
  return (R_KK * R_KK) / (x * (x + c * t))
}

const len = (v: Vec3) => Math.hypot(v[0], v[1], v[2])
const scale = (v: Vec3, k: number): Vec3 => [v[0] * k, v[1] * k, v[2] * k]
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (v: Vec3) => scale(v, 1 / len(v))
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]

export type State = {
  /** Metres per view unit. The camera orbits the focus at the origin. */
  V: number
  /** Focus of the view in proper cosmic coordinates (metres, our galaxy at 0). */
  F: Vec3
  /** Scale factor of the universe (1 today). */
  a: number
  /** Seconds since the hole formed (-1 before). */
  t: number
  /** Seconds relative to the wall reaching the Sun (precise near the Sun). */
  tauSun: number
  /** Quantum pinch-off, 0..1, before the hole exists. */
  pinch: number
  /** Hole radius in metres. */
  W: number
  /** Signed distance of the focus from the edge of space (metres, > 0 outside). */
  sdF: number
  /** Outward unit normal of the edge nearest the focus. */
  nF: Vec3
  holeOn: boolean
}

export function createModel(seed: number) {
  const rng = createRng(deriveSeed(seed, 'bubble-of-nothing'))
  const web = makeCosmicWeb(seed, { count: 20000, radius: 300 })

  // Where it starts: a random point of empty space on the outskirts of a
  // galaxy cluster 45-95 Mpc (150-300 million light-years) from us.
  const candidates = web.clusters.filter((p) => len(p) > 45 && len(p) < 95)
  const node: Vec3 = candidates.length ? rng.pick(candidates) : scale(rng.direction(), 70)
  const Nc = scale(add(node, scale(rng.direction(), rng.range(3, 6))), megaparsec) // comoving metres
  const D = len(Nc)
  const n = unit(scale(Nc, -1)) // direction the wall travels when it reaches us

  // Our galaxy's orientation. Keep it from facing the wall exactly, so the
  // edge sweeps across the disk instead of hitting all of it at once.
  let g = rng.direction()
  while (Math.abs(dot(g, n)) > 0.6) g = rng.direction()
  const spin = rng.range(0, Math.PI * 2)
  const inPlane = unit(sub(n, scale(g, dot(g, n))))
  // The Sun sits on the far side of the disk, so the galaxy dies first.
  const S = scale(inPlane, SUN_GALACTIC_RADIUS)
  const worldUp: Vec3 = Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]
  const side = unit(cross(n, worldUp))
  const up = cross(side, n)
  const gPerp = unit(sub(g, scale(n, dot(g, n))))

  const Nat = (a: number) => scale(Nc, a)
  /** Time when the edge reaches a fixed point x (metres, bound to our galaxy). */
  const hitTime = (x: Vec3) => {
    let lo = 0
    let hi = 3 * GYR
    for (let i = 0; i < 90; i++) {
      const mid = (lo + hi) / 2
      if (holeRadius(mid) < len(sub(x, Nat(aAt(mid))))) lo = mid
      else hi = mid
    }
    return (lo + hi) / 2
  }
  const tSun = hitTime(S)
  const nSun = unit(sub(S, Nat(aAt(tSun))))
  // Earth's year-long orbit is irrelevant here; put it a light-time of 499 s
  // beyond the Sun, as seen from the wall.
  const earthDelay = au / c
  const E = add(S, scale(nSun, au))
  // First contact with our galaxy: the disk rim point the wall reaches first.
  let tFirstContact = Infinity
  const u = unit(cross(g, inPlane))
  for (let i = 0; i < 48; i++) {
    const ang = (i / 48) * Math.PI * 2
    const rim = add(scale(inPlane, Math.cos(ang) * DISK_EDGE), scale(u, Math.sin(ang) * DISK_EDGE))
    tFirstContact = Math.min(tFirstContact, hitTime(rim))
  }
  const tGalStart = tFirstContact - (2 * kpc) / c

  const growthLogT = keyframes([
    [P.nucleate, -44],
    [P.edge, -42.3],
    [0.41, -40.5],
    [P.galaxies, 13.5],
  ])
  const cosmicLogT = keyframes([
    [P.galaxies, 13.5],
    [0.52, 15.3],
    [P.home, Math.log10(tGalStart)],
  ])
  const approachLogTau = keyframes([
    [P.sun, Math.log10((2.2 * kpc) / c)],
    [P.sunCross, Math.log10(4)],
  ])
  const earthLogTau = keyframes([
    [P.earth, Math.log10(earthDelay - 3.5)],
    [0.895, Math.log10(EARTH_CROSSING)],
  ])
  const diveLogV = keyframes([
    [P.dive, Math.log10(megaparsec)],
    [0.09, Math.log10(megaparsec) - 0.9],
    [0.13, -27],
    [P.circle, Math.log10(R_KK)],
  ])

  /** Seconds since nucleation (out.t) and relative to the Sun's moment (out.tauSun), at progress p. */
  function times(p: number, out: State) {
    if (p < P.nucleate) {
      out.t = -1
      out.tauSun = -Infinity
      return
    }
    if (p < P.home) {
      out.t = 10 ** (p < P.galaxies ? growthLogT(p) : cosmicLogT(p))
      out.tauSun = out.t - tSun
      return
    }
    let tau: number
    if (p < P.sun) tau = lerp(tGalStart - tSun, (-2.2 * kpc) / c, (p - P.home) / (P.sun - P.home))
    else if (p < P.sunCross) tau = -(10 ** approachLogTau(p))
    // The 4.6 s crossing of the Sun plays at about real speed.
    else if (p < P.earth) tau = lerp(-4, 3.5, (p - P.sunCross) / (P.earth - P.sunCross))
    else if (p < 0.895) tau = earthDelay - 10 ** earthLogTau(p)
    else if (p < P.after) tau = earthDelay + lerp(-EARTH_CROSSING, 0.05, (p - 0.895) / (P.after - 0.895))
    else tau = earthDelay + 0.05 + lerp(0, AFTER_SPAN, (p - P.after) / (1 - P.after))
    out.t = tSun + tau
    out.tauSun = tau
  }

  /**
   * Where the view is centred, written into out. Every stop on the path is
   * our galaxy (the origin), a point k of the way to the hole's centre, the
   * Sun or Earth, so the focus is kN * (hole centre) + kS * Sun + kE * Earth.
   */
  function focus(p: number, a: number, out: Vec3) {
    let kN = 0
    let kS = 0
    let kE = 0
    if (p < 0.04) kN = 0
    else if (p < 0.085) kN = smoothstep(0.04, 0.085, p)
    else if (p < P.galaxies) kN = 1
    else if (p < 0.52) kN = lerp(1, 0.5, smoothstep(P.galaxies, 0.52, p))
    else if (p < P.home) kN = 0.5
    else if (p < 0.66) kN = 0.5 * (1 - smoothstep(P.home, 0.66, p))
    else if (p < 0.68) kN = 0
    else if (p < P.sun) kS = smoothstep(0.68, P.sun, p)
    else if (p < P.earth) kS = 1
    else if (p < P.after) kE = 1
    else {
      const k = smoothstep(P.after, 0.95, p)
      kE = 1 - k
      kN = 0.4 * k
    }
    for (let i = 0; i < 3; i++) out[i] = kN * a * Nc[i] + kS * S[i] + kE * E[i]
  }

  const logKpc = Math.log10(kpc)
  const logMpc = Math.log10(megaparsec)
  const sunView = 1.3 * solarRadius
  const earthView = 1.3 * earthRadius

  function state(p: number, out: State): State {
    times(p, out)
    const { t, tauSun } = out
    const a = aAt(t)
    const pinch = smoothstep(P.pinch + 0.005, P.nucleate, p)
    const holeOn = t >= 0 || pinch > 0
    const W = t >= 0 ? holeRadius(t) : pinch * R_KK
    const F = out.F
    focus(p, a, F)

    // Where the focus sits relative to the edge. Near the Sun the two big
    // distances cancel to 1 part in 10^16, so use the local light-travel time.
    let sdF: number
    const nF = out.nF
    if (p >= P.sun && p < P.after) {
      sdF = p < P.earth ? -c * tauSun : c * (earthDelay - tauSun)
      for (let i = 0; i < 3; i++) nF[i] = nSun[i]
    } else {
      const dx = F[0] - a * Nc[0]
      const dy = F[1] - a * Nc[1]
      const dz = F[2] - a * Nc[2]
      const dist = Math.hypot(dx, dy, dz)
      sdF = dist - W
      if (dist > 0) {
        nF[0] = dx / dist
        nF[1] = dy / dist
        nF[2] = dz / dist
      } else for (let i = 0; i < 3; i++) nF[i] = n[i]
    }

    let logV: number
    if (p < P.zoomOut) logV = logKpc
    else if (p < P.dive) logV = lerp(logKpc, logMpc, smoothstep(P.zoomOut, 0.07, p))
    else if (p < P.circle) logV = diveLogV(p)
    else if (p < P.galaxies) {
      // Keep the growing hole about 2.5 units across once it outgrows the view.
      const k = W / (2.5 * R_KK)
      logV = Math.log10(R_KK) + 0.25 * Math.log10(1 + k ** 4)
    } else if (p < 0.5) {
      const tracking = Math.log10(W / 2.5)
      logV = lerp(tracking, logMpc, smoothstep(P.galaxies, 0.5, p))
    } else if (p < P.home) logV = logMpc
    else if (p < P.sun) logV = lerp(logMpc, logKpc, smoothstep(P.home, 0.67, p))
    else if (p < P.earth) logV = Math.log10(Math.max(sunView, sdF / 2.2))
    else if (p < P.after) logV = Math.log10(Math.max(earthView, sdF / 2.2))
    else logV = lerp(Math.log10(earthView), logMpc, smoothstep(P.after, 0.95, p))

    out.V = 10 ** logV
    out.a = a
    out.pinch = pinch
    out.W = W
    out.sdF = sdF
    out.holeOn = holeOn
    return out
  }

  /** Distance from the edge to Earth in metres (negative once Earth is gone). */
  function edgeToEarth(s: State) {
    if (s.t < 0) return D
    if (s.t > tSun - 1e13) return -c * (s.tauSun - earthDelay)
    return Math.hypot(S[0] - s.a * Nc[0], S[1] - s.a * Nc[1], S[2] - s.a * Nc[2]) - s.W
  }

  return {
    web,
    Nc,
    D,
    n,
    g,
    spin,
    S,
    E,
    side,
    up,
    gPerp,
    tSun,
    nSun,
    earthDelay,
    state,
    edgeToEarth,
    newState: (): State => ({
      V: 1,
      F: [0, 0, 0],
      a: 1,
      t: -1,
      tauSun: 0,
      pinch: 0,
      W: 0,
      sdF: 1,
      nF: [1, 0, 0],
      holeOn: false,
    }),
  }
}

export type Model = ReturnType<typeof createModel>
