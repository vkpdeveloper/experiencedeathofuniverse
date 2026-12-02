import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, ShaderMaterial, type Group, type Texture } from 'three'
import { createRng, deriveSeed, type Rng } from '../../engine/random'
import { smoothstep } from '../../engine/mapping'
import { frame, placeGroup, viewBand } from './frame'
import { STREAK_FRAGMENT, STREAK_VERTEX, tearUniforms, TEAR_GLSL } from './glsl'
import {
  BOHR,
  BOND_UNBIND,
  FERMI,
  HBOND_UNBIND,
  HOH_ANGLE,
  NUCLEON_RADIUS,
  NUCLEUS_RADIUS,
  NUCLEUS_UNBIND,
  OH_BOND,
  PROTON_UNBIND,
  RIP_FACTOR,
} from './physics'

// One water molecule from the ocean (units: Bohr radius, 0.53 Å), then its
// oxygen nucleus (units: fm). Electrons are drawn as their probability
// clouds (hydrogen-like orbitals with Slater effective charges); a point of
// the cloud at radius r lets go when the time left is 0.28 of the classical
// orbital period there, so clouds fray from the outside in. Bonds go first
// (~3e-15 s before the end), then valence electrons, then the 1s core, then
// the nucleus and finally the quarks inside each proton and neutron.
// The dossier flags these microscopic timings as order of magnitude only.

const vertexShader = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  ${TEAR_GLSL}
  ${STREAK_VERTEX}
  attribute vec3 anchor;     // parent (nucleus or nucleon) position
  attribute float anchorRelease;
  attribute float release;   // log10 time left when this point lets go of its parent
  attribute vec3 color;
  attribute float size;
  uniform float uSizeScale;
  uniform float uMinPx;
  uniform float uMaxPx;
  varying vec3 vColor;

  vec3 pointAt(float logDt) {
    return anchor * stretchOf(anchorRelease - logDt) + position * stretchOf(release - logDt);
  }

  void main() {
    vec3 now = pointAt(uLogDt);
    vec4 mv = modelViewMatrix * vec4(now, 1.0);
    gl_Position = projectionMatrix * mv;
    vec4 clipBefore = projectionMatrix * modelViewMatrix * vec4(pointAt(uLogDt + uLookback), 1.0);
    float px = size * uSizeScale * length(modelMatrix[0].xyz) * projectionMatrix[1][1] * uResolution.y * 0.5 / max(-mv.z, 1e-6);
    // Markers stay compact glows up close (the nuclei are far smaller than drawn).
    px = min(px, uMaxPx * uPixelRatio);
    float minPx = uMinPx * uPixelRatio;
    float dim = clamp(px / minPx, 0.0, 1.0);
    float spread = setStreak(gl_Position, clipBefore, max(px, minPx));
    #include <logdepthbuf_vertex>
    // A torn cloud thins out as it spreads.
    float k = stretchOf(release - uLogDt);
    vColor = color * redshiftTint(now) * dim * spread / (k * k);
  }
`

const fragmentShader = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  ${STREAK_FRAGMENT}
  uniform float uOpacity;
  varying vec3 vColor;
  void main() {
    #include <logdepthbuf_fragment>
    float shape = streakShape();
    if (shape <= 0.0) discard;
    gl_FragColor = vec4(vColor * shape * uOpacity, 1.0);
  }
`

type Cloud = {
  anchor: number[]
  anchorRelease: number[]
  position: number[]
  release: number[]
  color: number[]
  size: number[]
}

const emptyCloud = (): Cloud => ({ anchor: [], anchorRelease: [], position: [], release: [], color: [], size: [] })

function toGeometry(c: Cloud) {
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(c.position), 3))
  g.setAttribute('anchor', new BufferAttribute(new Float32Array(c.anchor), 3))
  g.setAttribute('anchorRelease', new BufferAttribute(new Float32Array(c.anchorRelease), 1))
  g.setAttribute('release', new BufferAttribute(new Float32Array(c.release), 1))
  g.setAttribute('color', new BufferAttribute(new Float32Array(c.color), 3))
  g.setAttribute('size', new BufferAttribute(new Float32Array(c.size), 1))
  return g
}

