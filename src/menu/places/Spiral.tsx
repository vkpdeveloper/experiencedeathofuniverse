import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, type ComponentProps } from 'react'
import { AdditiveBlending, type Group, PlaneGeometry, ShaderMaterial } from 'three'
import { smoothstep } from '../../engine/mapping'
import { makeSpiralGalaxy } from '../../engine/universe/makeGalaxy'
import { createDotMaterial, dotGeometry, useDots } from '../dots'
import type { Frame } from '../flight'
import { noiseTexture } from '../../engine/universe/noise'

/**
 * The light of the billions of stars too faint to draw one by one: a flat
 * disk with a warm bulge, blue along the arms and darkened by dust lanes
 * on their inner edges.
 */
function createGlowMaterial(arms: number, tanPitch: number, armPhase: number) {
  return new ShaderMaterial({
    uniforms: {
      uNoise: { value: noiseTexture() },
      uArms: { value: arms },
      uTanPitch: { value: tanPitch },
      uArmPhase: { value: armPhase },
      uGlow: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vXz;
      void main() {
        vXz = position.xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uNoise;
      uniform float uArms;
      uniform float uTanPitch;
      uniform float uArmPhase;
      uniform float uGlow;
      varying vec2 vXz;
      void main() {
        float r = length(vXz);
        float wind = log(max(r, 0.05)) / uTanPitch;
        float psi = uArms * (atan(vXz.y, vXz.x) - wind) - uArmPhase;
        // Noise laid along the arms, so clouds and dust shear with them.
        vec2 along = vec2(psi / 6.2832, wind * 0.25);
        float clouds = texture2D(uNoise, along * vec2(1.0, 1.7)).r;
        float fine = texture2D(uNoise, along * vec2(3.0, 5.0) + 0.31).g;
        float arm = pow(0.5 + 0.5 * cos(psi + (clouds - 0.5) * 2.4), 2.0) * smoothstep(0.35, 1.6, r);
        float dust = pow(0.5 + 0.5 * cos(psi + 1.15 + (fine - 0.5) * 2.0), 5.0) * smoothstep(0.3, 1.0, r);
        dust *= smoothstep(0.3, 0.62, fine * 0.6 + clouds * 0.4) * (1.0 - smoothstep(3.0, 5.5, r));
        float disk = exp(-r / 1.05) * (1.0 - smoothstep(4.6, 6.6, r));
        float bulge = exp(-r * r / 0.14) + 0.35 * exp(-r / 0.32);
        vec3 col = vec3(1.0, 0.8, 0.56) * bulge * 0.9;
        col += disk * (vec3(0.45, 0.6, 1.0) * arm * (0.5 + 0.9 * fine) + vec3(0.8, 0.68, 0.55) * 0.36);
        col *= 1.0 - 0.8 * dust;
        gl_FragColor = vec4(col * uGlow, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: AdditiveBlending,
  })
}

const DISK = new PlaneGeometry(14, 14).rotateX(-Math.PI / 2)

type Props = ComponentProps<'group'> & {
  frame: Frame
  seed: number
  stars: number
  arms: number
  /** Spiral pitch in degrees. */
  pitch: number
  /** The galaxy's own size inside its frame (1 = a scale length of 1 unit). */
  size?: number
  /** Radians per second. */
  spin?: number
}

/** A spiral galaxy: a cloud of stars over the soft glow of the rest. Its disk lies in the xz plane. */
export function Spiral({ frame, seed, stars, arms, pitch, size = 1, spin = 0.012, ...props }: Props) {
  const turning = useRef<Group>(null)
  const { geometry, glow } = useMemo(() => {
    const cloud = makeSpiralGalaxy({ seed, stars, arms, pitch, starSize: 0.006 })
    // The young stars trace the arms: their average phase says where to put the glow's arms.
    const tanPitch = Math.tan((pitch * Math.PI) / 180)
    let cx = 0
    let cy = 0
    for (let i = 0; i < cloud.count; i++) {
      if (cloud.kinds[i] !== 1) continue
      const x = cloud.positions[i * 3]
      const z = cloud.positions[i * 3 + 2]
      const psi = arms * (Math.atan2(z, x) - Math.log(Math.max(Math.hypot(x, z), 0.05)) / tanPitch)
      cx += Math.cos(psi)
      cy += Math.sin(psi)
    }
    return {
      geometry: dotGeometry(cloud.positions, cloud.colors, cloud.sizes),
      glow: createGlowMaterial(arms, tanPitch, Math.atan2(cy, cx)),
    }
  }, [seed, stars, arms, pitch])
  const material = useMemo(() => createDotMaterial({ minPixels: 1.1, maxPixels: 3.2 }), [])

  useEffect(
    () => () => {
      geometry.dispose()
      glow.dispose()
      material.dispose()
    },
    [geometry, glow, material],
  )

  useDots(material, frame, size)
  useFrame((_, dt) => {
    // Deep inside the disk the stars thin out and the night sky takes over.
    const zoom = Math.log10(frame.size * size)
    material.uniforms.uOpacity.value = 1.5 * (1 - smoothstep(2.6, 3.6, zoom))
    glow.uniforms.uGlow.value = 0.85 * (1 - smoothstep(1.2, 2.4, zoom))
    if (turning.current) turning.current.rotation.y += spin * Math.min(dt, 0.1)
  })

  return (
    <group {...props} scale={size}>
      <group ref={turning}>
        <mesh geometry={DISK} material={glow} frustumCulled={false} />
        <points geometry={geometry} material={material} frustumCulled={false} />
      </group>
    </group>
  )
}
