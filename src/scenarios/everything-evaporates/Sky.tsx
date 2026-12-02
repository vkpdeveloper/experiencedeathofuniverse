import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  type Data3DTexture,
  type Mesh,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  Vector4,
} from 'three'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { createRng, deriveSeed } from '../../engine/random'
import { sampleStellarTemperature } from '../../engine/universe/makeGalaxy'
import { getProgress } from '../../engine/timeline'
import { EMBER_K, galaxyDissolved, logYearsAt, progressAtLog, starlightAt, yearsAt } from './physics'

// The sky at infinity. Today: a galaxy's stars with a Milky Way band. Each
// star burns out on its own schedule and leaves a remnant (white dwarf,
// neutron star or black hole); dark planets and brown dwarfs join them. Once
// the curvature glow is switched on, every remnant shows as a faint ember that
// winks out with a small flash when its own lifetime runs out. Long before
// that the galaxy itself dissolves, scattering the remnants across the sky.
// A black hole or neutron star in front bends their light: the sky behind it
// is pushed outward into a ring.

/** A compact body in front of the sky: where it is, and its Schwarzschild radius at progress p. */
export type Lens = { position: [number, number, number]; rs: (p: number) => number }

const STARS = 15000
/** Faint resolved stars in the Milky Way band (its diffuse glow is the band shader). */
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
      uDissolve: { value: 0 },
      // xyz: direction to the lens in view space, w: its Einstein angle squared (0 = none).
      uLens: { value: [new Vector4(), new Vector4()] },
    },
    vertexShader: /* glsl */ `
      attribute vec3 color;
      attribute vec3 scatter;
      attribute float size;
      attribute float starEnd;
      attribute float remnantEnd;
      attribute float glow;
      uniform float uProgress;
      uniform float uEmberGain;
      uniform float uPixelRatio;
      uniform float uDissolve;
      uniform vec4 uLens[2];
      varying vec3 vColor;
      varying float vEmber;
      varying float vFlash;
      // Where a star at direction d appears once a mass at lens.xyz bends its
      // light. A ray seen at angle theta from the mass is bent by
      // (rs / D) cot(theta / 2), so the star's true angle is
      // beta = theta - k cot(theta / 2) with k = rs / D. Solved for theta by
      // Newton's method from the small-angle answer. Returns the brightening too.
      vec3 lensed(vec3 d, vec4 lens, inout float gain) {
        if (lens.w <= 0.0) return d;
        float c = clamp(dot(d, lens.xyz), -1.0, 1.0);
        vec3 side = d - lens.xyz * c;
        float len = length(side);
        if (len < 1e-4) return d;
        float beta = acos(c);
        float k = 0.5 * lens.w;
        float theta = 0.5 * (beta + sqrt(beta * beta + 4.0 * lens.w));
        float slope = 1.0;
        for (int i = 0; i < 3; i++) {
          float s = sin(0.5 * theta);
          slope = 1.0 + 0.5 * k / (s * s);
          theta -= (theta - k * cos(0.5 * theta) / s - beta) / slope;
        }
        theta = min(theta, 3.1);
        gain *= clamp(sin(theta) / (max(sin(beta), 0.02) * slope), 1.0, 5.0);
        return lens.xyz * cos(theta) + (side / len) * sin(theta);
      }
      void main() {
        vec3 dir = mat3(modelViewMatrix) * normalize(mix(position, scatter, uDissolve));
        float gain = 1.0;
        dir = lensed(dir, uLens[0], gain);
        dir = lensed(dir, uLens[1], gain);
        gl_Position = projectionMatrix * vec4(dir, 1.0);
        float p = uProgress;
        float star = 1.0 - smoothstep(starEnd - 0.004, starEnd + 0.004, p);
        float alive = 1.0 - step(remnantEnd, p);
        float ember = glow * uEmberGain * smoothstep(starEnd, starEnd + 0.02, p) * alive;
        float since = p - remnantEnd;
        float flash = since >= 0.0 ? exp(-since / 0.0035) * glow * 3.0 : 0.0;
        vColor = color * star;
        vEmber = ember * gain;
        vFlash = flash;
        float s = max(size * star, max(1.8 + glow * 0.6 + 0.4 * (gain - 1.0), 2.0 + 2.5 * flash) * step(0.001, ember + flash));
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
    // Drawn first, in the opaque pass, and never depth tested, so it sits
    // behind every object.
    depthWrite: false,
    depthTest: false,
    blending: AdditiveBlending,
  })
}

/**
 * The Milky Way's diffuse light: a disc of star clouds with dark dust lanes
 * and a bright bulge towards the galactic centre. Brightness and colour follow
 * the galaxy's total starlight as its stars die.
 */
export function createBandMaterial(noise: Data3DTexture) {
  return new ShaderMaterial({
    uniforms: {
      uNoise: { value: noise },
      uPole: { value: new Vector3() },
      uU: { value: new Vector3() },
      uV: { value: new Vector3() },
      uCentreLon: { value: 0 },
      uColor: { value: new Color() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp sampler3D;
      uniform sampler3D uNoise;
      uniform vec3 uPole;
      uniform vec3 uU;
      uniform vec3 uV;
      uniform float uCentreLon;
      uniform vec3 uColor;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float lat = asin(clamp(dot(d, uPole), -1.0, 1.0));
        float lon = atan(dot(d, uV), dot(d, uU));
        float dl = atan(sin(lon - uCentreLon), cos(lon - uCentreLon));
        float n1 = texture(uNoise, d * 0.9 + 0.13).r;
        float n2 = texture(uNoise, d * 2.6 + 0.41).r;
        float n3 = texture(uNoise, d * 7.0 + 0.77).r;
        float toCentre = exp(-dl * dl / 1.4);
        float width = (0.06 + 0.05 * toCentre) * (0.8 + 0.5 * n1);
        float disc = exp(-pow(lat / width, 2.0));
        float clouds = 0.25 + 1.6 * pow(0.55 * n1 + 0.45 * n2, 2.2);
        float bulge = exp(-dl * dl / 0.12 - lat * lat / 0.018) * (0.7 + 0.6 * n2);
        float light = disc * clouds * (0.45 + 0.55 * toCentre) + 1.6 * bulge;
        // Dust: a lane along the middle plus ragged clouds.
        float lane = exp(-pow((lat - 0.012 * (n1 - 0.5)) / (0.016 + 0.014 * toCentre), 2.0));
        float dust = smoothstep(0.48, 0.68, 0.6 * n2 + 0.4 * n3) * exp(-pow(lat / 0.08, 2.0));
        light *= 1.0 - 0.88 * clamp(lane * (0.4 + 0.8 * n3) + 0.7 * dust, 0.0, 1.0);
        // Glowing hydrogen clouds along the disc.
        float hii = smoothstep(0.8, 0.95, n3) * smoothstep(0.5, 0.8, n2) * disc * (1.0 - lane);
        light += 0.02 * exp(-abs(lat) / 0.35);
        vec3 col = uColor * light + vec3(1.0, 0.25, 0.35) * hii * 0.25 * length(uColor);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: BackSide,
    depthWrite: false,
    depthTest: false,
    blending: AdditiveBlending,
  })
}

const BAND_SPHERE = new SphereGeometry(100, 96, 48)

/** The galactic plane for this seed: its pole and two directions in the plane. */
export function galacticPlane(seed: number) {
  const pole = createRng(deriveSeed(seed, 'evaporates-sky')).direction()
  const ref = Math.abs(pole[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]
  const u = normalize(cross(pole, ref))
  const v = cross(pole, u)
  return { pole, u, v }
}

type SkyProps = {
  seed: number
  material: ShaderMaterial
  band: ShaderMaterial
  emberGain: (p: number) => number
  /** Up to two bodies that bend the sky's light. */
  lenses: Lens[]
}

/** Brightness of the band's diffuse light today (scene exposure). */
const BAND_LIGHT = 0.22
// Colour of the remaining starlight, 3000-5800 K in 100 K steps.
const STARLIGHT_RGB = Array.from({ length: 29 }, (_, i) => blackbodyRgb(3000 + i * 100))

export function Sky({ seed, material, band, emberGain, lenses }: SkyProps) {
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
    const scatters = new Float32Array(count * 3)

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
        bandFlux = 0.05 * (1 + 1.5 * bulge) * clouds * dust * rng.range(0.4, 1.4)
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
        // Three in four stars are dim red dwarfs (2,600-3,400 K); they live
        // longest, so the sky ends faint and red.
        const redDwarf = rng.next() < (isBand ? 0.5 : 0.3)
        const T = redDwarf ? rng.range(2600, 3400) : sampleStellarTemperature(rng.next)
        const rgb = blackbodyRgb(T)
        // Red dwarfs are shown brighter than true so the last stars still read.
        const flux = (isBand ? bandFlux : 0.06 + 2.2 * rng.next() ** 9) * (redDwarf ? 3 : 1)
        colors.set([rgb[0] * flux, rgb[1] * flux, rgb[2] * flux], i * 3)
        sizes[i] = isBand ? rng.range(1.2, 2.4) : 1.5 + Math.min(flux, 1.5) * 2.5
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
      scatters.set(rng.direction(), i * 3)
      glows[i] = (type === 1 || type === 2 ? 1.4 : type === 0 ? 0.8 : 0.45) * rng.range(0.6, 1.2) * (isBand ? 0.22 : 1)
    }

    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(positions, 3))
    g.setAttribute('color', new BufferAttribute(colors, 3))
    g.setAttribute('size', new BufferAttribute(sizes, 1))
    g.setAttribute('starEnd', new BufferAttribute(starEnds, 1))
    g.setAttribute('remnantEnd', new BufferAttribute(remnantEnds, 1))
    g.setAttribute('glow', new BufferAttribute(glows, 1))
    g.setAttribute('scatter', new BufferAttribute(scatters, 3))
    band.uniforms.uPole.value.set(...pole)
    band.uniforms.uU.value.set(...u)
    band.uniforms.uV.value.set(...v)
    band.uniforms.uCentreLon.value = centreLon
    return g
  }, [seed, band])

  useEffect(() => () => geometry.dispose(), [geometry])
  const bandMesh = useRef<Mesh>(null)
  const toLens = useMemo(() => new Vector3(), [])

  useFrame((state) => {
    const p = getProgress()
    const slots: Vector4[] = material.uniforms.uLens.value
    slots.forEach((slot, i) => {
      const lens = lenses[i]
      const rs = lens ? lens.rs(p) : 0
      if (!lens || rs <= 0) {
        slot.w = 0
        return
      }
      toLens.set(...lens.position).sub(state.camera.position)
      const distance = toLens.length()
      toLens.transformDirection(state.camera.matrixWorldInverse)
      // Einstein angle squared for a source at infinity: 2 rs / D.
      slot.set(toLens.x, toLens.y, toLens.z, (2 * rs) / distance)
    })
    material.uniforms.uProgress.value = p
    material.uniforms.uEmberGain.value = emberGain(p)
    material.uniforms.uPixelRatio.value = state.viewport.dpr
    material.uniforms.uDissolve.value = galaxyDissolved(logYearsAt(p))
    const { light, colorK } = starlightAt(yearsAt(p))
    const [r, g, b] = STARLIGHT_RGB[Math.min(28, Math.max(0, Math.round((colorK - 3000) / 100)))]
    // Shown as an eye adapting to the dark would see it (light^0.3), so the
    // last red dwarfs still read before the sky goes black.
    band.uniforms.uColor.value.setRGB(r, g, b).multiplyScalar(BAND_LIGHT * light ** 0.3)
    if (bandMesh.current) bandMesh.current.visible = light > 1e-3
  })

  return (
    <>
      <mesh ref={bandMesh} geometry={BAND_SPHERE} material={band} frustumCulled={false} renderOrder={-1001} />
      <points geometry={geometry} material={material} frustumCulled={false} renderOrder={-1000} />
    </>
  )
}

function cross(a: number[], b: number[]): [number, number, number] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
function normalize(a: number[]): [number, number, number] {
  const l = Math.hypot(a[0], a[1], a[2])
  return [a[0] / l, a[1] / l, a[2] / l]
}
