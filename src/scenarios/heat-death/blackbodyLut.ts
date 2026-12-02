import { DataTexture, FloatType, NearestFilter, RGBAFormat } from 'three'
import { blackbodyRgb, relativeLuminance } from '../../engine/physics/blackbody'

// Blackbody colour and brightness as a texture, so shaders can colour stars
// that heat up or cool down (red dwarfs, cooling white dwarfs) and galaxies
// whose light is redshifted. A redshifted blackbody is a blackbody at
// T / (1 + z), so the same table also gives redshift dimming.

export const LUT_SIZE = 512
export const LUT_LOG_MIN = 2.5 // 316 K
export const LUT_LOG_MAX = 5 // 100,000 K

/**
 * RGB: chromaticity (brightest channel 1). A: log10 of visible radiance per
 * unit area relative to the Sun's surface (5772 K).
 */
export function createBlackbodyLut() {
  const data = new Float32Array(LUT_SIZE * 4)
  for (let i = 0; i < LUT_SIZE; i++) {
    const t = 10 ** (LUT_LOG_MIN + ((LUT_LOG_MAX - LUT_LOG_MIN) * i) / (LUT_SIZE - 1))
    const [r, g, b] = blackbodyRgb(t)
    data.set([r, g, b, Math.log10(Math.max(relativeLuminance(t), 1e-30))], i * 4)
  }
  const texture = new DataTexture(data, LUT_SIZE, 1, RGBAFormat, FloatType)
  texture.minFilter = NearestFilter
  texture.magFilter = NearestFilter
  texture.needsUpdate = true
  return texture
}

/** GLSL helper: blackbody(T) -> vec4(rgb chromaticity, log10 relative radiance). */
export const blackbodyGlsl = /* glsl */ `
  uniform sampler2D uBlackbody;
  vec4 blackbody(float T) {
    float x = (log(max(T, 1.0)) / log(10.0) - ${LUT_LOG_MIN.toFixed(2)}) / ${(LUT_LOG_MAX - LUT_LOG_MIN).toFixed(2)};
    vec4 c = texture2D(uBlackbody, vec2(clamp(x, 0.0, 1.0) * ${((LUT_SIZE - 1) / LUT_SIZE).toFixed(6)} + ${(0.5 / LUT_SIZE).toFixed(6)}, 0.5));
    // Below the table the visible light falls off a cliff (Wien tail).
    if (x < 0.0) c.a -= 40.0 * -x;
    return c;
  }
`
