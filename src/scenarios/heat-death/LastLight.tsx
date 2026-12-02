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
          uBurst: { value: 0 },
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
          uniform float uBurst;
          uniform vec3 uShellColor;
          varying vec2 vWorld;
          void main() {
            float d = length(vWorld);
            vec3 col = vec3(0.62, 0.55, 1.0) * uMarker * (exp(-d * d / 2e-8) + 0.06 * exp(-d / 4e-4));
            // Hawking radiation as a thin uneven haze leaking outward (the real
            // glow is far too cold to see, so this is only a hint of it).
            float ang = atan(vWorld.y, vWorld.x);
            float r = d * 1800.0;
            float wisps = 0.0;
            for (int i = 0; i < 3; i++) {
              float k = float(i);
              wisps += (0.5 + 0.5 * sin(ang * (3.0 + 2.0 * k) + 1.7 * k + 0.6 * sin(r * (0.9 + 0.4 * k) - uPhase * (0.5 + 0.2 * k))))
                * (0.5 + 0.5 * sin(r * (1.3 - 0.3 * k) - uPhase * (0.8 + 0.3 * k) + 2.1 * k + sin(ang * 2.0 + k)));
            }
            col += vec3(0.5, 0.45, 1.0) * uRipple * (0.25 + 0.5 * wisps) * exp(-d / 7e-4) * smoothstep(2e-5, 2e-4, d);
            col += vec3(0.8, 0.88, 1.0) * uFlash * (exp(-d * d / 1.5e-8) + 0.08 * exp(-d / 3e-4) + uBurst * exp(-d / 2.5e-3));
            // The last photons fly out as a hollow sphere. Seen from outside, a
            // glowing shell is a faint disc with a bright rim, because the line
            // of sight runs through more of it near the edge.
            float outer = uShellRadius;
            float inner = outer * 0.9;
            float path = sqrt(max(outer * outer - d * d, 0.0)) - sqrt(max(inner * inner - d * d, 0.0));
            float limb = path / (outer - inner + 1e-9);
            col += uShellColor * uShell * (0.16 * limb + 0.5 * exp(-pow((d - outer * 0.97) / (outer * 0.05 + 2e-5), 2.0)));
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
    u.uRipple.value = u.uMarker.value * 0.2
    // The haze streams out faster as the hole shrinks and heats up.
    u.uPhase.value = p * 900 + 30 * end
    u.uFlash.value = d < 0 ? 6 * end ** 4 : 6 * Math.exp(-(p - FLASH_PROGRESS) / 0.0015)
    // For an instant the flash lights the whole empty view.
    u.uBurst.value = d < 0 ? 0 : 0.5 * Math.exp(-(p - FLASH_PROGRESS) / 0.0008)
    // The light of the final flash: a spreading shell, cooling as it redshifts.
    const age = Math.max(p - FLASH_PROGRESS, 0) / 0.063
    // It grows past the viewer near the end, so the last light washes over the view and is gone.
    const radius = 0.0045 * fit * age ** 0.6 * (1 + 2.5 * smoothstep(0.55, 1, age) ** 2)
    const [r, g, b] = blackbodyRgb(12000 / (1 + 16 * age))
    u.uShellColor.value.setRGB(r, g, b)
    u.uShell.value = d < 0 ? 0 : 1.1 * Math.exp(-age * 1.5) * smoothstep(0, 0.03, age) * (1 - smoothstep(0.75, 1, age))
    u.uShellRadius.value = radius
    u.uExtent.value = Math.max(radius * 1.1, 0.012)
  })

  return <mesh geometry={geometry} material={material} frustumCulled={false} renderOrder={10} />
}
