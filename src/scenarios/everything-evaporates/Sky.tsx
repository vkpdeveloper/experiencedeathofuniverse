import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, ShaderMaterial } from 'three'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { createRng, deriveSeed } from '../../engine/random'
import { sampleStellarTemperature } from '../../engine/universe/makeGalaxy'
import { getProgress } from '../../engine/timeline'
import { EMBER_K, progressAtLog } from './physics'

// The sky at infinity. Today: a galaxy's stars with a Milky Way band. Each
// star burns out on its own schedule and leaves a remnant (white dwarf,
// neutron star or black hole); dark planets and brown dwarfs join them. Once
// the curvature glow is switched on, every remnant shows as a faint ember that
// winks out with a small flash when its own lifetime runs out.

const STARS = 15000
/** Faint unresolved stars that make the Milky Way's diffuse glow. */
const BAND = 60000
const DARK_BODIES = 6000

// Remnant types: 0 white dwarf, 1 neutron star, 2 black hole, 3 planet or brown dwarf.
function remnantEndLog(type: number, u: number) {
  switch (type) {
    // White dwarfs 0.6-1.3 Msun: rho ~ M^2, tau ~ rho^-1.5 ~ M^-3, from 3.3e78 yr at 1.3 Msun.
    case 0: return 78.52 + 3 * Math.log10(1.3 / (0.6 + 0.7 * u))
    // Neutron stars 1.2-2 Msun: around 1.1e68 yr (Falcke+ 2025).
    case 1: return 67.85 + 0.35 * u
    // Stellar black holes 5-20 Msun: Hawking-like M^3 scaling from 1e67 yr at 1.44 Msun.
    case 2: return 67 + 3 * Math.log10((5 + 15 * u) / 1.44)
    // Planets and brown dwarfs, 1-80 g/cm^3: 1e90 yr at water density, gone at ~1%.
    default: return 90 + 0.66 - 1.5 * Math.log10(1 + 79 * u ** 3)
  }
}

