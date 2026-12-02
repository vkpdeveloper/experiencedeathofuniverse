import {
  AdditiveBlending,
  ClampToEdgeWrapping,
  DataTexture,
  DataUtils,
  HalfFloatType,
  LinearFilter,
  RGBAFormat,
  ShaderMaterial,
} from 'three'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import type { GalaxyInstances } from '../../engine/universe/cosmicWeb'
import { ATLAS_GRID, createGalaxyAtlas } from '../../engine/universe/galaxyAtlas'
import { type CosmicState, scaleFactorAtConformalTime } from './model'

// The deep field, extended with what an observer at the origin really sees:
// light from a galaxy at comoving distance chi left it when the universe had
// scale factor a_e, so it arrives shifted by 1 + z = a_now / a_e (redshifted
// while space grows, blueshifted while it shrinks) and the galaxy appears at
// its angular-diameter distance a_e * chi, i.e. where it was when the light
// left. While the universe falls inward, nearby galaxies turn blue first and
// distant ones keep their old red light, exactly as Rees (1969) described.

const BINS = 128
/**
 * Colour shifts at today's distances are only a few percent, so the hue is
 * exaggerated (30x in log) until it reads; huge late blueshifts saturate anyway.
 */
const HUE_EXAGGERATION = 30
const WHITE = blackbodyRgb(6500)

export function createGalaxyMaterial(seed: number, galaxies: GalaxyInstances) {
  let chiMax = 0
  for (let i = 0; i < galaxies.count; i++) {
    const o = galaxies.offsets
    chiMax = Math.max(chiMax, Math.hypot(o[i * 3], o[i * 3 + 1], o[i * 3 + 2]))
  }
  const shift = new DataTexture(new Uint16Array(BINS * 4), BINS, 1, RGBAFormat, HalfFloatType)
  shift.minFilter = LinearFilter
  shift.magFilter = LinearFilter
  shift.wrapS = ClampToEdgeWrapping

  const material = new ShaderMaterial({
    uniforms: {
      uAtlas: { value: createGalaxyAtlas(seed) },
      uShift: { value: shift },
      uChiMax: { value: chiMax },
      uOpacity: { value: 1 },
      uSizeScale: { value: 1 },
      uFadeDistance: { value: 320 },
      uViewportHeight: { value: 1000 },
      uPixelRatio: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 offset;
      attribute float gSize;
      attribute float rotation;
      attribute float cell;
      attribute float tilt;
      attribute float brightness;
      uniform sampler2D uShift;
      uniform float uChiMax;
      uniform float uSizeScale;
      uniform float uFadeDistance;
      uniform float uViewportHeight;
      uniform float uPixelRatio;
      varying vec2 vUv;
      varying vec3 vLight;
      void main() {
        float chi = length(offset);
        vec4 shift = texture2D(uShift, vec2(chi / uChiMax * ${((BINS - 1) / BINS).toFixed(6)} + ${(0.5 / BINS).toFixed(6)}, 0.5));
        vec3 center = offset * shift.a;
        vec4 mv = modelViewMatrix * vec4(center, 1.0);
        float dist = length(mv.xyz);
        float worldSize = gSize * uSizeScale;
        float px = worldSize * projectionMatrix[1][1] * uViewportHeight * 0.5 / max(-mv.z, 1e-6);
        float minPx = 1.6 * uPixelRatio; // CSS pixels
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
        // Galaxies sweeping past the camera would fill the screen; let them thin out.
        float near = smoothstep(worldSize * 0.8, worldSize * 4.0, dist);
        vLight = shift.rgb * brightness * pow(flux, 0.4) * fade * near;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uAtlas;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vLight;
      void main() {
        vec3 col = texture2D(uAtlas, vUv).rgb;
        gl_FragColor = vec4(col * vLight * uOpacity * 1.6, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })

  const data = shift.image.data as Uint16Array
  /** Recomputes the shift table for the current cosmic moment. No allocations. */
  const update = (state: CosmicState) => {
    let farthest = 0
    for (let k = 0; k < BINS; k++) {
      const chi = (chiMax * k) / (BINS - 1)
      const aEmit = k === 0 ? state.a : scaleFactorAtConformalTime(state.eta - chi)
      const stretch = state.a / aEmit // 1 + z
      const shown = Math.min(Math.max(Math.log(stretch) * HUE_EXAGGERATION, -3), 1.5)
      const [r, g, b] = blackbodyRgb(6500 * Math.exp(-shown))
      // Surface brightness scales as (1 + z)^-4 (Tolman); capped for the screen.
      const light = Math.min(stretch ** -4, 10)
      data[k * 4] = DataUtils.toHalfFloat((r / WHITE[0]) * light)
      data[k * 4 + 1] = DataUtils.toHalfFloat((g / WHITE[1]) * light)
      data[k * 4 + 2] = DataUtils.toHalfFloat((b / WHITE[2]) * light)
      data[k * 4 + 3] = DataUtils.toHalfFloat(aEmit)
      farthest = Math.max(farthest, chi * aEmit)
    }
    shift.needsUpdate = true
    material.uniforms.uFadeDistance.value = farthest * 1.2
  }

  const dispose = () => {
    material.uniforms.uAtlas.value.dispose()
    shift.dispose()
    material.dispose()
  }

  return { material, update, dispose }
}
