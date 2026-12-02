import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, Group, ShaderMaterial } from 'three'
import { createRng, deriveSeed, type Rng } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import { stageTransition } from './escape'
import { alphaOmega, escapeFactor, progressAt, protonOmega, releaseTime, stretchK, timeAt } from './model'

// Stage E, in femtometres (1e-15 m): a helium-4 nucleus, two protons and two
// neutrons. Around 30.4 trillion years the pull beats the nuclear force and the
// nucleons drift apart; around 31.3 it beats the force holding quarks inside
// each nucleon. Quarks cannot be pulled free: the colour field between them
// forms a string with constant tension (~1 GeV/fm) that snaps near 1.25 fm
// (lattice QCD, Bali et al. 2005), turning its energy into a new quark and
// antiquark at the break. The new pieces are stretched and snap in turn, so the
// cascade never ends. Distances are measured from proton 0, which stays put.

export const NUCLEUS_WINDOW = [0.762, 0.776, 2, 2] as const

/** Nucleon centres sit on a tetrahedron about 0.9 fm from the middle (alpha radius 1.68 fm). */
const TETRA = [
  [1, 1, 1],
  [1, -1, -1],
  [-1, 1, -1],
  [-1, -1, 1],
].map((v) => v.map((x) => (x * 0.9) / Math.sqrt(3)))
/** Where the alpha particle's centre sits relative to proton 0. */
export const ALPHA_CENTER = TETRA[0].map((x) => -x) as [number, number, number]
const PROTONS = 2
/** Quarks sit about 0.45 fm from their nucleon's centre (proton radius 0.84 fm). */
const QUARK_OFFSET = 0.45
/** String length at which a new quark-antiquark pair appears and the string snaps. */
const BREAK_LENGTH = 1.25
const POINTS_PER_STRING = 48
const CLOUD_PER_NUCLEON = 1500

const RELEASE_ALPHA = progressAt(releaseTime(alphaOmega))
const RELEASE_PROTON = progressAt(releaseTime(protonOmega))
const K_PROTON = stretchK(RELEASE_PROTON)
/** Stretch left after the protons let go; later snaps would fall past the end. */
const K_LEFT = stretchK(1) - K_PROTON + 0.05
/** After release every distance grows as 4/3 e^(K - K_release), so this is where the cascade starts from. */
const F_NUC_AT_PROTON = escapeFactor(RELEASE_PROTON, 0, alphaOmega, RELEASE_ALPHA)
const F_Q_AT_PROTON = 4 / 3

type Vec = [number, number, number]
/**
 * A string piece. Ends are stored as a nucleon part and a quark part, so their
 * position is nucleon * fNuc + quark * fQ: the nucleon spacing and the quark
 * spacing let go at different times. Children of a snap only exist after both
 * have let go, when the whole scene simply scales by e^K.
 */
type Piece = { n0: Vec; q0: Vec; n1: Vec; q1: Vec; born: number; snaps: number; bead0: number; bead1: number }

const add = (a: Vec, b: Vec, s = 1): Vec => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s]
const scale = (a: Vec, s: number): Vec => [a[0] * s, a[1] * s, a[2] * s]
const length = (a: Vec) => Math.hypot(...a)
const releasePosition = (n: Vec, q: Vec) => add(scale(n, F_NUC_AT_PROTON), q, F_Q_AT_PROTON)