const BOHR_PERIOD = 1.52e-16 // s, ground state of hydrogen
const log10 = Math.log10
const ELECTRON = [0.42, 0.6, 1]

/** Radius from a Slater orbital r^(n-1) e^(-zeta r): radial density r^(2n) e^(-2 zeta r), a Gamma(2n+1) draw. */
function slaterRadius(rng: Rng, n: number, zeta: number) {
  let prod = 1
  for (let i = 0; i < 2 * n + 1; i++) prod *= 1 - rng.next()
  return -Math.log(prod) / (2 * zeta)
}

function addOrbital(
  cloud: Cloud,
  rng: Rng,
  opts: { anchor: number[]; anchorRelease: number; n: number; zEff: number; electrons: number; points: number; axis?: 0 | 1 | 2 },
) {
  const zeta = opts.zEff / opts.n
  const weight = (opts.electrons / opts.points) * 520
  for (let i = 0; i < opts.points; i++) {
    const r = slaterRadius(rng, opts.n, zeta)
    let dir = rng.direction()
    // p orbitals: angular density cos²θ about their axis (rejection sampling).
    if (opts.axis !== undefined) while (rng.next() > dir[opts.axis] ** 2) dir = rng.direction()
    cloud.anchor.push(...opts.anchor)
    cloud.anchorRelease.push(opts.anchorRelease)
    cloud.position.push(dir[0] * r, dir[1] * r, dir[2] * r)
    // Classical orbit in a Z_eff/r potential: P = P_Bohr r^1.5 / sqrt(Z_eff).
    cloud.release.push(log10(RIP_FACTOR * BOHR_PERIOD * Math.max(r, 0.02) ** 1.5 / Math.sqrt(opts.zEff)))
    const w = weight * (0.6 + 0.8 * rng.next())
    cloud.color.push(ELECTRON[0] * w, ELECTRON[1] * w, ELECTRON[2] * w)
    cloud.size.push(0.03)
  }
}

function makeMolecule(seed: number) {
  const rng = createRng(deriveSeed(seed, 'big-rip-water'))
  const cloud = emptyCloud()
  const bond = log10(BOND_UNBIND)
  const half = HOH_ANGLE / 2
  const hydrogens = [
    [Math.sin(half) * OH_BOND, Math.cos(half) * OH_BOND, 0],
    [-Math.sin(half) * OH_BOND, Math.cos(half) * OH_BOND, 0],
  ]
  // Oxygen: 1s² (Z_eff 7.66), 2s² (4.49), 2p⁴ (4.45) (Clementi & Raimondi 1963).
  const o = [0, 0, 0]
  addOrbital(cloud, rng, { anchor: o, anchorRelease: bond, n: 1, zEff: 7.66, electrons: 2, points: 4000 })
  addOrbital(cloud, rng, { anchor: o, anchorRelease: bond, n: 2, zEff: 4.49, electrons: 2, points: 7000 })
  addOrbital(cloud, rng, { anchor: o, anchorRelease: bond, n: 2, zEff: 4.45, electrons: 2, points: 7000, axis: 2 })
  addOrbital(cloud, rng, { anchor: o, anchorRelease: bond, n: 2, zEff: 4.45, electrons: 1, points: 3500, axis: 0 })
  addOrbital(cloud, rng, { anchor: o, anchorRelease: bond, n: 2, zEff: 4.45, electrons: 1, points: 3500, axis: 1 })
  // Hydrogen 1s, slightly contracted in the bond (zeta ~1.2).
  for (const h of hydrogens) {
    addOrbital(cloud, rng, { anchor: h, anchorRelease: bond, n: 1, zEff: 1.2, electrons: 1, points: 10000 })
  }
  // Nuclei: bright points (they are 10⁵ times smaller than the clouds).
  for (const anchor of [o, ...hydrogens]) {
    const heavy = anchor === o
    cloud.anchor.push(...anchor)
    cloud.anchorRelease.push(bond)
    cloud.position.push(0, 0, 0)
    cloud.release.push(-60)
    cloud.color.push(...(heavy ? [5, 4.2, 3.4] : [3, 2.4, 1.9]))
    cloud.size.push(heavy ? 0.16 : 0.1)
  }
  addNeighbours(cloud, rng, hydrogens)
  return toGeometry(cloud)
}

