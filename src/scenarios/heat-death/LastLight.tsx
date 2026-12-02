import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { AdditiveBlending, Color, PlaneGeometry, ShaderMaterial } from 'three'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { smoothstep } from '../../engine/mapping'
import { getProgress } from '../../engine/timeline'
import { CENTRAL_BH_ETA, etaAt, FLASH_PROGRESS } from './model'

/**
 * The central supermassive black hole, drawn only once it is the last thing
 * left: a faint marker, its final Hawking flash, and the shell of that light
 * spreading out and reddening into nothing. Sits at the centre of the merged
 * galaxy (the parent group's origin).
 */
export function LastLight() {
  const geometry = useMemo(() => new PlaneGeometry(1, 1), [])
  const material = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: {
          uExtent: { value: 0.003 },
          uMarker: { value: 0 },
          uRipple: { value: 0 },
          uPhase: { value: 0 },
          uFlash: { value: 0 },
          uShellRadius: { value: 0 },
          uShell: { value: 0 },
          uShellColor: { value: new Color() },
        },
        vertexShader: /* glsl */ `
          uniform float uExtent;
          varying vec2 vWorld;
          void main() {
            vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
            vWorld = position.xy * 2.0 * uExtent;
            mv.xy += vWorld;
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uMarker;
          uniform float uRipple;
          uniform float uPhase;
          uniform float uFlash;
          uniform float uShellRadius;
          uniform float uShell;
          uniform vec3 uShellColor;
          varying vec2 vWorld;
          void main() {
            float d = length(vWorld);
            vec3 col = vec3(0.62, 0.55, 1.0) * uMarker * (exp(-d * d / 2e-8) + 0.06 * exp(-d / 4e-4));
            // Hawking radiation drawn as faint rings streaming away from the
            // hole (a diagram: the real glow is far too cold to see).
            float ring = pow(0.5 + 0.5 * sin(d * 15700.0 - uPhase), 6.0);
            col += vec3(0.5, 0.45, 1.0) * uRipple * ring * exp(-d / 9e-4) * smoothstep(5e-5, 2e-4, d);
            col += vec3(0.8, 0.88, 1.0) * uFlash * (exp(-d * d / 1.5e-8) + 0.08 * exp(-d / 3e-4));
            float w = max(uShellRadius * 0.035, 2e-5);
            float x = (d - uShellRadius) / w;
            col += uShellColor * uShell * exp(-x * x);
            gl_FragColor = vec4(col, 1.0);
          }
        `,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: AdditiveBlending,
      }),
    [],
  )
  // Shrink the shell on tall screens so it stays inside the narrow width.
  const fit = useThree((s) => Math.min(1, 0.9 * s.viewport.aspect))
  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => () => material.dispose(), [material])

  useFrame(() => {
    const p = getProgress()
    const eta = etaAt(p)
    const u = material.uniforms
    const d = eta - CENTRAL_BH_ETA
    // Marker during the black hole era, brightening as the hole shrinks and heats.
    const end = smoothstep(CENTRAL_BH_ETA - 0.6, CENTRAL_BH_ETA, eta) ** 3
    u.uMarker.value = d < 0 ? smoothstep(21, 26, eta) * (0.5 + 4 * end) : 0
    u.uRipple.value = u.uMarker.value * 0.25
    // Rings stream out faster as the hole shrinks and heats up.
    u.uPhase.value = p * 1500 + 40 * end
    u.uFlash.value = d < 0 ? 6 * end ** 4 : 6 * Math.exp(-(p - FLASH_PROGRESS) / 0.0015)
    // The light of the final flash: a spreading shell, cooling as it redshifts.
    const age = Math.max(p - FLASH_PROGRESS, 0) / 0.063
    const radius = 0.0045 * fit * age ** 0.6
    const [r, g, b] = blackbodyRgb(12000 / (1 + 16 * age))
    u.uShellColor.value.setRGB(r, g, b)
    u.uShell.value = d < 0 ? 0 : 0.8 * Math.exp(-age * 1.6) * smoothstep(0, 0.03, age) * (1 - smoothstep(0.8, 1, age))
    u.uShellRadius.value = radius
    u.uExtent.value = Math.max(radius * 1.3, 0.003)
  })

  return <mesh geometry={geometry} material={material} frustumCulled={false} renderOrder={10} />
}
