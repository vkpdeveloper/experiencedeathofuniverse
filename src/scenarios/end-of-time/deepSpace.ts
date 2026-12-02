import { AdditiveBlending, ShaderMaterial } from 'three'
import { ATLAS_GRID, createGalaxyAtlas } from '../../engine/universe/galaxyAtlas'
import { cutUniforms, CUT_GLSL } from './cut'

/**
 * The engine's deep-field galaxy sprites (see engine/universe/DeepField.tsx),
 * extended with the cutoff so distant galaxies vanish when the edge passes.
 * Same uniforms as createDeepFieldMaterial. Positions are in Mpc; render it in
 * a group scaled by 1000 and set uSizeScale to 1000 for kpc scenes.
 */
export function createDeepSpaceMaterial(seed: number) {
  return new ShaderMaterial({
    uniforms: {
      ...cutUniforms,
      uExpansion: { value: 1 },
      uOpacity: { value: 1 },
      uSizeScale: { value: 1000 },
      uFadeDistance: { value: 320_000 },
      uViewportHeight: { value: 1000 },
      // Kept in sync by DeepField; minimum sizes are in CSS pixels.
      uPixelRatio: { value: 1 },
      uAtlas: { value: createGalaxyAtlas(seed) },
    },
    vertexShader: /* glsl */ `
      ${CUT_GLSL}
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
        float minPx = 1.6 * uPixelRatio;
        float flux = clamp(px / minPx, 0.0, 1.0);
        float scale = max(px, minPx) / max(px, 1e-6);
        vec2 corner = position.xy;
        corner.y *= tilt;
        float c = cos(rotation), s = sin(rotation);
        corner = vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y);
        float side = cutSide(mv.xyz);
        mv.xy += corner * worldSize * scale;
        gl_Position = projectionMatrix * mv;
        if (mv.z > 0.0 || side > 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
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
      varying vec2 vUv;
      varying float vLight;
      void main() {
        vec3 col = texture2D(uAtlas, vUv).rgb;
        gl_FragColor = vec4(col * vLight * uOpacity * 1.6, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}