/**
 * The liquid around it: ~1,300 neighbouring molecules within 40 Bohr (water
 * has 33 molecules per nm³, nearest neighbours 2.8 Å apart). Each is drawn as
 * three soft glows, its oxygen and two hydrogens. The hydrogen bonds holding
 * them together go ~5e-14 s before the end, before any molecule breaks.
 */
function addNeighbours(cloud: Cloud, rng: Rng, hydrogens: number[][]) {
  const spacing = 5.3
  const centres: number[][] = []
  let tries = 0
  while (centres.length < 1300 && tries++ < 60_000) {
    const [dx, dy, dz] = rng.direction()
    const r = spacing + (40 - spacing) * Math.cbrt(rng.next())
    const c = [dx * r, dy * r, dz * r]
    if (centres.every((o) => Math.hypot(o[0] - c[0], o[1] - c[1], o[2] - c[2]) > spacing * 0.92)) centres.push(c)
  }
  const hbond = log10(HBOND_UNBIND)
  const bond = log10(BOND_UNBIND)
  for (const c of centres) {
    // A random orientation: rotate the reference hydrogens about a random axis.
    const k = rng.direction()
    const a = rng.range(0, Math.PI * 2)
    const turn = (v: number[]) => {
      const dot = k[0] * v[0] + k[1] * v[1] + k[2] * v[2]
      const cross = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]]
      return v.map((x, i) => x * Math.cos(a) + cross[i] * Math.sin(a) + k[i] * dot * (1 - Math.cos(a)))
    }
    const parts = [
      { offset: [0, 0, 0], color: ELECTRON.map((v) => v * 1.6), size: 2.6 },
      ...hydrogens.map((h) => ({ offset: turn(h), color: ELECTRON.map((v) => v * 0.9), size: 1.7 })),
    ]
    for (const part of parts) {
      cloud.anchor.push(...c)
      cloud.anchorRelease.push(hbond)
      cloud.position.push(...part.offset)
      cloud.release.push(part.size > 2 ? -60 : bond)
      cloud.color.push(...part.color)
      cloud.size.push(part.size)
    }
  }
}

