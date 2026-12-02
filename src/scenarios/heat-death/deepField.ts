import { AdditiveBlending, ShaderMaterial, type Texture } from 'three'
import { relativeLuminance } from '../../engine/physics/blackbody'
import { ATLAS_GRID, createGalaxyAtlas } from '../../engine/universe/galaxyAtlas'
import type { GalaxyInstances } from '../../engine/universe/cosmicWeb'
import { blackbodyGlsl } from './blackbodyLut'
import { HORIZON_MPC } from './model'

// The engine's deep field, extended with what an observer in a
// dark-energy universe actually sees (Loeb 2002; Krauss & Scherrer 2007).
// In the de Sitter limit, light from a galaxy at comoving distance chi
// reaching us when the scale factor is a was emitted at 1/a_e = 1/a + chi/R,
// with R = c/H_Lambda the event horizon. So:
//   redshift      1 + z = a / a_e (grows without limit)
//   image         angular-diameter distance a_e chi -> R: the image freezes at the horizon
//   colour/light  a redshifted blackbody is a blackbody at T / (1 + z)

/** Integrated colour temperature of a typical galaxy (roughly Sun-like starlight). */
const GALAXY_T = 5500

/** Drops galaxies inside the Local Group volume, which the scene draws as real stars. */
export function withoutLocalGroup(g: GalaxyInstances, minMpc = 3): GalaxyInstances {
  const keep: number[] = []
  for (let i = 0; i < g.count; i++) {
    const r = Math.hypot(g.offsets[i * 3], g.offsets[i * 3 + 1], g.offsets[i * 3 + 2])
    if (r > minMpc) keep.push(i)
  }
  const pick = (src: Float32Array, n: number) => {
    const out = new Float32Array(keep.length * n)
    keep.forEach((k, j) => out.set(src.subarray(k * n, k * n + n), j * n))
    return out
  }
  return {
    offsets: pick(g.offsets, 3),
    sizes: pick(g.sizes, 1),
    rotations: pick(g.rotations, 1),
    cells: pick(g.cells, 1),
    tilts: pick(g.tilts, 1),
    brightness: pick(g.brightness, 1),
    count: keep.length,
    clusters: g.clusters,
  }
}

export function createRedshiftedDeepFieldMaterial(seed: number, lut: Texture) {
  return new ShaderMaterial({
    uniforms: {
      uAtlas: { value: createGalaxyAtlas(seed) },
      uBlackbody: { value: lut },
      uScale: { value: 1 },
      uOpacity: { value: 1 },
      uSizeScale: { value: 6 },
      uViewportHeight: { value: 1000 },
      uPixelRatio: { value: 1 },
      uLogYGalaxy: { value: Math.log10(relativeLuminance(GALAXY_T)) },
    },
    vertexShader: /* glsl */ `
      ${blackbodyGlsl}
      attribute vec3 offset;
      attribute float gSize;
      attribute float rotation;
      attribute float cell;
      attribute float tilt;
      attribute float brightness;
      uniform float uScale;
      uniform float uSizeScale;
      uniform float uViewportHeight;
      uniform float uPixelRatio;
      uniform float uLogYGalaxy;
      varying vec2 vUv;
      varying vec3 vLight;
      void main() {
        float chi = length(offset);
        float invAe = 1.0 / uScale + chi / ${HORIZON_MPC.toFixed(1)};
        float z1 = uScale * invAe;
        vec3 center = offset / chi * (chi / invAe);
        vec4 mv = modelViewMatrix * vec4(center, 1.0);
        float worldSize = gSize * uSizeScale;
        float px = worldSize * projectionMatrix[1][1] * uViewportHeight * 0.5 / max(-mv.z, 1e-4);
        float minPx = 2.2 * uPixelRatio; // CSS pixels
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

        vec4 seen = blackbody(${GALAXY_T}.0 / z1);
        vec4 rest = blackbody(${GALAXY_T}.0);
        // Visible surface brightness of the redshifted light, on a compressed
        // (long exposure) curve so the fade can be followed.
        float dimming = pow(10.0, 0.45 * (seen.a - uLogYGalaxy));
        vLight = seen.rgb / rest.rgb * brightness * pow(flux, 0.25) * dimming;
        if (dimming < 1e-4) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uAtlas;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vLight;
      void main() {
        vec3 col = texture2D(uAtlas, vUv).rgb;
        gl_FragColor = vec4(col * vLight * uOpacity * 6.0, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}
