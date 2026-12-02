import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { BackSide, type Mesh, ShaderMaterial, SphereGeometry, Vector3 } from 'three'
import { getProgress } from '../../engine/timeline'
import { getLook } from './look'
import { NOISE_GLSL } from './noise'

/**
 * The glow of space itself, drawn on a sphere that travels with the camera:
 * the heating background radiation before the bounce, the fireball, the
 * quantum grain of geometry near the bounce, and afterwards the new
 * universe's background glow with its frozen ripples.
 */
export function Sky({ seed }: { seed: number }) {
  const mesh = useRef<Mesh>(null)
  const geometry = useMemo(() => new SphereGeometry(1, 64, 32), [])
  const material = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: {
          uColor: { value: new Vector3() },
          uLevel: { value: 0 },
          uContrast: { value: 0.3 },
          uGrain: { value: 0 },
          uRipples: { value: 0 },
          uDrift: { value: 0 },
          uStretch: { value: 1 },
          uTime: { value: 0 },
          uSeed: { value: new Vector3((seed % 97) * 0.37, (seed % 89) * 0.41, (seed % 83) * 0.29) },
        },
        vertexShader: /* glsl */ `
          varying vec3 vDir;
          void main() {
            vDir = position;
            vec4 p = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0);
            gl_Position = p.xyww;
          }
        `,
        fragmentShader: /* glsl */ `
          ${NOISE_GLSL}
          uniform vec3 uColor;
          uniform float uLevel;
          uniform float uContrast;
          uniform float uGrain;
          uniform float uRipples;
          uniform float uDrift;
          uniform float uStretch;
          uniform float uTime;
          uniform vec3 uSeed;
          varying vec3 vDir;
          void main() {
            vec3 d = normalize(vDir);
            // Turbulent plasma: features stream past as space shrinks or grows.
            vec3 q = d * 2.2 + uSeed + vec3(0.0, uDrift * 0.35, uTime * 0.004);
            float turb = fbm(q + 0.6 * vec3(fbm(q * 1.3 + 4.0), fbm(q * 1.3 - 2.0), 0.0));
            // Frozen ripples: fixed after inflation, like the fluctuations in the real CMB.
            // During inflation they are drawn finer and grow to this size.
            float ripples = fbm(d * 3.2 * uStretch + uSeed * 1.7) * 0.8 + snoise(d * 12.0 * uStretch + uSeed) * 0.2;
            float n = mix(turb, ripples, uRipples);
            // Exponential contrast: dark lanes between bright, hot filaments,
            // normalised so the average brightness stays near uLevel.
            float k = uContrast * 2.6;
            vec3 col = uColor * uLevel * exp(k * n - 0.08 * k * k);
            // Quantum grain: a cellular web of geometry quanta.
            if (uGrain > 0.001) {
              vec2 f = cellular(d * 9.0 + uSeed + vec3(0.0, 0.0, uDrift * 0.05));
              float edge = 1.0 - smoothstep(0.0, 0.04, f.y - f.x);
              vec2 f2 = cellular(d * 23.0 - uSeed);
              float edge2 = 1.0 - smoothstep(0.0, 0.05, f2.y - f2.x);
              // Seen in patches that come and go, not as a wallpaper over the whole sky.
              float patches = smoothstep(-0.25, 0.45, snoise(d * 2.3 + vec3(uTime * 0.12) - uSeed));
              col += uColor * uGrain * (edge * 0.2 + edge2 * 0.2) * patches * (0.3 + uLevel);
            }
            gl_FragColor = vec4(col, 1.0);
          }
        `,
        side: BackSide,
        depthWrite: false,
        depthTest: false,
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
    u.uColor.value.set(...look.skyColor)
    u.uLevel.value = look.skyLevel
    u.uContrast.value = look.skyContrast
    u.uGrain.value = look.skyGrain
    u.uRipples.value = look.skyRipples
    u.uDrift.value = look.skyDrift
    u.uStretch.value = look.skyStretch
    u.uTime.value = state.clock.elapsedTime
    if (mesh.current) mesh.current.visible = look.skyLevel > 0.002 || look.skyGrain > 0.002
  })

  return <mesh ref={mesh} geometry={geometry} material={material} frustumCulled={false} renderOrder={-2000} />
}
