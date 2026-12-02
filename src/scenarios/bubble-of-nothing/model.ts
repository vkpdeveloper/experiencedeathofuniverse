import { au, c, earthRadius, lightYear, megaparsec, parsec, planckLength, secondsPerYear, solarRadius } from '../../engine/physics/constants'
import { integrateExpansion, lambdaCdm } from '../../engine/physics/cosmology'
import { clamp, keyframes, lerp, smoothstep } from '../../engine/mapping'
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
export const EARTH_CROSSING = (2 * 6.371e6) / c // 43 ms (dossier timeline)
export const WEB_RADIUS_MPC = 150

export const DURATION_SECONDS = 110

/** Timeline anchors (progress) for chapters and camera moves. */
export const P = {
  zoomOut: 0.025,
  fly: 0.045,
  dive: 0.085,
  circle: 0.112,
  pinch: 0.19,
  nucleate: 0.235,
  edge: 0.255,
  galaxies: 0.36,
  pullBack: 0.46,
  homeZoom: 0.5565,
  home: 0.56,
  toSun: 0.635,
  sun: 0.695,
  sunCross: 0.735,
  earth: 0.795,
  earthHit: 0.865,
  earthGone: 0.871,
  // The edge has passed the viewer too: no picture and no sound.
  dark: 0.875,
  after: 0.905,
  // The hole outgrows the view and takes the viewer a second time.
  engulf: 0.957,
  end: 0.981,
} as const

/** Afterwards: the hole's radius on screen in view units, and how far back the camera sits. */
const AFTER_HOLE = 30
export const AFTER_CAMERA = 95

// While the edge crosses the web toward us, the view centres this far along
// the way from us to where it began (keeps the hole near the middle).
const K_MID = 0.9
// The zoom from the whole hole to our galaxy, eased twice so the decades in
// between, where there is nothing to see, pass in a blink.
const homeZoom = (p: number) => smoothstep(0, 1, smoothstep(P.homeZoom, P.home, p))
/**
 * Meanwhile the camera glides in from the overview to about 4.5x closer, over
 * 2.2 s (0.02 of the timeline at normal speed) with the director's cubic
 * ease. Zooming in that much further, then easing back out as it arrives,
 * keeps our galaxy one size on screen. Returns log10 of the extra zoom.
 */
