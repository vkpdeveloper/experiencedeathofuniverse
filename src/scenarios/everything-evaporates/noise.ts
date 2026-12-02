import { Data3DTexture, LinearFilter, RedFormat, RepeatWrapping, UnsignedByteType } from 'three'
import { createRng } from '../../engine/random'

/**
 * A tileable 3D fractal noise texture (value noise, 5 octaves). Shaders
 * sample it instead of computing noise per pixel, so full-screen effects (the
 * nebula, the Milky Way) stay cheap on phones.
 */
export function createNoiseTexture(seed: number, size = 64) {
  const rng = createRng(seed)
  const field = new Float32Array(size ** 3)
  let amp = 0.5
  for (let cells = 4; cells <= size; cells *= 2) {
    const lattice = Float32Array.from({ length: cells ** 3 }, () => rng.next())
    const at = (x: number, y: number, z: number) => lattice[((z % cells) * cells + (y % cells)) * cells + (x % cells)]
    const step = cells / size
    let i = 0
    for (let z = 0; z < size; z++) {
      const fz = z * step
      const z0 = Math.floor(fz)
      const tz = smooth(fz - z0)
      for (let y = 0; y < size; y++) {
        const fy = y * step
        const y0 = Math.floor(fy)
        const ty = smooth(fy - y0)
        for (let x = 0; x < size; x++, i++) {
          const fx = x * step
          const x0 = Math.floor(fx)
          const tx = smooth(fx - x0)
          const c00 = lerp(at(x0, y0, z0), at(x0 + 1, y0, z0), tx)
          const c10 = lerp(at(x0, y0 + 1, z0), at(x0 + 1, y0 + 1, z0), tx)
          const c01 = lerp(at(x0, y0, z0 + 1), at(x0 + 1, y0, z0 + 1), tx)
          const c11 = lerp(at(x0, y0 + 1, z0 + 1), at(x0 + 1, y0 + 1, z0 + 1), tx)
          field[i] += amp * lerp(lerp(c00, c10, ty), lerp(c01, c11, ty), tz)
        }
      }
    }
    amp *= 0.5
  }

  let min = Infinity
  let max = -Infinity
  for (const v of field) {
    min = Math.min(min, v)
    max = Math.max(max, v)
  }
  const data = Uint8Array.from(field, (v) => Math.round(((v - min) / (max - min)) * 255))
  const texture = new Data3DTexture(data, size, size, size)
  texture.format = RedFormat
  texture.type = UnsignedByteType
  texture.minFilter = LinearFilter
  texture.magFilter = LinearFilter
  texture.wrapS = texture.wrapT = texture.wrapR = RepeatWrapping
  texture.unpackAlignment = 1
  texture.needsUpdate = true
  return texture
}

const smooth = (t: number) => t * t * (3 - 2 * t)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
