import { c, h, kB } from './constants'

// Colour of a blackbody at temperature T, computed by integrating Planck's law
// against the CIE 1931 colour matching functions (analytic multi-lobe fit from
// Wyman, Sloan & Shirley 2013, JCGT 2(2)), then converting XYZ to linear sRGB.

function gauss(x: number, mu: number, s1: number, s2: number) {
  const t = (x - mu) / (x < mu ? s1 : s2)
  return Math.exp(-0.5 * t * t)
}

function cie(lambdaNm: number): [number, number, number] {
  const l = lambdaNm
  const x =
    1.056 * gauss(l, 599.8, 37.9, 31.0) +
    0.362 * gauss(l, 442.0, 16.0, 26.7) -
    0.065 * gauss(l, 501.1, 20.4, 26.2)
  const y = 0.821 * gauss(l, 568.8, 46.9, 40.5) + 0.286 * gauss(l, 530.9, 16.3, 31.1)
  const z = 1.217 * gauss(l, 437.0, 11.8, 36.0) + 0.681 * gauss(l, 459.0, 26.0, 13.8)
  return [x, y, z]
}

/** Planck spectral radiance B_lambda(T) in W sr^-1 m^-3. */
export function planckRadiance(lambdaM: number, tKelvin: number) {
  const x = (h * c) / (lambdaM * kB * tKelvin)
  if (x > 700) return 0
  return (2 * h * c * c) / lambdaM ** 5 / Math.expm1(x)
}

function blackbodyXyz(tKelvin: number): [number, number, number] {
  let X = 0
  let Y = 0
  let Z = 0
  for (let l = 380; l <= 780; l += 5) {
    const b = planckRadiance(l * 1e-9, tKelvin)
    const [x, y, z] = cie(l)
    X += b * x
    Y += b * y
    Z += b * z
  }
  return [X, Y, Z]
}

const LUT_MIN = Math.log10(500)
const LUT_MAX = Math.log10(1e9)
const LUT_SIZE = 512
let lut: Float32Array | undefined

function buildLut() {
  const table = new Float32Array(LUT_SIZE * 3)
  for (let i = 0; i < LUT_SIZE; i++) {
    const t = 10 ** (LUT_MIN + ((LUT_MAX - LUT_MIN) * i) / (LUT_SIZE - 1))
    const [X, Y, Z] = blackbodyXyz(t)
    let r = 3.2406 * X - 1.5372 * Y - 0.4986 * Z
    let g = -0.9689 * X + 1.8758 * Y + 0.0415 * Z
    let b = 0.0557 * X - 0.204 * Y + 1.057 * Z
    r = Math.max(r, 0)
    g = Math.max(g, 0)
    b = Math.max(b, 0)
    const m = Math.max(r, g, b) || 1
    table.set([r / m, g / m, b / m], i * 3)
  }
  return table
}

/**
 * Chromaticity of a blackbody as linear sRGB with the brightest channel at 1.
 * Brightness is separate: see `relativeLuminance`. Valid 500 K to 1e9 K
 * (clamped outside; the colour barely changes above ~1e6 K).
 */
export function blackbodyRgb(tKelvin: number): [number, number, number] {
  lut ??= buildLut()
  const x = (Math.log10(Math.max(tKelvin, 1)) - LUT_MIN) / (LUT_MAX - LUT_MIN)
  const f = Math.min(Math.max(x, 0), 1) * (LUT_SIZE - 1)
  const i = Math.min(Math.floor(f), LUT_SIZE - 2)
  const t = f - i
  const o = i * 3
  return [
    lut[o] * (1 - t) + lut[o + 3] * t,
    lut[o + 1] * (1 - t) + lut[o + 4] * t,
    lut[o + 2] * (1 - t) + lut[o + 5] * t,
  ]
}

/**
 * Visible (CIE Y) radiance of a blackbody relative to one at `reference` K.
 * Use it to scale brightness, e.g. a sky heating from 3 K toward 6000 K.
 */
export function relativeLuminance(tKelvin: number, reference = 5772) {
  return blackbodyXyz(tKelvin)[1] / blackbodyXyz(reference)[1]
}

/** Peak wavelength from Wien's displacement law, in metres. */
export const wienPeak = (tKelvin: number) => 2.897771955e-3 / tKelvin
