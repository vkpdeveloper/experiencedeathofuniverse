import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, ShaderMaterial } from 'three'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { createRng, deriveSeed } from '../../engine/random'
import type { GalaxyInstances } from '../../engine/universe/cosmicWeb'
import { getProgress } from '../../engine/timeline'
import { getLook } from './look'

const COUNT = 14_000

/**
 * The first stars, in small clusters where the new cosmic web's galaxies will
 * later grow. They switch on one by one, the earliest at ~60 million years in
 * the rarest dense peaks, most after ~100-200 Myr (Bromm & Larson 2004, ARA&A 42, 79). They
 * were massive and hot, ~50,000-100,000 K at the surface, so they shine
 * blue-white. Each point is a cluster, drawn large enough to see from Mpc away.
 */
export function FirstStars({ web, seed }: { web: GalaxyInstances; seed: number }) {
  const geometry = useMemo(() => {
    const rng = createRng(deriveSeed(seed, 'first-stars'))
    const positions = new Float32Array(COUNT * 3)
    const colors = new Float32Array(COUNT * 3)
    const sizes = new Float32Array(COUNT)
    const births = new Float32Array(COUNT)
    for (let i = 0; i < COUNT; i++) {
      const host = rng.int(0, web.count)
      const spread = 0.06
      for (let k = 0; k < 3; k++) positions[i * 3 + k] = web.offsets[host * 3 + k] + rng.normal() * spread
      const rgb = blackbodyRgb(10 ** rng.range(4.5, 5.0))
      const brightness = 1 + 2.5 * rng.next() ** 3
      colors.set([rgb[0] * brightness, rgb[1] * brightness, rgb[2] * brightness], i * 3)
      sizes[i] = rng.range(0.12, 0.35)
      // log10(years) of birth: a rare few from ~60 Myr, most between 1e8 and 6e8 years.
      births[i] = 7.8 + 0.95 * rng.next() ** 0.8
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(positions, 3))
    g.setAttribute('color', new BufferAttribute(colors, 3))
    g.setAttribute('size', new BufferAttribute(sizes, 1))
    g.setAttribute('birth', new BufferAttribute(births, 1))
    return g
  }, [web, seed])

  // The engine's star shader, extended with a per-star birth time.
  const material = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: {
          uOpacity: { value: 0 },
          uAge: { value: 0 },
          uSpacing: { value: 1 },
          uViewportHeight: { value: 1000 },
          uPixelRatio: { value: 1 },
        },
        vertexShader: /* glsl */ `
          attribute float size;
          attribute float birth;
          attribute vec3 color;
          uniform float uAge;
          uniform float uSpacing;
          uniform float uViewportHeight;
          uniform float uPixelRatio;
          varying vec3 vColor;
          varying float vDim;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position * uSpacing, 1.0);
            gl_Position = projectionMatrix * mv;
            // CSS pixels, so clusters look the same on 1x and 3x screens.
            float px = size * projectionMatrix[1][1] * uViewportHeight * 0.5 / -mv.z / uPixelRatio;
            vDim = clamp(px / 1.6, 0.0, 1.0);
            vDim *= vDim;
            // Ignition: a quick brightening as each cluster's first stars switch on.
            vDim *= smoothstep(birth, birth + 0.05, uAge);
            gl_PointSize = clamp(px, 1.6, 40.0) * uPixelRatio;
            vColor = color;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uOpacity;
          varying vec3 vColor;
          varying float vDim;
          void main() {
            vec2 d = gl_PointCoord * 2.0 - 1.0;
            float r2 = dot(d, d);
            if (r2 > 1.0) discard;
            float core = exp(-r2 * 7.0);
            float halo = 0.12 * exp(-r2 * 2.0);
            gl_FragColor = vec4(vColor * (core + halo) * vDim * uOpacity, 1.0);
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    [],
  )

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useFrame((state) => {
    const look = getLook(getProgress())
    const u = material.uniforms
    u.uOpacity.value = look.firstStarsOpacity
    u.uAge.value = look.newAge
    u.uSpacing.value = look.newWebSpacing
    u.uViewportHeight.value = state.size.height * state.viewport.dpr
    u.uPixelRatio.value = state.viewport.dpr
  })

  return <points geometry={geometry} material={material} frustumCulled={false} />
}
