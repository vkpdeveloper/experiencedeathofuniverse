import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { Color, Matrix4, Mesh, PlaneGeometry, ShaderMaterial, Vector3 } from 'three'
import { smoothstep } from '../../engine/mapping'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { getProgress } from '../../engine/timeline'
import { HORIZON_FAR, horizonRadius, horizonTemperature, timeAt } from './model'
import { NOISE_GLSL } from './starSurface'

/**
 * Exposure for the glow of empty space. Its real brightness climbs by dozens
 * of orders of magnitude; this is an eye that adapts. A deep red ember from
 * ~600 K, then a white-out as the whole sky passes the brightness of the Sun's
 * surface (5,772 K) in every direction at once, then the eye catches up and
 * the sky settles into a dim blue-white.
 */
function glowLevel(kelvin: number) {
  const l = Math.log10(Math.max(kelvin, 1e-40))
  const ember = 0.07 * smoothstep(2.75, 3.25, l)
  return ember + 0.88 * whiteOut(kelvin) + 0.06 * smoothstep(3.8, 5, l)
}

/** How blinding the sky is, 0 to 1: the white-out alone. */
export function whiteOut(kelvin: number) {
  const l = Math.log10(Math.max(kelvin, 1e-40))
  return smoothstep(3.2, 3.84, l) * (1 - smoothstep(3.86, 4.5, l))
}

/**
 * The sky itself, glowing at the Gibbons-Hawking temperature of the shrinking
 * horizon: the edge of everything that can still reach the particle at the
 * origin. Drawn as the thin glowing shell it is. From far inside, that is the
 * whole sky. Late on the shell is only femtometres across, so it sweeps in
 * past the camera and closes on the proton like an iris, hotter as it shrinks.
 */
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
          uCam: { value: new Vector3() },
          uRadius: { value: HORIZON_FAR },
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
          uniform vec3 uCam;
          uniform float uRadius;
          uniform float uFlow;
          varying vec2 vNdc;
          float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

          // Light from one crossing of the shell at point h, seen along dir.
          vec3 shell(vec3 h, vec3 dir) {
            vec3 n = h / uRadius;
            // Horizon radiation is smooth; this slow mottling is artistic, so the
            // glow reads as a surface with depth and motion instead of a flat fill.
            float cells = fbm(n * 2.2 + vec3(0.0, uFlow, uFlow * 0.6));
            float fine = noise3(n * 9.0 - vec3(uFlow * 2.0, 0.0, uFlow));
            float light = 0.4 + 1.05 * cells + 0.14 * fine;
            // A thin glowing shell is brightest where the line of sight grazes it.
            float graze = min(1.0 / max(abs(dot(n, dir)), 1e-3), 7.0);
            // Brighter patches run a little hotter (bluer), dimmer ones redder.
            vec3 tint = mix(vec3(1.08, 0.97, 0.88), vec3(0.94, 1.0, 1.1), smoothstep(0.35, 0.7, cells));
            return uColor * tint * light * graze;
          }

          void main() {
            // Direction on the sky, so the glow stays put as the camera turns. The
            // near plane is used (not the far one) because with near 1e-6 and far 1e9
            // the far-plane w underflows and the division would give NaN.
            vec4 view = uInvProjection * vec4(vNdc, -1.0, 1.0);
            vec3 dir = normalize(mat3(uCameraWorld) * (view.xyz / view.w));
            float b = dot(uCam, dir);
            float c2 = dot(uCam, uCam);
            float disc = b * b - c2 + uRadius * uRadius;
            vec3 col = vec3(0.0);
            if (disc > 0.0) {
              float root = sqrt(disc);
              // Inside the shell there is one crossing ahead; outside, the near and far walls.
              float outside = step(uRadius * uRadius, c2);
              if (-b + root > 0.0) col += shell(uCam + (-b + root) * dir, dir) * mix(1.0, 0.4, outside);
              if (-b - root > 0.0) col += shell(uCam + (-b - root) * dir, dir) * 0.4;
            } else if (b < 0.0) {
              // Just past the rim: a soft edge instead of a hard cut.
              float miss = sqrt(max(c2 - b * b, 0.0)) - uRadius;
              col = uColor * 2.8 * exp(-miss / (0.05 * uRadius + 1e-4));
            }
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
    const radius = horizonRadius(p)
    // The temperature goes as 1 / radius: the closing shell brightens until it
    // winks out, far smaller than a proton.
    const closing = 1 + Math.min(4 / radius, 12) ** 0.7
    const level = glowLevel(kelvin) * closing * smoothstep(0.02, 0.2, radius)
    if (mesh.current) mesh.current.visible = level > 1e-4
    if (level <= 1e-4) return
    const [r, g, b] = blackbodyRgb(Math.max(kelvin, 500))
    const u = material.uniforms
    ;(u.uColor.value as Color).setRGB(r * level, g * level, b * level)
    ;(u.uInvProjection.value as Matrix4).copy(state.camera.projectionMatrixInverse)
    ;(u.uCameraWorld.value as Matrix4).copy(state.camera.matrixWorld)
    ;(u.uCam.value as Vector3).copy(state.camera.position)
    u.uRadius.value = radius
    u.uFlow.value = p * 14
  })

  return <mesh ref={mesh} geometry={geometry} material={material} frustumCulled={false} renderOrder={-1000} />
}
