import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, ShaderMaterial, type Points } from 'three'
import { smoothstep } from '../../engine/mapping'
import { getProgress } from '../../engine/timeline'
import { createRng, deriveSeed, type Rng } from '../../engine/random'
import { emberColor, halo, logYearsAt } from './physics'

// A supercluster-scale dark matter halo (1e17 Msun, 160 Mpc: Falcke+ 2025,
// lifetime ~1e135 yr). Dark matter makes no light, so its mass is drawn the
// way gravitational-lensing maps draw it: a cold blue mist. Lifetime goes as
// density^-1.5, so the dense middle goes first and the halo hollows out from
// the inside; the mass evaporating right now is shown as an ember front
// sweeping outward through the mist.

/** Scene units for the halo's virial radius (80 Mpc). */
export const HALO_RADIUS = 600
const COUNT = 90000
// NFW profile with concentration 4 (typical for the most massive halos).
const CONCENTRATION = 4
const nfwMass = (x: number) => Math.log(1 + x) - x / (1 + x)
/** Local density over the halo's mean density at x = r / r_s. */
const densityContrast = (x: number) =>
  CONCENTRATION ** 3 / (3 * nfwMass(CONCENTRATION) * Math.max(x, 0.02) * (1 + x) ** 2)

type HaloModel = { geometry: BufferGeometry; logTaus: Float32Array }