/** Splits a piece at a random point when its stretched length reaches BREAK_LENGTH, recursively. */
function snap(piece: Piece, rng: Rng, out: Piece[]) {
  out.push(piece)
  if (piece.snaps > K_LEFT) return
  const a = releasePosition(piece.n0, piece.q0)
  const b = releasePosition(piece.n1, piece.q1)
  const d = add(b, a, -1)
  const l = length(d)
  const u = scale(d, 1 / l)
  // A kink sideways keeps the cascade from lining up into a straight chain.
  const side = rng.direction()
  const along = side[0] * u[0] + side[1] * u[1] + side[2] * u[2]
  const kink = scale(add(side, u, -along), 0.14 * l)
  const at = add(add(a, d, rng.range(0.35, 0.65)), kink)
  // The new pair is born almost touching, then pulled apart with everything else.
  const gap = scale(u, 0.05 / Math.exp(piece.snaps))
  const born = piece.snaps
  const childSnap = (from: Vec, to: Vec) => Math.max(born + 0.05, Math.log(BREAK_LENGTH / length(add(to, from, -1))))
  // Children carry positions at the moment the protons let go (quark part only, fQ = 4/3 e^K from then on).
  const toQ = (x: Vec) => scale(x, 1 / F_Q_AT_PROTON)
  const zero: Vec = [0, 0, 0]
  const left = add(at, gap, -1)
  const right = add(at, gap)
  snap({ n0: zero, q0: toQ(a), n1: zero, q1: toQ(left), born, snaps: childSnap(a, left), bead0: piece.bead0, bead1: born }, rng, out)
  snap({ n0: zero, q0: toQ(right), n1: zero, q1: toQ(b), born, snaps: childSnap(right, b), bead0: born, bead1: piece.bead1 }, rng, out)
}

const NEVER = 1e3
const KIND_STRING = 0
const KIND_BEAD = 1
const KIND_CLOUD = 2

function build(seed: number) {
  const rng = createRng(deriveSeed(seed, 'nucleus'))
  const centres = TETRA.map((v) => add(v as Vec, TETRA[0] as Vec, -1))

  const pieces: Piece[] = []
  for (const n of centres) {
    // Three quarks around a Y-shaped junction at the nucleon's centre.
    const [ax, ay, az] = rng.direction()
    const axis: Vec = [ax, ay, az]
    const ref: Vec = Math.abs(ax) < 0.9 ? [1, 0, 0] : [0, 1, 0]
    const e1 = add(ref, axis, -(ref[0] * ax + ref[1] * ay + ref[2] * az))
    const e1n = scale(e1, 1 / length(e1))
    const e2: Vec = [ay * e1n[2] - az * e1n[1], az * e1n[0] - ax * e1n[2], ax * e1n[1] - ay * e1n[0]]
    for (let j = 0; j < 3; j++) {
      const phi = (j / 3) * Math.PI * 2 + rng.range(-0.25, 0.25)
      const r = QUARK_OFFSET * rng.range(0.85, 1.15)
      const q = add(scale(e1n, r * Math.cos(phi)), e2, r * Math.sin(phi))
      const tip = add(q, axis, rng.range(-0.1, 0.1))
      const l = length(tip) * F_Q_AT_PROTON
      snap({ n0: n, q0: [0, 0, 0], n1: n, q1: tip, born: -NEVER, snaps: Math.log(BREAK_LENGTH / l), bead0: NEVER, bead1: -NEVER }, rng, pieces)
    }
  }

  const beads = pieces.reduce((sum, p) => sum + (p.bead0 < NEVER ? 1 : 0) + (p.bead1 < NEVER ? 1 : 0), 0)
  const count = pieces.length * POINTS_PER_STRING + beads + centres.length * CLOUD_PER_NUCLEON
  const attrs = {
    aN0: new Float32Array(count * 3),
    aQ0: new Float32Array(count * 3),
    aN1: new Float32Array(count * 3),
    aQ1: new Float32Array(count * 3),
    aT: new Float32Array(count),
    aBorn: new Float32Array(count),
    aSnap: new Float32Array(count),
    aMade: new Float32Array(count),
    aKind: new Float32Array(count),
    aShade: new Float32Array(count),
  }
  let i = 0
  const put = (p: Piece, t: number, kind: number, made: number, shade: number) => {
    attrs.aN0.set(p.n0, i * 3)
    attrs.aQ0.set(p.q0, i * 3)
    attrs.aN1.set(p.n1, i * 3)
    attrs.aQ1.set(p.q1, i * 3)
    attrs.aT[i] = t
    attrs.aBorn[i] = p.born
    attrs.aSnap[i] = p.snaps
    attrs.aMade[i] = made
    attrs.aKind[i] = kind
    attrs.aShade[i] = shade
    i++
  }
  for (const p of pieces) {
    for (let k = 0; k < POINTS_PER_STRING; k++) put(p, (k + 0.5) / POINTS_PER_STRING, KIND_STRING, 0, rng.range(0.85, 1.15))
    if (p.bead0 < NEVER) put(p, 0, KIND_BEAD, p.bead0, 1)
    if (p.bead1 < NEVER) put(p, 1, KIND_BEAD, p.bead1, 1)
  }
  // The gluon and sea-quark haze of each nucleon; protons warm, neutrons cool.
  centres.forEach((n, nucleon) => {
    for (let k = 0; k < CLOUD_PER_NUCLEON; k++) {
      const q: Vec = [rng.normal() * 0.38, rng.normal() * 0.38, rng.normal() * 0.38]
      put({ n0: n, q0: q, n1: n, q1: q, born: -NEVER, snaps: NEVER, bead0: NEVER, bead1: NEVER }, 0, KIND_CLOUD, 0, (nucleon < PROTONS ? 1 : -1) * rng.range(0.5, 1.5))
    }
  })

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3))
  geometry.setAttribute('aN0', new BufferAttribute(attrs.aN0, 3))
  geometry.setAttribute('aQ0', new BufferAttribute(attrs.aQ0, 3))
  geometry.setAttribute('aN1', new BufferAttribute(attrs.aN1, 3))
  geometry.setAttribute('aQ1', new BufferAttribute(attrs.aQ1, 3))
  for (const name of ['aT', 'aBorn', 'aSnap', 'aMade', 'aKind', 'aShade'] as const) {
    geometry.setAttribute(name, new BufferAttribute(attrs[name], 1))
  }
  return { geometry }
}

