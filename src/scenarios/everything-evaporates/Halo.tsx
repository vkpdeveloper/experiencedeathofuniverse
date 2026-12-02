import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, ShaderMaterial, type Points } from 'three'
import { smoothstep } from '../../engine/mapping'
import { getProgress } from '../../engine/timeline'
import { createRng, deriveSeed, type Rng } from '../../engine/random'
import { emberColor, halo, logYearsAt } from './physics'

// A supercluster-scale dark matter halo (1e17 Msun, 160 Mpc: Falcke+ 2025,
// lifetime ~1e135 yr). Dark matter makes no light; its curvature glow is shown
// as a faint ember. Lifetime goes as density^-1.5, so the dense middle goes
// first and the halo hollows out from the inside.

/** Scene units for the halo's virial radius (80 Mpc). */
export const HALO_RADIUS = 600
const COUNT = 70000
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
  const subs = Array.from({ length: 9 }, () => {
    const d = rng.direction()
    const r = rng.range(0.25, 0.85) * HALO_RADIUS
    return { c: [d[0] * r, d[1] * r, d[2] * r], size: rng.range(20, 55) }
  })
  const filaments = Array.from({ length: 4 }, () => rng.direction())

  const positions = new Float32Array(COUNT * 3)
  const logTaus = new Float32Array(COUNT)
  const brightness = new Float32Array(COUNT)
  const sizes = new Float32Array(COUNT)
  for (let i = 0; i < COUNT; i++) {
    const roll = rng.next()
    let p: number[]
    let contrast: number
    if (roll < 0.74) {
      const x = sampleNfwX(rng)
      const d = rng.direction()
      p = d.map((k, j) => k * x * rs * axes[j])
      contrast = densityContrast(x)
    } else if (roll < 0.9) {
      // Subhalos: small dense clumps (their own NFW-like cusp).
      const s = rng.pick(subs)
      const x = sampleNfwX(rng) / CONCENTRATION
      const d = rng.direction()
      p = d.map((k, j) => s.c[j] + k * x * s.size)
      contrast = 8 * densityContrast(x * CONCENTRATION)
    } else {
      // Filaments leading out to neighbouring structure.
      const f = rng.pick(filaments)
      const t = HALO_RADIUS * (0.8 + 1.6 * rng.next() ** 1.5)
      const w = 25 + 0.05 * t
      p = f.map((k) => k * t + rng.normal() * w)
      contrast = 0.15 * Math.exp(-(t - HALO_RADIUS) / HALO_RADIUS)
    }
    positions.set(p, i * 3)
    // tau ~ rho^-1.5, normalised so the halo's mean density gives 1e135 yr.
    logTaus[i] = Math.log10(halo.tau) - 1.5 * Math.log10(contrast) + rng.normal() * 0.15
    brightness[i] = Math.min(2.2, 0.6 + 0.25 * Math.log10(1 + contrast)) * rng.range(0.6, 1.2)
    sizes[i] = rng.range(1.5, 4.5)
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
      uColor: { value: new Color() },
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
      varying float vLight;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float x = uLogYears - logTau;
        float left = exp(-pow(10.0, clamp(x, -30.0, 3.0)));
        // Each clump flares briefly as its last mass goes, so a bright front
        // sweeps outward as the halo empties from the middle.
        float flare = exp(-pow((x - 0.25) / 0.12, 2.0)) * 2.5;
        vLight = brightness * (left + flare) * uGain;
        gl_PointSize = size * uPixelRatio * (0.6 + 0.4 * left + 0.5 * flare);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uColor;
      varying float vLight;
      void main() {
        #include <logdepthbuf_fragment>
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0 || vLight < 0.002) discard;
        gl_FragColor = vec4(uColor * vLight * exp(-r2 * 4.0), 1.0);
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
    mat.uniforms.uGain.value = gain * 0.22
    emberColor(1, mat.uniforms.uColor.value)
    mat.uniforms.uPixelRatio.value = state.viewport.dpr
  })

  return <points ref={points} geometry={model.geometry} material={mat} frustumCulled={false} visible={false} position={center} />
}
