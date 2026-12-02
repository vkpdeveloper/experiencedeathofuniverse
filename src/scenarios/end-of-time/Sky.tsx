import { useEffect, useMemo } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, ShaderMaterial, Vector3 } from 'three'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { createRng, deriveSeed } from '../../engine/random'
import { sampleStellarTemperature } from '../../engine/universe/makeGalaxy'
import { cutUniforms, CUT_GLSL } from './cut'
import { NOISE_GLSL } from './glsl'

// Nearby stars at infinity, seen from inside the star system, with the band
// of the galaxy along its disk (the xz plane). About one in twenty is a real
// kind of variable star (RR Lyrae, Cepheid, eclipsing binary) whose brightness
// changes over hours to weeks: at one day per second they visibly pulse, and
// they stop mid-pulse when time ends.

const COUNT = 9000

export function createSkyMaterial() {
  return new ShaderMaterial({
    uniforms: {
      ...cutUniforms,
      uOpacity: { value: 1 },
      uPixelRatio: { value: 1 },
      /** Days since a recent reference, for variable star phases. */
      uDays: { value: 0 },
      /** Film speed in days per second, to smear fast variations. */
      uDaysPerSecond: { value: 1 },
    },
    vertexShader: /* glsl */ `
      ${CUT_GLSL}
      attribute vec3 color;
      attribute float size;
      attribute vec3 variability; // period (days), amplitude (mag), phase
      uniform float uPixelRatio;
      uniform float uDays;
      uniform float uDaysPerSecond;
      varying vec3 vColor;
      void main() {
        vec3 viewDir = mat3(modelViewMatrix) * normalize(position);
        gl_Position = projectionMatrix * vec4(viewDir * 100.0, 1.0);
        // As far away as depth goes, so the planet and its moons cover the stars behind them.
        gl_Position.z = gl_Position.w;
        float light = 1.0;
        if (variability.y > 0.0) {
          float period = variability.x;
          float cycle = fract(uDays / period + variability.z);
          // Fast rise, slow decline, like a pulsating star's light curve.
          float wave = cycle < 0.18 ? cycle / 0.18 : 1.0 - (cycle - 0.18) / 0.82;
          float crisp = 1.0 - smoothstep(3.0, 12.0, uDaysPerSecond / period);
          light = mix(0.55, pow(10.0, -0.4 * variability.y * (1.0 - wave)), crisp);
        }
        gl_PointSize = size * uPixelRatio * (0.75 + 0.25 * light);
        vColor = color * light;
        if (cutSide(viewDir * 1e15) > 0.0) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          gl_PointSize = 0.0;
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
        gl_FragColor = vec4(vColor * exp(-r2 * 5.0) * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

/**
 * The galaxy seen from inside: the unresolved glow of its disk as a band
 * across the sky, brightest toward the centre and split by lanes of dust.
 */
export function createSkyGlowMaterial() {
  return new ShaderMaterial({
    uniforms: {
      ...cutUniforms,
      uOpacity: { value: 1 },
      /** Direction of the galaxy's centre. */
      uCentre: { value: new Vector3(1, 0, 0) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vRay;
      varying vec3 vWorld;
      void main() {
        vRay = vec3(position.x / projectionMatrix[0][0], position.y / projectionMatrix[1][1], -1.0);
        vWorld = transpose(mat3(viewMatrix)) * vRay;
        gl_Position = vec4(position.xy, 1.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${CUT_GLSL}
      ${NOISE_GLSL}
      uniform float uOpacity;
      uniform vec3 uCentre;
      varying vec3 vRay;
      varying vec3 vWorld;
      void main() {
        vec3 w = normalize(vWorld);
        // The disk is the xz plane. Nothing to draw far from it.
        float lat = abs(w.y);
        if (lat > 0.5 || cutSide(normalize(vRay) * 1e15) > 0.0) discard;
        float toCentre = dot(w, uCentre);
        float inward = smoothstep(-0.6, 1.0, toCentre);
        float band = exp(-lat / mix(0.045, 0.085, inward)) * (0.3 + 0.7 * inward * inward);
        float bulge = exp(-(1.0 - toCentre) / 0.035) * exp(-lat / 0.16);
        float clouds = fbm(w * vec3(9.0, 30.0, 9.0) + 2.0);
        float lanes = smoothstep(0.42, 0.62, fbm(w * vec3(7.0, 26.0, 7.0) + 9.0)) * exp(-lat * lat / 0.006);
        vec3 col = mix(vec3(0.62, 0.72, 1.0), vec3(1.0, 0.86, 0.68), inward) * band * (0.75 + 0.5 * clouds)
          + vec3(1.0, 0.82, 0.6) * bulge * 1.4;
        col *= 1.0 - 0.8 * lanes;
        gl_FragColor = vec4(col * 0.075 * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

// One triangle that covers the screen.
const screen = new BufferGeometry()
screen.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))

export function Sky({ seed, material, glow }: { seed: number; material: ShaderMaterial; glow: ShaderMaterial }) {
  const geometry = useMemo(() => {
    const rng = createRng(deriveSeed(seed, 'end-of-time-sky'))
    const positions = new Float32Array(COUNT * 3)
    const colors = new Float32Array(COUNT * 3)
    const sizes = new Float32Array(COUNT)
    const variability = new Float32Array(COUNT * 3)
    for (let i = 0; i < COUNT; i++) {
      const inBand = rng.next() < 0.5
      let dir: [number, number, number]
      if (inBand) {
        const lon = rng.range(0, Math.PI * 2)
        const lat = rng.normal() * 0.1
        dir = [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)]
      } else {
        dir = rng.direction()
      }
      positions.set(dir, i * 3)
      const rgb = blackbodyRgb(sampleStellarTemperature(rng.next))
      // Number counts rise ~4x per magnitude, so most stars are faint.
      const flux = (0.05 + 2.4 * rng.next() ** 10) * (inBand ? 0.6 : 1)
      colors.set([rgb[0] * flux, rgb[1] * flux, rgb[2] * flux], i * 3)
      sizes[i] = 1.4 + Math.min(flux, 1.5) * 2.6
      if (rng.next() < 0.05) {
        const type = rng.next()
        // RR Lyrae 0.3-0.9 d, classical Cepheids 2-30 d, eclipsing binaries 0.5-10 d.
        const period = type < 0.3 ? rng.range(0.3, 0.9) : type < 0.7 ? 10 ** rng.range(0.3, 1.5) : rng.range(0.5, 10)
        variability.set([period, rng.range(0.4, 1.1), rng.next()], i * 3)
      }
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(positions, 3))
    g.setAttribute('color', new BufferAttribute(colors, 3))
    g.setAttribute('size', new BufferAttribute(sizes, 1))
    g.setAttribute('variability', new BufferAttribute(variability, 3))
    return g
  }, [seed])

  useEffect(() => () => geometry.dispose(), [geometry])

  return (
    <>
      <mesh geometry={screen} material={glow} frustumCulled={false} renderOrder={-1001} />
      <points geometry={geometry} material={material} frustumCulled={false} renderOrder={-1000} />
    </>
  )
}