/** Oxygen-16: 8 protons and 8 neutrons packed in a ~3 fm ball, three quarks in each. */
function makeNucleus(seed: number) {
  const rng = createRng(deriveSeed(seed, 'big-rip-nucleus'))
  const fm = BOHR / FERMI // the nucleus group is in fm
  const radius = NUCLEUS_RADIUS * fm - NUCLEON_RADIUS * fm * 0.6
  const centres: number[][] = [[0, 0, 0]]
  while (centres.length < 16) {
    const [dx, dy, dz] = rng.direction()
    const r = radius * Math.cbrt(rng.next())
    const c = [dx * r, dy * r, dz * r]
    if (centres.every((o) => Math.hypot(o[0] - c[0], o[1] - c[1], o[2] - c[2]) > 1.45)) centres.push(c)
  }
  const cloud = emptyCloud()
  // Each nucleon lets go when the time left is 0.28 of its Fermi-motion
  // orbit (2πr at 0.26 c); each quark, 0.28 of a light-crossing orbit.
  const nucleusPeriodAt3fm = NUCLEUS_UNBIND / 3
  const quarkAt084 = PROTON_UNBIND / 0.84
  const quarkColors = [
    [1, 0.22, 0.18],
    [0.25, 1, 0.35],
    [0.3, 0.45, 1],
  ]
  centres.forEach((c, i) => {
    const proton = i % 2 === 0
    const r = Math.hypot(c[0], c[1], c[2])
    const nucleonRelease = log10(nucleusPeriodAt3fm * Math.max(r, 0.6))
    // The nucleon itself: a soft glow (protons warmer, neutrons cooler; an illustration).
    cloud.anchor.push(...c)
    cloud.anchorRelease.push(nucleonRelease)
    cloud.position.push(0, 0, 0)
    cloud.release.push(log10(quarkAt084 * 0.6))
    cloud.color.push(...(proton ? [1.1, 0.55, 0.42] : [0.5, 0.62, 1.05]))
    cloud.size.push(NUCLEON_RADIUS * fm * 2.4)
    for (let q = 0; q < 3; q++) {
      // The quark at the very centre is ours: the last thing left inside the horizon.
      const centreQuark = i === 0 && q === 0
      const off = centreQuark ? [0, 0, 0] : rng.direction().map((v) => v * 0.42)
      cloud.anchor.push(...c)
      cloud.anchorRelease.push(nucleonRelease)
      cloud.position.push(...off)
      // Ours is the reference point, so it never moves (or fades) relative to us.
      cloud.release.push(centreQuark ? -60 : log10(quarkAt084 * Math.max(Math.hypot(...off), 0.3)))
      cloud.color.push(...quarkColors[q].map((v) => v * 3.2))
      cloud.size.push(0.14)
    }
  })
  return toGeometry(cloud)
}

function createAtomMaterial(redshift: Texture, minPx: number, maxPx: number) {
  return new ShaderMaterial({
    uniforms: { ...tearUniforms(redshift), uOpacity: { value: 1 }, uSizeScale: { value: 1 }, uMinPx: { value: minPx }, uMaxPx: { value: maxPx } },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

export function Atom({ seed, redshift }: { seed: number; redshift: Texture }) {
  const molecule = useRef<Group>(null)
  const nucleus = useRef<Group>(null)
  const geometries = useMemo(() => ({ molecule: makeMolecule(seed), nucleus: makeNucleus(seed) }), [seed])
  const materials = useMemo(
    () => ({ molecule: createAtomMaterial(redshift, 1.4, 14), nucleus: createAtomMaterial(redshift, 2.5, 200) }),
    [redshift],
  )

  useEffect(
    () => () => {
      geometries.molecule.dispose()
      geometries.nucleus.dispose()
      materials.molecule.dispose()
      materials.nucleus.dispose()
    },
    [geometries, materials],
  )

  useFrame(() => {
    const m = molecule.current
    const n = nucleus.current
    if (!m || !n) return
    // Down to the nucleus scale, so the oxygen nucleus marker hands over to the nucleus itself.
    const moleculeFade = viewBand(-13.8, -5, 1.2)
    m.visible = moleculeFade > 0 && frame.p > 0.77
    if (m.visible) {
      placeGroup(m, 3, BOHR, [materials.molecule])
      materials.molecule.uniforms.uOpacity.value = moleculeFade
    }
    const nucleusFade = viewBand(-60, -13, 0.8)
    n.visible = nucleusFade > 0 && frame.p > 0.9
    if (n.visible) {
      placeGroup(n, 3, FERMI, [materials.nucleus])
      // The last moment fades to nothing: no light, no space, no time.
      const u = materials.nucleus.uniforms
      u.uOpacity.value = nucleusFade * (1 - smoothstep(0.997, 1, frame.p))
      // A quark has no size: as the view tracks the horizon, ours shrinks to a point of light.
      u.uMaxPx.value = 200 - 192 * smoothstep(0.972, 0.985, frame.p)
    }
  })

  return (
    <>
      <group ref={molecule}>
        <points geometry={geometries.molecule} material={materials.molecule} frustumCulled={false} />
      </group>
      <group ref={nucleus}>
        <points geometry={geometries.nucleus} material={materials.nucleus} frustumCulled={false} />
      </group>
    </>
  )
}
