import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, type Points, ShaderMaterial, Vector3 } from 'three'
import { createRng, deriveSeed } from '../../engine/random'
import { getProgress } from '../../engine/timeline'
import { getLook } from './look'
import { NOISE_GLSL } from './noise'

const COUNT = 26_000
const R_MIN = 0.05
const R_MAX = 0.05 * 10 ** 2.5 // one zoom cycle spans 2.5 decades (see look.ts)

/**
 * Clumps of hot plasma on nested shells around the point we watch. Each
 * shell's radius is proportional to the size of space, so as space shrinks
 * the plasma pours inward, freezes at the bounce, and pours back out. Shells
 * wrap around (an infinite zoom), so the flow works over any number of decades.
 */
export function Flow({ seed }: { seed: number }) {
  const points = useRef<Points>(null)
  const geometry = useMemo(() => {
    const rng = createRng(deriveSeed(seed, 'bounce-flow'))
    const dirs = new Float32Array(COUNT * 3)
    const phases = new Float32Array(COUNT)
    const sizes = new Float32Array(COUNT)
    for (let i = 0; i < COUNT; i++) {
      dirs.set(rng.direction(), i * 3)
      phases[i] = rng.next()
      sizes[i] = 0.05 + 0.1 * rng.next() ** 2
    }
    const g = new BufferGeometry()
    // `position` holds the direction; the shader places it on its shell.
    g.setAttribute('position', new BufferAttribute(dirs, 3))
    g.setAttribute('phase', new BufferAttribute(phases, 1))
    g.setAttribute('size', new BufferAttribute(sizes, 1))
    return g
  }, [seed])

  const material = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: {
          uShift: { value: 0 },
          uLevel: { value: 0 },
          uColor: { value: new Vector3(1, 1, 1) },
          uViewportHeight: { value: 1000 },
          uPixelRatio: { value: 1 },
          uSeed: { value: (seed % 1000) * 0.013 },
        },
        vertexShader: /* glsl */ `
          ${NOISE_GLSL}
          attribute float phase;
          attribute float size;
          uniform float uShift;
          uniform float uViewportHeight;
          uniform float uPixelRatio;
          uniform float uSeed;
          varying float vLight;
          void main() {
            float f = fract(phase + uShift);
            float r = ${R_MIN.toFixed(4)} * exp(f * ${Math.log(R_MAX / R_MIN).toFixed(5)});
            vec3 p = position * r;
            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            gl_Position = projectionMatrix * mv;
            float depth = max(-mv.z, 1e-4);
            // Sizes below are in CSS pixels, so the flow looks the same on 1x and 3x screens.
            float px = size * r * projectionMatrix[1][1] * uViewportHeight * 0.5 / depth / uPixelRatio;
            gl_PointSize = clamp(px, 1.5, 180.0) * uPixelRatio;
            // Fade in and out at the ends of the zoom, and when a clump would fill the lens.
            float ends = smoothstep(0.0, 0.18, f) * (1.0 - smoothstep(0.78, 1.0, f));
            float lens = 1.0 - smoothstep(90.0, 180.0, px);
            // Clumpy, filamentary density: brightness follows noise in direction.
            float clump = smoothstep(-0.2, 0.7, fbm(position * 2.5 + vec3(uSeed)));
            vLight = ends * lens * (0.25 + clump) * min(1.0, px / 1.5) / (1.0 + px * 0.04);
            if (mv.z > 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uLevel;
          uniform vec3 uColor;
          varying float vLight;
          void main() {
            vec2 d = gl_PointCoord * 2.0 - 1.0;
            float r2 = dot(d, d);
            if (r2 > 1.0) discard;
            float soft = exp(-r2 * 4.0);
            gl_FragColor = vec4(uColor * soft * vLight * uLevel * 0.22, 1.0);
          }
        `,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: AdditiveBlending,
      }),
    [seed],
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
    u.uShift.value = look.flowShift
    u.uLevel.value = look.flowLevel
    u.uColor.value.set(...look.flowColor)
    u.uViewportHeight.value = state.size.height * state.viewport.dpr
    u.uPixelRatio.value = state.viewport.dpr
    if (points.current) points.current.visible = look.flowLevel > 0.002
  })

  return <points ref={points} geometry={geometry} material={material} frustumCulled={false} />
}
