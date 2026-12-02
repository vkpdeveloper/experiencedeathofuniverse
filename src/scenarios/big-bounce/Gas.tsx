import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, type Points, ShaderMaterial } from 'three'
import { createRng, deriveSeed } from '../../engine/random'
import type { GalaxyInstances } from '../../engine/universe/cosmicWeb'
import { getProgress } from '../../engine/timeline'
import { getLook } from './look'

/** Two clouds per future galaxy: one main clump and a smaller one falling in. */
const PER_GALAXY = 2

/**
 * The dark ages, between first light and the first stars. Hydrogen falls into
 * the clumps of dark matter that will become galaxies, heats up as it falls,
 * and cools by glowing in the red H-alpha line (and ultraviolet Lyman-alpha,
 * which no eye could see). In reality this glow is far too faint to see; its
 * brightness is boosted so the collapse can be watched. Clouds start large and
 * diffuse, then shrink and brighten toward the spot where stars will ignite.
 */
export function Gas({ web, seed }: { web: GalaxyInstances; seed: number }) {
  const points = useRef<Points>(null)
  const geometry = useMemo(() => {
    const rng = createRng(deriveSeed(seed, 'dark-ages-gas'))
    const count = web.count * PER_GALAXY
    const centres = new Float32Array(count * 3)
    const drifts = new Float32Array(count * 3)
    const sizes = new Float32Array(count)
    const glows = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      const host = Math.floor(i / PER_GALAXY)
      for (let k = 0; k < 3; k++) {
        centres[i * 3 + k] = web.offsets[host * 3 + k]
        // Where the cloud starts, relative to its galaxy-to-be (comoving Mpc).
        drifts[i * 3 + k] = rng.normal() * (i % PER_GALAXY === 0 ? 0.25 : 0.6)
      }
      sizes[i] = rng.range(0.5, 1.3) * (i % PER_GALAXY === 0 ? 1 : 0.6)
      glows[i] = 0.5 + rng.next() ** 2 * 1.5
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(centres, 3))
    g.setAttribute('drift', new BufferAttribute(drifts, 3))
    g.setAttribute('size', new BufferAttribute(sizes, 1))
    g.setAttribute('glow', new BufferAttribute(glows, 1))
    return g
  }, [web, seed])

  const material = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: {
          uOpacity: { value: 0 },
          uCollapse: { value: 0 },
          uSpacing: { value: 1 },
          uViewportHeight: { value: 1000 },
          uPixelRatio: { value: 1 },
        },
        vertexShader: /* glsl */ `
          attribute vec3 drift;
          attribute float size;
          attribute float glow;
          uniform float uCollapse;
          uniform float uSpacing;
          uniform float uViewportHeight;
          uniform float uPixelRatio;
          varying float vLight;
          void main() {
            // Each cloud falls toward its centre and shrinks as it does.
            float fall = 1.0 - 0.85 * uCollapse;
            vec3 p = (position + drift * fall) * uSpacing;
            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            gl_Position = projectionMatrix * mv;
            float world = size * mix(1.0, 0.5, uCollapse);
            float px = world * projectionMatrix[1][1] * uViewportHeight * 0.5 / max(-mv.z, 1e-3) / uPixelRatio;
            // Denser gas glows brighter; very close clouds fade so they never fill the lens.
            float lens = 1.0 - smoothstep(120.0, 260.0, px);
            vLight = glow * (0.35 + 1.8 * uCollapse * uCollapse) * lens * min(1.0, px / 2.0);
            gl_PointSize = clamp(px, 2.0, 260.0) * uPixelRatio;
            if (mv.z > 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uOpacity;
          varying float vLight;
          void main() {
            vec2 d = gl_PointCoord * 2.0 - 1.0;
            float r2 = dot(d, d);
            if (r2 > 1.0) discard;
            float soft = exp(-r2 * 3.5) - exp(-3.5);
            // H-alpha red with a warmer core where the gas is densest.
            vec3 col = mix(vec3(0.85, 0.16, 0.24), vec3(1.0, 0.45, 0.4), exp(-r2 * 10.0));
            gl_FragColor = vec4(col * soft * vLight * uOpacity * 0.09, 1.0);
          }
        `,
        transparent: true,
        depthWrite: false,
        depthTest: false,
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
    u.uOpacity.value = look.gasOpacity
    u.uCollapse.value = look.gasCollapse
    u.uSpacing.value = look.newWebSpacing
    u.uViewportHeight.value = state.size.height * state.viewport.dpr
    u.uPixelRatio.value = state.viewport.dpr
    if (points.current) points.current.visible = look.gasOpacity > 0.002
  })

  return <points ref={points} geometry={geometry} material={material} frustumCulled={false} />
}
