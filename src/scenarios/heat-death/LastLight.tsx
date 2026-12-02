import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { AdditiveBlending, Color, PlaneGeometry, ShaderMaterial } from 'three'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { clamp, lerp, smoothstep } from '../../engine/mapping'
import { getProgress } from '../../engine/timeline'
import { etaAt, secondsSinceFlash, SHELL_SECONDS } from './model'

/**
 * The central supermassive black hole, drawn only once it is the last thing
 * left: a cold point, its runaway heating at the very end (through red and
 * white to blue), its final Hawking flash, and the shell of that light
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
          uHeat: { value: 0 },
          uHotColor: { value: new Color() },
          uGlare: { value: 0 },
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
          uniform float uHeat;
          uniform vec3 uHotColor;
          uniform float uGlare;
          uniform float uFlash;
          uniform float uShellRadius;
          uniform float uShell;
          uniform float uBurst;
          uniform vec3 uShellColor;
          varying vec2 vWorld;
          void main() {
            float d = length(vWorld);
            // A small sharp point, not a glow: there is nothing here to see by.
            float point = exp(-d * d / 1.6e-9) + 0.035 * exp(-d / 3e-4);
            vec3 tint = mix(vec3(0.5, 0.46, 1.0), uHotColor, min(uHeat, 1.0));
            vec3 col = tint * (uMarker + uHeat) * point;
            // Glare: grows only in the last seconds, as the point becomes too bright to look at.
            col += tint * uGlare * exp(-d / 5e-4);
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
    const t = secondsSinceFlash(p)
    const before = t < 0
    // The hole heats as it shrinks (T ~ 1/M). The true runaway takes an
    // instant on this clock, so its last climb is spread over three seconds.
    const heat = clamp(1 + t / 3) ** 3
    const [hr, hg, hb] = blackbodyRgb(lerp(900, 36000, heat))
    u.uHotColor.value.setRGB(hr, hg, hb)
    u.uMarker.value = before ? 0.45 * smoothstep(21, 26, eta) * (1 - heat) : 0
    u.uHeat.value = before ? 7 * heat : 0
    u.uGlare.value = before ? 0.5 * heat * heat : 0
    u.uFlash.value = before ? 0 : 7 * Math.exp(-t / 0.18)
    // For an instant the flash lights the whole empty view.
    u.uBurst.value = before ? 0 : 0.9 * Math.exp(-t / 0.11)
    // The light of the final flash: a spreading shell, cooling as it redshifts.
    const age = Math.max(t, 0) / SHELL_SECONDS
    // It grows past the viewer near the end, so the last light washes over the view and is gone.
    const radius = 0.0045 * fit * age ** 0.6 * (1 + 2.5 * smoothstep(0.55, 1, age) ** 2)
    const [r, g, b] = blackbodyRgb(12000 / (1 + 16 * age))
    u.uShellColor.value.setRGB(r, g, b)
    u.uShell.value = before ? 0 : 1.1 * Math.exp(-age * 1.5) * smoothstep(0, 0.03, age) * (1 - smoothstep(0.75, 1, age))
    u.uShellRadius.value = radius
    u.uExtent.value = Math.max(radius * 1.1, 0.012)
  })

  return <mesh geometry={geometry} material={material} frustumCulled={false} renderOrder={10} />
}