function createMaterial() {
  return new ShaderMaterial({
    uniforms: {
      uFNuc: { value: 1 },
      uFQ: { value: 1 },
      uK: { value: -NEVER },
      uCloud: { value: 1 },
      uOpacity: { value: 1 },
      uViewportHeight: { value: 1000 },
      uPixelRatio: { value: 1 },
      uSpin: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aN0;
      attribute vec3 aQ0;
      attribute vec3 aN1;
      attribute vec3 aQ1;
      attribute float aT;
      attribute float aBorn;
      attribute float aSnap;
      attribute float aMade;
      attribute float aKind;
      attribute float aShade;
      uniform float uFNuc;
      uniform float uFQ;
      uniform float uK;
      uniform float uCloud;
      uniform float uViewportHeight;
      uniform float uPixelRatio;
      uniform float uSpin;
      varying vec3 vColor;
      void main() {
        if (uK < aBorn || uK >= aSnap) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          gl_PointSize = 0.0;
          return;
        }
        vec3 q0 = aQ0;
        vec3 q1 = aQ1;
        if (int(aKind + 0.5) == ${KIND_CLOUD}) {
          // The gluon haze churns (each sample circling at its own rate) without changing shape.
          float r = uSpin * (abs(aShade) - 1.0) * 3.0;
          q0 = vec3(cos(r) * aQ0.x - sin(r) * aQ0.z, aQ0.y, sin(r) * aQ0.x + cos(r) * aQ0.z);
          q1 = q0;
        }
        vec3 a = aN0 * uFNuc + q0 * uFQ;
        vec3 b = aN1 * uFNuc + q1 * uFQ;
        vec3 at = mix(a, b, aT);
        int kind = int(aKind + 0.5);
        float wave = 1.0;
        if (kind == ${KIND_STRING}) {
          // The colour field is not a rigid rod: it quivers like a plucked
          // string pinned at its quarks, and energy runs along it.
          vec3 along = b - a;
          float len = length(along);
          vec3 side = normalize(cross(along, vec3(0.37, 0.81, 0.45)) + 1e-6);
          vec3 up = normalize(cross(along, side) + 1e-6);
          float phase = aSnap * 37.0;
          float pinned = sin(3.14159265 * aT);
          float t = uSpin * 5.0;
          at += len * 0.035 * pinned * (side * sin(aT * 9.0 + t + phase) + up * sin(aT * 14.0 - t * 1.3 + phase * 1.7));
          wave = 0.55 + 0.75 * pow(0.5 + 0.5 * sin(aT * 11.0 - t * 2.0 + phase), 2.0);
        }
        vec4 mv = modelViewMatrix * vec4(at, 1.0);
        gl_Position = projectionMatrix * mv;
        float perUnit = projectionMatrix[1][1] * uViewportHeight * 0.5 / max(-mv.z, 1e-6);
        // Minimum sizes are in CSS pixels, so 1x and 3x screens match.
        float minPx = 1.5 * uPixelRatio;
        if (kind == ${KIND_STRING}) {
          // Tension is constant, so the field glows evenly, flaring just before it snaps.
          float strain = clamp(length(b - a) / ${BREAK_LENGTH.toFixed(3)}, 0.0, 1.0);
          float px = 0.16 * perUnit;
          gl_PointSize = max(px, 2.0 * minPx);
          vColor = vec3(1.0, 0.5, 0.2) * aShade * wave * (0.3 + 0.6 * strain * strain * strain * strain) * min(1.0, px / (2.0 * minPx));
        } else if (kind == ${KIND_BEAD}) {
          // A freshly made quark flashes with the energy of the string that made it.
          float flash = 1.0 + 7.0 * exp(-(uK - aMade) * 7.0);
          gl_PointSize = max(0.2 * perUnit, 4.0 * uPixelRatio) * (1.0 + 1.5 * exp(-(uK - aMade) * 9.0));
          vColor = vec3(1.0, 0.86, 0.66) * 1.3 * flash;
        } else {
          float px = 0.05 * perUnit;
          gl_PointSize = max(px, minPx);
          vec3 tint = aShade > 0.0 ? vec3(1.0, 0.55, 0.38) : vec3(0.62, 0.74, 1.0);
          vColor = tint * abs(aShade) * 0.14 * uCloud * min(1.0, px / minPx);
        }
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying vec3 vColor;
      void main() {
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0) discard;
        // A tight bright core inside a soft halo, so strings read as glowing plasma.
        gl_FragColor = vec4(vColor * (exp(-r2 * 16.0) + 0.22 * exp(-r2 * 3.0)) * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

export function Nucleus() {
  const group = useRef<Group>(null)
  const res = useMemo(() => ({ ...build(sessionSeed), material: createMaterial() }), [])

  useEffect(
    () => () => {
      res.geometry.dispose()
      res.material.dispose()
    },
    [res],
  )

  useFrame((state) => {
    const p = getProgress()
    const g = group.current
    if (!g) return
    const stage = stageTransition(p, ...NUCLEUS_WINDOW)
    g.visible = stage.visible
    if (!stage.visible) return
    g.scale.setScalar(stage.scale)
    const t = timeAt(p)
    const u = res.material.uniforms
    u.uFNuc.value = escapeFactor(p, t, alphaOmega, RELEASE_ALPHA)
    u.uFQ.value = escapeFactor(p, t, protonOmega, RELEASE_PROTON)
    // Before the protons let go the original strings are always shown; after, K counts e-folds since.
    const k = stretchK(p) - K_PROTON
    u.uK.value = p >= RELEASE_PROTON ? k : -NEVER / 2
    // A freed nucleon's haze spreads over a growing volume and fades.
    u.uCloud.value = p >= RELEASE_PROTON ? Math.exp(-0.9 * k) : 1
    u.uOpacity.value = stage.opacity
    u.uViewportHeight.value = state.size.height * state.viewport.dpr
    u.uPixelRatio.value = state.viewport.dpr
    u.uSpin.value = p * 80
  })

  return (
    <group ref={group}>
      <points geometry={res.geometry} material={res.material} frustumCulled={false} />
    </group>
  )
}
