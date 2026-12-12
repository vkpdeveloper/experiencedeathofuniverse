import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat } from 'three'
import { createRng } from '../random'

const SIZE = 256

/**
 * Four independent cloudy noise fields (one per channel) that tile, so
 * shaders get soft detail from one texture read instead of computing noise
 * per pixel. Shared by every place in the menu.
 */
function createNoiseTexture() {
  const rng = createRng(11)
  const data = new Uint8Array(SIZE * SIZE * 4)
  const field = new Float32Array(SIZE * SIZE)
  for (let channel = 0; channel < 4; channel++) {
    field.fill(0)
    let weight = 0.5
    for (let cells = 4; cells <= 64; cells *= 2) {
      const lattice = Float32Array.from({ length: cells * cells }, () => rng.next())
      const step = cells / SIZE
      for (let y = 0; y < SIZE; y++) {
        const fy = y * step
        const y0 = Math.floor(fy)
        const ty = fy - y0
        const sy = ty * ty * (3 - 2 * ty)
        const row0 = (y0 % cells) * cells
        const row1 = ((y0 + 1) % cells) * cells
        for (let x = 0; x < SIZE; x++) {
          const fx = x * step
          const x0 = Math.floor(fx)
          const tx = fx - x0
          const sx = tx * tx * (3 - 2 * tx)
          const xa = x0 % cells
          const xb = (x0 + 1) % cells
          const top = lattice[row0 + xa] + (lattice[row0 + xb] - lattice[row0 + xa]) * sx
          const bottom = lattice[row1 + xa] + (lattice[row1 + xb] - lattice[row1 + xa]) * sx
          field[y * SIZE + x] += weight * (top + (bottom - top) * sy)
        }
      }
      weight *= 0.5
    }
    for (let i = 0; i < field.length; i++) data[i * 4 + channel] = Math.round(255 * Math.min(1, field[i] / 0.97))
  }
  const texture = new DataTexture(data, SIZE, SIZE, RGBAFormat)
  texture.wrapS = texture.wrapT = RepeatWrapping
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return texture
}

let shared: DataTexture | undefined
export const noiseTexture = () => (shared ??= createNoiseTexture())