export function createSkyMaterial() {
  return new ShaderMaterial({
    uniforms: {
      uProgress: { value: 0 },
      uEmberGain: { value: 0 },
      uEmber: { value: new Color(...blackbodyRgb(EMBER_K)) },
      uPixelRatio: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 color;
      attribute float size;
      attribute float starEnd;
      attribute float remnantEnd;
      attribute float glow;
      uniform float uProgress;
      uniform float uEmberGain;
      uniform float uPixelRatio;
      varying vec3 vColor;
      varying float vEmber;
      varying float vFlash;
      void main() {
        gl_Position = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0);
        float p = uProgress;
        float star = 1.0 - smoothstep(starEnd - 0.004, starEnd + 0.004, p);
        float alive = 1.0 - step(remnantEnd, p);
        float ember = glow * uEmberGain * smoothstep(starEnd, starEnd + 0.02, p) * alive;
        float since = p - remnantEnd;
        float flash = since >= 0.0 ? exp(-since / 0.0035) * glow * 3.0 : 0.0;
        vColor = color * star;
        vEmber = ember;
        vFlash = flash;
        float s = max(size * star, max(1.8 + glow * 0.6, 2.0 + 2.5 * flash) * step(0.001, ember + flash));
        gl_PointSize = s * uPixelRatio;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uEmber;
      varying vec3 vColor;
      varying float vEmber;
      varying float vFlash;
      void main() {
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0) discard;
        vec3 col = vColor + uEmber * vEmber * 0.55 + vec3(0.75, 0.85, 1.0) * vFlash * 0.5;
        gl_FragColor = vec4(col * exp(-r2 * 5.0), 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: AdditiveBlending,
  })
}

/** The galactic plane for this seed: its pole and two directions in the plane. */
export function galacticPlane(seed: number) {
  const pole = createRng(deriveSeed(seed, 'evaporates-sky')).direction()
  const ref = Math.abs(pole[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]
  const u = normalize(cross(pole, ref))
  const v = cross(pole, u)
  return { pole, u, v }
}

type SkyProps = { seed: number; material: ShaderMaterial; emberGain: (p: number) => number }

export function Sky({ seed, material, emberGain }: SkyProps) {
  const geometry = useMemo(() => {
    const rng = createRng(deriveSeed(seed, 'evaporates-sky'))
    rng.direction() // the pole, see galacticPlane
    const { pole, u, v } = galacticPlane(seed)
    const count = STARS + BAND + DARK_BODIES
    // The galactic centre sits at one longitude; star clouds vary along the band.
    const centreLon = rng.range(0, Math.PI * 2)
    const cloudPhase = rng.range(0, Math.PI * 2)
    const positions = new Float32Array(count * 3)
    const colors = new Float32Array(count * 3)
    const sizes = new Float32Array(count)
    const starEnds = new Float32Array(count)
    const remnantEnds = new Float32Array(count)
    const glows = new Float32Array(count)

    for (let i = 0; i < count; i++) {
      const isBand = i >= STARS && i < STARS + BAND
      const isStar = i < STARS + BAND
      let dir: number[]
      let bandFlux = 0
      if (isBand) {
        const lon = rng.range(0, Math.PI * 2)
        const fromCentre = Math.atan2(Math.sin(lon - centreLon), Math.cos(lon - centreLon))
        const bulge = Math.exp(-(fromCentre * fromCentre) / 0.35)
        const lat = rng.normal() * (0.045 + 0.1 * bulge) * (rng.next() < 0.3 ? 2.2 : 1)
        // A dust lane dims the middle of the band.
        const dust = 1 - 0.75 * Math.exp(-((lat / 0.018) ** 2)) * (0.6 + 0.4 * bulge)
        const clouds = 0.55 + 0.45 * Math.sin(lon * 3 + cloudPhase) * Math.sin(lon * 7.3 - cloudPhase)
        bandFlux = 0.014 * (1 + 2.5 * bulge) * clouds * dust * rng.range(0.4, 1.4)
        const cl = Math.cos(lat)
        dir = [0, 1, 2].map((k) => cl * (Math.cos(lon) * u[k] + Math.sin(lon) * v[k]) + Math.sin(lat) * pole[k])
      } else if (rng.next() < 0.55) {
        const lon = rng.range(0, Math.PI * 2)
        const lat = rng.normal() * 0.12
        const cl = Math.cos(lat)
        dir = [0, 1, 2].map((k) => cl * (Math.cos(lon) * u[k] + Math.sin(lon) * v[k]) + Math.sin(lat) * pole[k])
      } else {
        dir = rng.direction()
      }
      positions.set([dir[0] * 100, dir[1] * 100, dir[2] * 100], i * 3)

      let type = 3
      if (isStar) {
        const T = sampleStellarTemperature(rng.next)
        const rgb = blackbodyRgb(T)
        const flux = isBand ? bandFlux : 0.06 + 2.2 * rng.next() ** 9
        colors.set([rgb[0] * flux, rgb[1] * flux, rgb[2] * flux], i * 3)
        sizes[i] = isBand ? rng.range(5, 10) : 1.5 + Math.min(flux, 1.5) * 2.5
        // Main-sequence lifetime ~1e10 yr (T / 5772 K)^-11 (red dwarfs reach
        // ~1e13 yr), and each star is somewhere through its life today. Star
        // formation keeps the sky lit for a while; we cap the earliest
        // deaths at 1e9 yr so the opening sky is today's.
        const life = 1e10 * (T / 5772) ** -11
        const remaining = Math.max(1e9 * rng.range(1, 3), life * rng.range(0.05, 1))
        starEnds[i] = progressAtLog(Math.log10(1 + remaining))
        // Massive stars leave neutron stars and black holes, others white dwarfs.
        const roll = rng.next()
        type = T > 9000 && roll < 0.5 ? (roll < 0.15 ? 2 : 1) : roll < 0.012 ? 2 : roll < 0.04 ? 1 : 0
      } else {
        starEnds[i] = 0
      }
      remnantEnds[i] = progressAtLog(remnantEndLog(type, rng.next()))
      glows[i] = (type === 1 || type === 2 ? 1.4 : type === 0 ? 0.8 : 0.45) * rng.range(0.6, 1.2) * (isBand ? 0.22 : 1)
    }

    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(positions, 3))
    g.setAttribute('color', new BufferAttribute(colors, 3))
    g.setAttribute('size', new BufferAttribute(sizes, 1))
    g.setAttribute('starEnd', new BufferAttribute(starEnds, 1))
    g.setAttribute('remnantEnd', new BufferAttribute(remnantEnds, 1))
    g.setAttribute('glow', new BufferAttribute(glows, 1))
    return g
  }, [seed])

  useEffect(() => () => geometry.dispose(), [geometry])

  useFrame((state) => {
    const p = getProgress()
    material.uniforms.uProgress.value = p
    material.uniforms.uEmberGain.value = emberGain(p)
    material.uniforms.uPixelRatio.value = state.viewport.dpr
  })

  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={-1000} />
}

function cross(a: number[], b: number[]): [number, number, number] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
function normalize(a: number[]): [number, number, number] {
  const l = Math.hypot(a[0], a[1], a[2])
  return [a[0] / l, a[1] / l, a[2] / l]
}
