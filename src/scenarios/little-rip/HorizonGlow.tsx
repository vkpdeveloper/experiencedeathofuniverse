import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { Color, PlaneGeometry, ShaderMaterial } from 'three'
import { smoothstep } from '../../engine/mapping'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { getProgress } from '../../engine/timeline'
import { horizonTemperature, timeAt } from './model'

/**
 * Exposure for the glow of empty space. Its real brightness climbs by dozens
 * of orders of magnitude; this is an eye that adapts, so the sky reads as a
 * deep red ember from ~600 K and settles into a calm blue-white past ~20,000 K.
 */
export function glowLevel(kelvin: number) {
  const l = Math.log10(Math.max(kelvin, 1e-40))
  return 0.22 * smoothstep(2.75, 4.3, l) + 0.08 * smoothstep(4.3, 10, l)
}

/** The sky itself, glowing at the Gibbons-Hawking temperature of the shrinking horizon. */
export function HorizonGlow() {
  const geometry = useMemo(() => new PlaneGeometry(2, 2), [])
  const material = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: { uColor: { value: new Color(0, 0, 0) } },
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = vec4(position.xy, 0.0, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          varying vec2 vUv;
          float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
          void main() {
            // A faint dither keeps the smooth glow from banding.
            float n = (hash(gl_FragCoord.xy) - 0.5) / 255.0;
            gl_FragColor = vec4(uColor + n, 1.0);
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

  useFrame(() => {
    const kelvin = horizonTemperature(timeAt(getProgress()))
    const level = glowLevel(kelvin)
    const [r, g, b] = blackbodyRgb(Math.max(kelvin, 500))
    ;(material.uniforms.uColor.value as Color).setRGB(r * level, g * level, b * level)
  })

  return <mesh geometry={geometry} material={material} frustumCulled={false} renderOrder={-1000} />
}
