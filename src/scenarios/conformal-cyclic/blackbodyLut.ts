import { DataTexture, LinearFilter, RGBAFormat, UnsignedByteType, type Color } from 'three'
import { blackbodyRgb } from '../../engine/physics/blackbody'

// Engine blackbody colours, tabulated once so per-frame code and shaders can
// sample them without allocating. Covers 10^2.6 K (deep red) to 10^5 K
// (blue-white; the colour barely changes beyond).

export const BB_LOG_MIN = 2.6
export const BB_LOG_MAX = 5
const SIZE = 256
const lut = new Float32Array(SIZE * 3)
for (let i = 0; i < SIZE; i++) {
  lut.set(blackbodyRgb(10 ** (BB_LOG_MIN + ((BB_LOG_MAX - BB_LOG_MIN) * i) / (SIZE - 1))), i * 3)
}

export function sampleBlackbody(log10K: number, out: Color, scale = 1) {
  const x = Math.min(Math.max((log10K - BB_LOG_MIN) / (BB_LOG_MAX - BB_LOG_MIN), 0), 1) * (SIZE - 1)
  const i = Math.min(Math.floor(x), SIZE - 2)
  const f = x - i
  const o = i * 3
  return out.setRGB(
    (lut[o] * (1 - f) + lut[o + 3] * f) * scale,
    (lut[o + 1] * (1 - f) + lut[o + 4] * f) * scale,
    (lut[o + 2] * (1 - f) + lut[o + 5] * f) * scale,
  )
}

/** 256x1 texture; u = (log10 T - BB_LOG_MIN) / (BB_LOG_MAX - BB_LOG_MIN). Linear RGB. */
export function createBlackbodyTexture() {
  const data = new Uint8Array(SIZE * 4)
  for (let i = 0; i < SIZE; i++) {
    data[i * 4] = Math.round(lut[i * 3] * 255)
    data[i * 4 + 1] = Math.round(lut[i * 3 + 1] * 255)
    data[i * 4 + 2] = Math.round(lut[i * 3 + 2] * 255)
    data[i * 4 + 3] = 255
  }
  const texture = new DataTexture(data, SIZE, 1, RGBAFormat, UnsignedByteType)
  texture.minFilter = LinearFilter
  texture.magFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}

export const BB_GLSL = /* glsl */ `
  uniform sampler2D uBlackbody;
  vec3 blackbody(float log10K) {
    float u = clamp((log10K - ${BB_LOG_MIN.toFixed(2)}) / ${(BB_LOG_MAX - BB_LOG_MIN).toFixed(2)}, 0.0, 1.0);
    return texture2D(uBlackbody, vec2(u * ${((SIZE - 1) / SIZE).toFixed(5)} + ${(0.5 / SIZE).toFixed(5)}, 0.5)).rgb;
  }
`