function homeDolly(p: number) {
  const k = clamp((p - P.homeZoom) / 0.02)
  const eased = k < 0.5 ? 4 * k ** 3 : 1 - (2 - 2 * k) ** 3 / 2
  return Math.log10(lerp(4.5, 1, eased))
}
// The edge's distance from the Sun when the view arrives there.
const SUN_LEAD = 0.5 * kpc
// After Earth: long enough for the edge to sweep through every modelled galaxy.
const AFTER_SPAN = 450e6 * secondsPerYear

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
  // 60,000 galaxies within 150 Mpc is ~4e-3 per Mpc^3, about the real density
  // of bright galaxies. Beyond that, the far field stands in for the rest.
  const web = makeCosmicWeb(seed, { count: 60000, radius: WEB_RADIUS_MPC })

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

  // log10 of seconds since the hole formed. Between 10^-40 s and 10^13 s
  // there is nothing near it but empty space, so those 53 powers of ten pass
  // in about two seconds.
  const logT = keyframes([
    [P.nucleate, -44],
    [P.edge, -42.3],
    [0.29, -40.3],
    [0.31, 13.7],
    [P.galaxies, 14.4],
    [P.pullBack, 15.0],
    [P.home, Math.log10(tGalStart)],
  ])
  // Seconds before the edge reaches the Sun: the last 2 kpc of stars pass
  // quickly, the last minute (when the Sun's reflection shows) slowly.
  const approachLogTau = keyframes([
    [P.sun, Math.log10(SUN_LEAD / c)],
    [P.sun + 0.012, Math.log10(60)],
    [P.sunCross, Math.log10(4)],
  ])
  // Seconds until the edge reaches Earth's centre: the first 8 minutes pass
  // quickly, the last second (when the reflection is close) slowly.
  const earthLogLeft = keyframes([
    [P.earth, Math.log10(earthDelay - 2.6)],
    [P.earth + 0.015, 0],
    [P.earthHit, Math.log10(EARTH_CROSSING / 2)],
  ])
  const diveLogV = keyframes([
    [P.dive, Math.log10(megaparsec)],
    [0.09, Math.log10(megaparsec) - 1],
    [0.106, -31.5],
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
      out.t = 10 ** logT(p)
      out.tauSun = out.t - tSun
      return
    }
    let tau: number
    if (p < P.sun) tau = lerp(tGalStart - tSun, -SUN_LEAD / c, (p - P.home) / (P.sun - P.home))
    else if (p < P.sunCross) tau = -(10 ** approachLogTau(p))
    // The 4.6 s crossing of the Sun plays at about real speed, and cuts to
    // Earth on the Sun's last sliver.
    else if (p < P.earth) tau = lerp(-4, 2.0, (p - P.sunCross) / (P.earth - P.sunCross))
    else if (p < P.earthHit) tau = earthDelay - 10 ** earthLogLeft(p)
    // Earth's 43 ms crossing is slowed about 15x so it can be seen at all. The
    // edge keeps that pace past Earth until it has reached the viewer as well.
    else if (p < P.dark) tau = earthDelay + ((p - P.earthHit) / (P.earthGone - P.earthHit) - 0.5) * EARTH_CROSSING
    else if (p < P.after) tau = earthDelay + 0.1
    else tau = earthDelay + 0.1 + lerp(0, AFTER_SPAN, (p - P.after) / (1 - P.after))
    out.t = tSun + tau
    out.tauSun = tau
  }

  const logKpc = Math.log10(kpc)
  const logMpc = Math.log10(megaparsec)
  const sunView = 1.3 * solarRadius
  const earthView = 1.3 * earthRadius
  const logDView = Math.log10(D / 30)

  /**
   * Where the view is centred, written into out. Every stop on the path is
   * our galaxy (the origin), a point k of the way to the hole's centre, the
   * Sun or Earth, so the focus is kN * (hole centre) + kS * Sun + kE * Earth.
   */
  function focus(p: number, a: number, out: Vec3) {
    let kN = 0
    let kS = 0
    let kE = 0
    if (p < P.fly) kN = 0
    else if (p < P.dive) kN = smoothstep(P.fly, P.dive, p)
    else if (p < P.pullBack) kN = 1
    else if (p < P.homeZoom) kN = lerp(1, K_MID, smoothstep(P.pullBack, P.pullBack + 0.04, p))
    else if (p < P.home) {
      // Shrink the offset with the view scale, so our galaxy slides steadily
      // into the centre while the view zooms in on it.
      const zoom = homeZoom(p)
      kN = K_MID * (1 - zoom) * 10 ** (zoom * (logKpc - homeDolly(p) - logDView))
    }
    else if (p < P.toSun) kN = 0
    else if (p < P.sun) kS = smoothstep(P.toSun, P.sun, p)
    else if (p < P.earth) kS = 1
    else if (p < P.after) kE = 1
    else kN = 1 // afterwards: the hole's centre, seen from far outside
    for (let i = 0; i < 3; i++) out[i] = kN * a * Nc[i] + kS * S[i] + kE * E[i]
  }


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
    if (p < P.zoomOut) logV = lerp(logKpc - 0.15, logKpc, smoothstep(0, P.zoomOut, p))
    else if (p < P.dive) logV = lerp(logKpc, logMpc, smoothstep(P.zoomOut, P.fly, p))
    else if (p < P.circle) logV = diveLogV(p)
    else if (p < P.homeZoom) {
      // Keep the growing hole about 2.5 units in radius once it outgrows the
      // view, then settle on a view of the whole way from it to us.
      const k = W / (2.5 * R_KK)
      const tracking = Math.log10(R_KK) + 0.25 * Math.log10(1 + k ** 4)
      logV = lerp(tracking, logDView, smoothstep(P.pullBack, P.pullBack + 0.04, p))
    } else if (p < P.home) logV = lerp(logDView, logKpc - homeDolly(p), homeZoom(p))
    else if (p < P.toSun) logV = logKpc - homeDolly(p)
    // Fly in toward the Sun through the stars around it.
    else if (p < P.sun) logV = lerp(logKpc, Math.log10(SUN_LEAD / 1.4), smoothstep(P.toSun, P.sun, p))
    else if (p < P.earth) logV = Math.log10(Math.max(sunView, sdF / 1.4))
    else if (p < P.after) logV = Math.log10(earthView)
    // Afterwards the view pulls back to a hole of fixed size on screen while
    // it eats the rest. At the very end the hole swells until its edge
    // reaches the camera.
    else {
      const swell = clamp((p - P.engulf) / (P.end - P.engulf))
      const hole = lerp(Math.log10(12), Math.log10(AFTER_HOLE), smoothstep(P.after, P.after + 0.03, p))
      logV = Math.log10(W) - hole - Math.log10(AFTER_CAMERA / AFTER_HOLE) * swell * swell
    }

    out.V = 10 ** logV
    out.a = a
    out.pinch = pinch
    out.W = W
    out.sdF = sdF
    out.holeOn = holeOn
    return out
  }

  return {
    web,
    node: scale(node, megaparsec),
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
