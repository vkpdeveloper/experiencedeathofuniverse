import { DataTexture, FloatType, LinearFilter, RGBAFormat, ClampToEdgeWrapping } from 'three'
import { keyframes } from '../../engine/mapping'
import { blackbodyRgb, relativeLuminance } from '../../engine/physics/blackbody'

// How hot things look on screen. Colour is the exact blackbody chromaticity.
// Brightness follows the real visible luminance (relative to the Sun's
// surface), squeezed onto the screen the way an eye adapts: a 1000 K sky is
// ten billion times dimmer than a 5800 K one, but should still read as a dull
// red glow rather than black.

export const LUT_LOG_MIN = Math.log10(500)
export const LUT_LOG_MAX = 9
const LUT_SIZE = 256

/** Blackbody colour lookup over log10(T) for shaders (linear RGB, max channel 1). */
export function createBlackbodyLut() {
  const data = new Float32Array(LUT_SIZE * 4)
  for (let i = 0; i < LUT_SIZE; i++) {
    const t = 10 ** (LUT_LOG_MIN + ((LUT_LOG_MAX - LUT_LOG_MIN) * i) / (LUT_SIZE - 1))
    data.set([...blackbodyRgb(t), 1], i * 4)
  }
  const texture = new DataTexture(data, LUT_SIZE, 1, RGBAFormat, FloatType)
  texture.minFilter = LinearFilter
  texture.magFilter = LinearFilter
  texture.wrapS = ClampToEdgeWrapping
  texture.needsUpdate = true
  return texture
}

/** GLSL: blackbody colour for log10(T). Needs `uniform sampler2D uLut`. */
export const blackbodyGlsl = /* glsl */ `
  vec3 blackbody(float logT) {
    float x = clamp((logT - ${LUT_LOG_MIN.toFixed(6)}) / ${(LUT_LOG_MAX - LUT_LOG_MIN).toFixed(6)}, 0.0, 1.0);
    return texture2D(uLut, vec2(x * ${((LUT_SIZE - 1) / LUT_SIZE).toFixed(6)} + ${(0.5 / LUT_SIZE).toFixed(6)}, 0.5)).rgb;
  }
`

// Screen brightness against log10(visible luminance / Sun's surface).
const screenOfLogLuminance = keyframes([
  [-13.5, 0],
  [-12, 0.012], // ~800 K: the faintest red glow an adapted eye can see
  [-9.3, 0.045], // 1000 K
  [-5.6, 0.11], // 1500 K
  [-2.2, 0.25], // 2700 K
  [-1, 0.33], // ~3900 K
  [0, 0.4], // 5772 K, the Sun's surface
  [1.5, 0.6], // ~9000 K: white hot
  [6, 0.66],
  [20, 0.72],
])

/** Screen brightness (before bloom and tone mapping) of a blackbody surface at T. */
export function screenBrightness(kelvin: number) {
  if (kelvin < 600) return 0
  return screenOfLogLuminance(Math.log10(relativeLuminance(Math.min(kelvin, 1e12))))
}

/**
 * d ln(screen brightness) / d ln(T): how strongly a small temperature ripple
 * shows up as a brightness ripple. Steep for a dull red sky, gentle when hot.
 */
export function brightnessSlope(kelvin: number) {
  const b0 = screenBrightness(kelvin)
  if (b0 <= 0) return 0
  return Math.log(screenBrightness(kelvin * 1.05) / b0) / Math.log(1.05)
}