function sampleNfwX(rng: Rng) {
  // Inverse CDF by bisection on the enclosed mass within the virial radius.
  const target = rng.next() * nfwMass(CONCENTRATION)
  let lo = 0
  let hi = CONCENTRATION
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2
    if (nfwMass(mid) < target) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

function buildHalo(seed: number): HaloModel {
  const rng = createRng(deriveSeed(seed, 'evaporates-halo'))
  const rs = HALO_RADIUS / CONCENTRATION
  // Triaxial: massive halos are mildly squashed.
  const axes = [1, rng.range(0.7, 0.85), rng.range(0.55, 0.7)]
  // Hundreds of subhalos, many small and few large (dN/dM ~ M^-1.9 in
  // simulations), thicker towards the middle.
  const subs = Array.from({ length: 260 }, () => {
    const d = rng.direction()
    const r = sampleNfwX(rng) * rs * rng.range(0.6, 1.3)
    const mass = rng.next() ** 4
    return { c: [d[0] * r * axes[0], d[1] * r * axes[1], d[2] * r * axes[2]], size: 5 + 26 * Math.sqrt(mass), weight: 0.15 + mass }
  })
  const weights = subs.reduce((sum, sub) => sum + sub.weight, 0)
  function pickSub() {
    let roll = rng.next() * weights
    for (const sub of subs) {
      roll -= sub.weight
      if (roll <= 0) return sub
    }
    return subs[0]
  }
  // Filaments leading out to neighbouring structure, gently bent.
  const filaments = Array.from({ length: 5 }, () => ({ dir: rng.direction(), bend: rng.direction() }))

  const positions = new Float32Array(COUNT * 3)
  const logTaus = new Float32Array(COUNT)
  const brightness = new Float32Array(COUNT)
  const sizes = new Float32Array(COUNT)
  for (let i = 0; i < COUNT; i++) {
    const roll = rng.next()
    let p: number[]
    let contrast: number
    if (roll < 0.72) {
      // The halo has no edge: its outskirts trail off past the virial radius.
      const x = sampleNfwX(rng) * (1 + 0.3 * rng.next() ** 2)
      const d = rng.direction()
      p = d.map((k, j) => k * x * rs * axes[j])
      contrast = densityContrast(x)
    } else if (roll < 0.88) {
      // A soft-centred clump, denser than the mist around it.
      const sub = pickSub()
      const d = rng.direction()
      const x = Math.abs(rng.normal()) * 0.6
      p = d.map((k, j) => sub.c[j] + k * x * sub.size)
      const here = Math.hypot(...sub.c) / rs
      contrast = densityContrast(Math.max(here, 0.1)) * (1 + 5 * Math.exp(-x * x))
    } else {
      const f = rng.pick(filaments)
      const t = 0.6 + 1.8 * rng.next() ** 1.5
      const w = 22 + 30 * t
      p = f.dir.map((k, j) => HALO_RADIUS * (k * t + f.bend[j] * 0.18 * t * t) + rng.normal() * w)
      contrast = 0.15 * Math.exp(-(t - 1))
    }
    positions.set(p, i * 3)
    // tau ~ rho^-1.5, normalised so the halo's mean density gives 1e135 yr.
    logTaus[i] = Math.log10(halo.tau) - 1.5 * Math.log10(contrast) + rng.normal() * 0.07
    brightness[i] = rng.range(0.5, 1.1)
    sizes[i] = rng.range(1.6, 3.6)
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('logTau', new BufferAttribute(logTaus, 1))
  geometry.setAttribute('brightness', new BufferAttribute(brightness, 1))
  geometry.setAttribute('size', new BufferAttribute(sizes, 1))
  return { geometry, logTaus }
}

/**
 * Halo mass left at log10(years): every particle carries equal mass and decays
 * as exp(-t / tau_local). Tabulated once from a subsample.
 */
function massTable(logTaus: Float32Array) {
  const table = new Float32Array(321)
  for (let k = 0; k <= 320; k++) {
    const logT = 125 + k * 0.05
    let sum = 0
    let n = 0
    for (let i = 0; i < logTaus.length; i += 7) {
      sum += Math.exp(-(10 ** (logT - logTaus[i])))
      n++
    }
    table[k] = sum / n
  }
  return (logYears: number) => {
    const x = Math.min(Math.max((logYears - 125) / 0.05, 0), 320)
    const i = Math.min(Math.floor(x), 319)
    return table[i] + (table[i + 1] - table[i]) * (x - i)
  }
}

let shared: { model: HaloModel; massLeft: (logYears: number) => number; seed: number } | undefined

/** The halo for this seed, built once (the readouts need its mass curve too). */
export function haloModel(seed: number) {
  if (shared?.seed !== seed) {
    const model = buildHalo(seed)
    shared = { model, massLeft: massTable(model.logTaus), seed }
  }
  return shared
}

const material = () =>
  new ShaderMaterial({
    uniforms: {
      uLogYears: { value: 0 },
      uGain: { value: 0 },
      uMist: { value: new Color(0.2, 0.34, 1) },
      uEmber: { value: new Color() },
      uPixelRatio: { value: 1 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute float logTau;
      attribute float brightness;
      attribute float size;
      uniform float uLogYears;
      uniform float uGain;
      uniform float uPixelRatio;
      varying float vMist;
      varying float vEmber;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float x = uLogYears - logTau;
        float left = exp(-pow(10.0, clamp(x, -30.0, 3.0)));
        // Power is mass over lifetime, so each wisp glows most as it goes:
        // an ember front sweeps outward as the halo empties from the middle.
        float going = exp(-pow((x + 0.05) / 0.22, 2.0));
        vMist = brightness * left * uGain;
        vEmber = brightness * going * uGain;
        gl_PointSize = size * uPixelRatio * (0.7 + 0.3 * left + 0.5 * going);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uMist;
      uniform vec3 uEmber;
      varying float vMist;
      varying float vEmber;
      void main() {
        #include <logdepthbuf_fragment>
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0 || vMist + vEmber < 0.002) discard;
        gl_FragColor = vec4((uMist * vMist + uEmber * vEmber * 2.2) * exp(-r2 * 4.0), 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })

export function Halo({ seed, visibleFrom, center }: { seed: number; visibleFrom: number; center: [number, number, number] }) {
  const { model } = haloModel(seed)
  const mat = useMemo(() => material(), [])
  const points = useRef<Points>(null)
  useEffect(() => () => mat.dispose(), [mat])
  // Freeing GPU buffers is safe here: three re-uploads the cached geometry on remount.
  useEffect(() => () => model.geometry.dispose(), [model])

  useFrame((state) => {
    const p = getProgress()
    const gain = smoothstep(visibleFrom, visibleFrom + 0.025, p)
    if (points.current) points.current.visible = gain > 0
    mat.uniforms.uLogYears.value = logYearsAt(p)
    mat.uniforms.uGain.value = gain * 0.17
    emberColor(1.15, mat.uniforms.uEmber.value)
    mat.uniforms.uPixelRatio.value = state.viewport.dpr
  })

  return <points ref={points} geometry={model.geometry} material={mat} frustumCulled={false} visible={false} position={center} />
}
