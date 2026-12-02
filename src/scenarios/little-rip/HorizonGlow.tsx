import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { Color, Matrix4, Mesh, PlaneGeometry, ShaderMaterial } from 'three'
import { smoothstep } from '../../engine/mapping'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { getProgress } from '../../engine/timeline'
import { horizonTemperature, timeAt } from './model'
import { NOISE_GLSL } from './starSurface'

/**
 * Exposure for the glow of empty space. Its real brightness climbs by dozens
 * of orders of magnitude; this is an eye that adapts, so the sky reads as a
 * deep red ember from ~600 K and settles into a calm blue-white past ~20,000 K.
 */
export function glowLevel(kelvin: number) {
  const l = Math.log10(Math.max(kelvin, 1e-40))
  return 0.11 * smoothstep(2.75, 4.3, l) + 0.07 * smoothstep(4, 6, l)
}

/** The sky itself, glowing at the Gibbons-Hawking temperature of the shrinking horizon. */
export function HorizonGlow() {
  const mesh = useRef<Mesh>(null)
  const geometry = useMemo(() => new PlaneGeometry(2, 2), [])
  const material = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: {
          uColor: { value: new Color(0, 0, 0) },
          uInvProjection: { value: new Matrix4() },
          uCameraWorld: { value: new Matrix4() },
          uFlow: { value: 0 },
        },
        vertexShader: /* glsl */ `
          varying vec2 vNdc;
          void main() {
            vNdc = position.xy;
            gl_Position = vec4(position.xy, 0.0, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          ${NOISE_GLSL}
          uniform vec3 uColor;
          uniform mat4 uInvProjection;
          uniform mat4 uCameraWorld;
          uniform float uFlow;
          varying vec2 vNdc;
          float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
          void main() {
            // Direction on the sky, so the glow stays put as the camera turns. The
            // near plane is used (not the far one) because with near 1e-6 and far 1e9
            // the far-plane w underflows and the division would give NaN.
            vec4 view = uInvProjection * vec4(vNdc, -1.0, 1.0);
            vec3 dir = normalize(mat3(uCameraWorld) * (view.xyz / view.w));
            // Horizon radiation is smooth; this slow mottling is artistic, so the
            // glowing sky reads as depth and motion instead of a flat fill.
            float n = fbm(dir * 2.2 + vec3(0.0, uFlow, uFlow * 0.6));
            float fine = noise3(dir * 9.0 - vec3(uFlow * 2.0, 0.0, uFlow));
            float light = 0.4 + 1.05 * n + 0.14 * fine;
            // Brighter patches run a little hotter (bluer), dimmer ones redder.
            vec3 col = uColor * light * mix(vec3(1.08, 0.97, 0.88), vec3(0.94, 1.0, 1.1), smoothstep(0.35, 0.7, n));
            // A faint dither keeps the smooth glow from banding.
            col += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
            gl_FragColor = vec4(col, 1.0);
          }
        `,
        depthTest: false,
        depthWrite: false,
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
    const p = getProgress()
    const kelvin = horizonTemperature(timeAt(p))
    const level = glowLevel(kelvin)
    if (mesh.current) mesh.current.visible = level > 1e-4
    if (level <= 1e-4) return
    const [r, g, b] = blackbodyRgb(Math.max(kelvin, 500))
    const u = material.uniforms
    ;(u.uColor.value as Color).setRGB(r * level, g * level, b * level)
    ;(u.uInvProjection.value as Matrix4).copy(state.camera.projectionMatrixInverse)
    ;(u.uCameraWorld.value as Matrix4).copy(state.camera.matrixWorld)
    u.uFlow.value = p * 14
  })

  return <mesh ref={mesh} geometry={geometry} material={material} frustumCulled={false} renderOrder={-1000} />
}
