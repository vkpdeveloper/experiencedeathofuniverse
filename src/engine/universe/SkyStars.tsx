import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, ShaderMaterial } from 'three'
import { blackbodyRgb } from '../physics/blackbody'
import { createRng, deriveSeed } from '../random'
import { sampleStellarTemperature } from './makeGalaxy'

/**
 * The night sky from inside a galaxy: stars at infinity (they never get
 * closer when you zoom) with a Milky Way band along a random galactic plane.
 * Brightness follows a power law, like real apparent magnitudes.
 */
export function createSkyStarsMaterial() {
  return new ShaderMaterial({
    uniforms: { uOpacity: { value: 1 }, uPixelRatio: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute vec3 color;
      attribute float size;
      uniform float uPixelRatio;
      varying vec3 vColor;
      void main() {
        // Direction only: rotates with the camera and the parent group, never translates.
        vec4 p = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0);
        gl_Position = p;
        gl_PointSize = size * uPixelRatio;
        vColor = color;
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
    depthTest: false,
    blending: AdditiveBlending,
  })
}

export function SkyStars({
  seed,
  count = 16000,
  material,
  pole: fixedPole,
}: {
  seed: number
  count?: number
  material: ShaderMaterial
  /** The axis of the galactic plane. Random (from the seed) unless given. */
  pole?: [number, number, number]
}) {
  const geometry = useMemo(() => {
    const rng = createRng(deriveSeed(seed, 'sky-stars'))
    const pole = fixedPole ?? rng.direction()
    // Basis for the galactic plane.
    const ref = Math.abs(pole[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]
    const u = normalize(cross(pole, ref))
    const v = cross(pole, u)
    const positions = new Float32Array(count * 3)
    const colors = new Float32Array(count * 3)
    const sizes = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      let dir: number[]
      const inBand = rng.next() < 0.55
      if (inBand) {
        const lon = rng.range(0, Math.PI * 2)
        const lat = rng.normal() * 0.12
        const cl = Math.cos(lat)
        dir = [0, 1, 2].map((k) => cl * (Math.cos(lon) * u[k] + Math.sin(lon) * v[k]) + Math.sin(lat) * pole[k])
      } else {
        dir = rng.direction()
      }
      positions.set([dir[0] * 100, dir[1] * 100, dir[2] * 100], i * 3)
      const rgb = blackbodyRgb(sampleStellarTemperature(rng.next))
      // Number counts rise ~4x per magnitude, so most stars are faint.
      const flux = 0.06 + 2.2 * rng.next() ** 9
      const faintBand = inBand ? 0.6 : 1
      colors.set([rgb[0] * flux * faintBand, rgb[1] * flux * faintBand, rgb[2] * flux * faintBand], i * 3)
      sizes[i] = 1.5 + Math.min(flux, 1.5) * 2.5
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(positions, 3))
    g.setAttribute('color', new BufferAttribute(colors, 3))
    g.setAttribute('size', new BufferAttribute(sizes, 1))
    return g
  }, [seed, count, fixedPole])

  useEffect(() => () => geometry.dispose(), [geometry])
  useFrame((state) => {
    material.uniforms.uPixelRatio.value = state.viewport.dpr
  })

  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={-1000} />
}

function cross(a: number[], b: number[]) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
function normalize(a: number[]) {
  const l = Math.hypot(a[0], a[1], a[2])
  return a.map((x) => x / l)
}
