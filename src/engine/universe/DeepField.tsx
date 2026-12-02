import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, type ComponentProps } from 'react'
import {
  AdditiveBlending,
  Color,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  PlaneGeometry,
  ShaderMaterial,
} from 'three'
import { ATLAS_GRID, createGalaxyAtlas } from './galaxyAtlas'
import type { GalaxyInstances } from './cosmicWeb'

export type DeepFieldUniforms = {
  /** Scale factor relative to the start; positions scale about the observer. */
  uExpansion: { value: number }
  uOpacity: { value: number }
  /** Multiplies every galaxy's colour (use for redshift dimming or blueshift glare). */
  uTint: { value: Color }
  /** Multiplies apparent galaxy size, to exaggerate for visibility. */
  uSizeScale: { value: number }
  /** Galaxies further than this (scene units, after expansion) fade out. */
  uFadeDistance: { value: number }
  uViewportHeight: { value: number }
  uPixelRatio: { value: number }
}

/** Builds the material so a scene can keep a reference and animate uniforms. */
export function createDeepFieldMaterial(seed: number) {
  const uniforms: DeepFieldUniforms = {
    uExpansion: { value: 1 },
    uOpacity: { value: 1 },
    uTint: { value: new Color(1, 1, 1) },
    uSizeScale: { value: 1 },
    uFadeDistance: { value: 320 },
    uViewportHeight: { value: 1000 },
    uPixelRatio: { value: 1 },
  }
  return new ShaderMaterial({
    uniforms: { ...uniforms, uAtlas: { value: createGalaxyAtlas(seed) } },
    vertexShader: /* glsl */ `
      attribute vec3 offset;
      attribute float gSize;
      attribute float rotation;
      attribute float cell;
      attribute float tilt;
      attribute float brightness;
      uniform float uExpansion;
      uniform float uSizeScale;
      uniform float uFadeDistance;
      uniform float uViewportHeight;
      uniform float uPixelRatio;
      varying vec2 vUv;
      varying float vLight;
      void main() {
        vec3 center = offset * uExpansion;
        vec4 mv = modelViewMatrix * vec4(center, 1.0);
        float dist = length(mv.xyz);
        float worldSize = gSize * uSizeScale;
        float px = worldSize * projectionMatrix[1][1] * uViewportHeight * 0.5 / max(-mv.z, 1e-4);
        // Keep at least ~1.6 CSS px. Unresolved galaxies dim with their size, but on a
        // compressed curve, like a long exposure, so the deep field stays visible.
        float minPx = 1.6 * uPixelRatio;
        float flux = clamp(px / minPx, 0.0, 1.0);
        float scale = max(px, minPx) / max(px, 1e-6);
        vec2 corner = position.xy;
        corner.y *= tilt;
        float c = cos(rotation), s = sin(rotation);
        corner = vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y);
        mv.xy += corner * worldSize * scale;
        gl_Position = projectionMatrix * mv;
        if (mv.z > 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        float gx = mod(cell, ${ATLAS_GRID}.0);
        float gy = floor(cell / ${ATLAS_GRID}.0);
        vUv = (vec2(gx, ${ATLAS_GRID - 1}.0 - gy) + uv) / ${ATLAS_GRID}.0;
        float fade = 1.0 - smoothstep(uFadeDistance * 0.6, uFadeDistance, dist);
        vLight = brightness * pow(flux, 0.4) * fade;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uAtlas;
      uniform float uOpacity;
      uniform vec3 uTint;
      varying vec2 vUv;
      varying float vLight;
      void main() {
        vec3 col = texture2D(uAtlas, vUv).rgb;
        gl_FragColor = vec4(col * uTint * vLight * uOpacity * 1.6, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

type Props = Omit<ComponentProps<'mesh'>, 'geometry' | 'material'> & {
  galaxies: GalaxyInstances
  material: ShaderMaterial
}

/**
 * Thousands of distant galaxies as camera-facing sprites. Units are Mpc.
 * Create the material with createDeepFieldMaterial and drive its uniforms.
 */
export function DeepField({ galaxies, material, ...props }: Props) {
  const geometry = useMemo(() => {
    const g = new InstancedBufferGeometry()
    const quad = new PlaneGeometry(1, 1)
    g.index = quad.index
    g.setAttribute('position', quad.getAttribute('position'))
    g.setAttribute('uv', quad.getAttribute('uv'))
    g.setAttribute('offset', new InstancedBufferAttribute(galaxies.offsets, 3))
    g.setAttribute('gSize', new InstancedBufferAttribute(galaxies.sizes, 1))
    g.setAttribute('rotation', new InstancedBufferAttribute(galaxies.rotations, 1))
    g.setAttribute('cell', new InstancedBufferAttribute(galaxies.cells, 1))
    g.setAttribute('tilt', new InstancedBufferAttribute(galaxies.tilts, 1))
    g.setAttribute('brightness', new InstancedBufferAttribute(galaxies.brightness, 1))
    g.instanceCount = galaxies.count
    return g
  }, [galaxies])

  useEffect(() => () => geometry.dispose(), [geometry])

  useFrame((state) => {
    material.uniforms.uViewportHeight.value = state.size.height * state.viewport.dpr
    // Scenes may pass their own copy of this shader, without this uniform.
    if (material.uniforms.uPixelRatio) material.uniforms.uPixelRatio.value = state.viewport.dpr
  })

  return <mesh geometry={geometry} material={material} frustumCulled={false} {...props} />
}
