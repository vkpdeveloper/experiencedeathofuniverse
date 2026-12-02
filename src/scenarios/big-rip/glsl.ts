import { DataTexture, FloatType, LinearFilter, RGBAFormat, Vector2, Vector3, type Texture } from 'three'
import { blackbodyRgb, relativeLuminance } from '../../engine/physics/blackbody'
import { ESCAPE_TURN, K_SWELL } from './motion'
import { N, PATTERN_PERIOD } from './physics'

const f = (x: number) => x.toFixed(7)

/**
 * Shared shader code: the tearing motion (mirrors motion.ts), redshift near
 * the shrinking horizon, and streaked points for motion blur.
 */
export const TEAR_GLSL = /* glsl */ `
  #define N_EXP ${f(N)}
  #define K_SWELL ${f(K_SWELL)}
  #define ESCAPE_TURN ${f(ESCAPE_TURN)}
  #define PATTERN_PERIOD ${PATTERN_PERIOD.toExponential(6)}
  #define TAU 6.28318531

  uniform float uLogDt;
  uniform float uLookback;
  uniform vec3 uObserver;
  uniform float uHorizon;
  uniform sampler2D uRedshift;
  uniform vec2 uResolution; // drawing buffer, device pixels
  uniform float uPixelRatio; // device pixels per CSS pixel: minimum sizes are in CSS pixels

  float swell(float s) {
    s = clamp(s, -10.0, 20.0);
    return s > 3.0 ? s : log(1.0 + exp(K_SWELL * s)) / K_SWELL;
  }
  float stretchOf(float s) { return pow(10.0, N_EXP * swell(s)); }
  float escapeAngle(float s) {
    return ESCAPE_TURN * (1.0 - pow(10.0, -(2.0 * N_EXP + 1.0) * max(s, 0.0)));
  }
  float orbitAngle(float phi0, float period, float logRelease, float logDt) {
    float dt = pow(10.0, max(logDt, logRelease));
    return phi0 - TAU * fract(dt / period) + escapeAngle(logRelease - logDt);
  }

  // Light from a source at local position p, seen by the observer at the
  // centre of the event horizon: 1 + z = (1 - d / d_EH)^(-N / (N + 1)) for
  // a ∝ t_left^-N. Returns the colour change of a ~5800 K source.
  vec3 redshiftTint(vec3 p) {
    float q = distance(p, uObserver) / max(uHorizon, 1e-30);
    if (q >= 1.0) return vec3(0.0);
    float lz = -(N_EXP / (N_EXP + 1.0)) * log(1.0 - q) / 2.30258509;
    return texture2D(uRedshift, vec2(clamp(lz / 1.5, 0.0, 1.0) * 0.984 + 0.008, 0.5)).rgb;
  }

  vec2 toPixels(vec4 clip) { return clip.xy / clip.w * 0.5 * uResolution; }
`

/** Vertex helper for streaked points: sets point size and varyings. */
export const STREAK_VERTEX = /* glsl */ `
  varying vec3 vStreak; // xy = direction on screen, z = length in px
  varying float vCore;  // core diameter in px
  varying float vPointPx;
  float setStreak(vec4 clipNow, vec4 clipBefore, float corePx) {
    // A point at or behind the camera plane has no screen position: no streak.
    bool inFront = clipNow.w > 1e-6 && clipBefore.w > 1e-6;
    vec2 d = inFront ? toPixels(clipNow) - toPixels(clipBefore) : vec2(0.0);
    float len = length(d);
    vec2 dir = len > 1e-4 ? d / len : vec2(1.0, 0.0);
    len = min(len, 180.0 * uPixelRatio);
    vStreak = vec3(dir, len);
    vCore = corePx;
    vPointPx = corePx + len;
    gl_PointSize = vPointPx;
    // Spread the same light along the streak.
    return corePx / (corePx + len);
  }
`

export const STREAK_FRAGMENT = /* glsl */ `
  varying vec3 vStreak;
  varying float vCore;
  varying float vPointPx;
  float streakShape() {
    vec2 c = (gl_PointCoord - 0.5) * vec2(1.0, -1.0) * vPointPx;
    float t = clamp(dot(c, vStreak.xy), -0.5 * vStreak.z, 0.5 * vStreak.z);
    float r = length(c - vStreak.xy * t) / (0.5 * vCore);
    // Written so a NaN fails it too: one NaN pixel would black out the whole bloom.
    if (!(r <= 1.0)) return 0.0;
    float r2 = r * r;
    return exp(-r2 * 6.0) + 0.12 * exp(-r2 * 2.0);
  }
`

/**
 * Colour change of redshifted ~5800 K light, indexed by log10(1 + z) / 1.5.
 * A redshifted blackbody is a cooler blackbody (T / (1 + z)), so the visible
 * light follows from Planck's law. Brightness is compressed (^0.4), like a
 * long exposure, so fading galaxies stay visible until close to the horizon.
 */
export function createRedshiftLut(): Texture {
  const size = 64
  const data = new Float32Array(size * 4)
  const t0 = 5800
  const base = blackbodyRgb(t0)
  for (let i = 0; i < size; i++) {
    const onePlusZ = 10 ** ((i / (size - 1)) * 1.5)
    const t = t0 / onePlusZ
    const rgb = blackbodyRgb(t)
    const dim = relativeLuminance(t, t0) ** 0.4
    const lum = (c: [number, number, number]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
    const k = lum(base) / lum(rgb)
    for (let ch = 0; ch < 3; ch++) data[i * 4 + ch] = i === size - 1 ? 0 : ((rgb[ch] * k) / base[ch]) * dim
    data[i * 4 + 3] = 1
  }
  const texture = new DataTexture(data, size, 1, RGBAFormat, FloatType)
  texture.minFilter = LinearFilter
  texture.magFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}

/** Uniforms every tearing material carries; frame.ts fills them each frame. */
export function tearUniforms(redshift: Texture) {
  return {
    uLogDt: { value: 0 },
    uLookback: { value: 0 },
    uObserver: { value: new Vector3() },
    uHorizon: { value: 1e30 },
    uRedshift: { value: redshift },
    uResolution: { value: new Vector2(1, 1) },
    uPixelRatio: { value: 1 },
  }
}
