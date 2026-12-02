import { BufferAttribute, BufferGeometry } from 'three'
import { ImprovedNoise } from 'three/examples/jsm/math/ImprovedNoise.js'
import { createRng, deriveSeed } from '../../engine/random'

// A human brain as a solid surface, grown from three displaced spheres:
// the folded cerebrum, the striped cerebellum under its back, and the
// brainstem. Proportions follow a real adult brain (about 167 mm long, 140 mm
// wide, 93 mm high); +z is the front. Scene units: about 0.016 long.

type Vec3 = [number, number, number]
/** Where the surface is in direction `d` from the part's centre, and how raised it is there (0 = bottom of a groove, 1 = crown of a fold). */
type Surface = (dx: number, dy: number, dz: number) => { at: Vec3; crown: number }

const perlin = new ImprovedNoise()
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** The cerebrum. `folds` sets how many folds cross it: fewer for meshes too coarse to carry them. */
function cerebrum(offset: Vec3, folds: number): Surface {
  const [ox, oy, oz] = offset
  return (dx, dy, dz) => {
    // Egg-shaped from above (wider at the back), taller at the back, flat underneath.
    const a = 0.0068 * (1 - 0.1 * dz)
    const b = dy < 0 ? 0.0036 : 0.005 * (1 - 0.1 * dz)
    let r = 1 / Math.hypot(dx / a, dy / b, dz / 0.0082)

    // The longitudinal fissure splits it into two hemispheres (not underneath).
    const top = smooth(-0.5, -0.1, dy)
    const cleft = Math.exp(-((dx / 0.05) ** 2)) * top
    r *= 1 - 0.05 * Math.exp(-((dx / 0.22) ** 2)) * top - 0.17 * cleft

    // Temporal lobes bulge low on each side; the lateral (Sylvian) fissure runs above them.
    const side = Math.abs(dx)
    r *= 1 + 0.13 * Math.exp(-((side - 0.78) ** 2 + (dy + 0.42) ** 2 + (dz - 0.3) ** 2) / 0.1)
    const sylvian =
      Math.exp(-(((dy + 0.08 + 0.48 * dz) / 0.045) ** 2)) * smooth(0.35, 0.6, side) * smooth(-0.45, -0.2, dz) * (1 - smooth(0.55, 0.75, dz))
    r *= 1 - 0.08 * sylvian

    // Folds: grooves (sulci) are the zero lines of a warped noise field, so
    // they wind, branch and close on themselves like the real ones. Between
    // them the surface rises steeply and rounds off, like a real fold (gyrus).
    const wx = 0.5 * perlin.noise(dx * 1.9 + ox, dy * 1.9 + oy, dz * 1.9 + oz)
    const wy = 0.5 * perlin.noise(dx * 1.9 + oy, dy * 1.9 + oz, dz * 1.9 + ox)
    const wz = 0.5 * perlin.noise(dx * 1.9 + oz, dy * 1.9 + ox, dz * 1.9 + oy)
    const n = perlin.noise(dx * folds + wx + ox, dy * folds + wy + oy, dz * folds + wz + oz)
    const crown = Math.min(1, Math.abs(n) / 0.3) ** 0.6
    r *= 1 - 0.085 * (1 - crown) + 0.025 * perlin.noise(dx * 1.3 - ox, dy * 1.3 - oy, dz * 1.3 - oz)

    return { at: [dx * r, dy * r, dz * r], crown: crown * (1 - 0.85 * cleft) * (1 - 0.8 * sylvian) }
  }
}

/** The cerebellum: fine, nearly horizontal ridges (folia) and a notch down the middle. */
function cerebellum(offset: Vec3): Surface {
  return (dx, dy, dz) => {
    const wobble = perlin.noise(dx * 2 + offset[0], dy * 2, dz * 2 + offset[2])
    const ridge = 0.5 + 0.5 * Math.sin(dy * 40 + dz * 9 + 3 * wobble)
    const notch = Math.exp(-((dx / 0.13) ** 2)) * (dz < 0 ? 1 : 0.3)
    const r = (1 / Math.hypot(dx / 0.0046, dy / 0.0023, dz / 0.0029)) * (1 - 0.05 * (1 - ridge) - 0.1 * notch)
    return { at: [dx * r, dy * r - 0.0037, dz * r - 0.0052], crown: ridge * (1 - 0.7 * notch) }
  }
}

/** The brainstem: leaning back as it descends, with the pons bulging forward near the top. */
const brainstem: Surface = (dx, dy, dz) => {
  const pons = Math.exp(-(((dy - 0.45) / 0.3) ** 2)) * Math.max(dz, 0)
  const r = (1 / Math.hypot(dx / 0.00125, dy / 0.0036, dz / 0.00125)) * (1 + 0.3 * pons)
  const y = dy * r
  return { at: [dx * r, y - 0.0056, dz * r - 0.0027 + 0.25 * y], crown: 0.75 }
}

/**
 * A sphere of directions (a cube blown up into a ball, `n` quads along each
 * edge) pushed out to `surface`. Normals come from the surface itself, so the
 * cube's seams don't show.
 */
function grow(surface: Surface, n: number) {
  const positions: number[] = []
  const normals: number[] = []
  const crowns: number[] = []
  const indices: number[] = []
  const e = 0.6 / n
  const point = (x: number, y: number, z: number) => {
    const k = 1 / Math.hypot(x, y, z)
    return surface(x * k, y * k, z * k)
  }
  for (let face = 0; face < 6; face++) {
    const base = positions.length / 3
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        // tan() spreads the grid evenly over the sphere.
        const u = Math.tan(((i / n) * 2 - 1) * (Math.PI / 4))
        const v = Math.tan(((j / n) * 2 - 1) * (Math.PI / 4))
        const d: Vec3 = [[1, v, -u], [-1, v, u], [u, 1, -v], [u, -1, v], [u, v, 1], [-u, v, -1]][face] as Vec3
        const k = 1 / Math.hypot(...d)
        const [x, y, z] = [d[0] * k, d[1] * k, d[2] * k]
        // Two directions across the surface, for the normal.
        const t1: Vec3 = Math.abs(y) < 0.9 ? [-z, 0, x] : [0, z, -y]
        const t2: Vec3 = [y * t1[2] - z * t1[1], z * t1[0] - x * t1[2], x * t1[1] - y * t1[0]]
        const here = surface(x, y, z)
        const p1 = point(x + e * t1[0], y + e * t1[1], z + e * t1[2]).at
        const p2 = point(x + e * t2[0], y + e * t2[1], z + e * t2[2]).at
        const a: Vec3 = [p1[0] - here.at[0], p1[1] - here.at[1], p1[2] - here.at[2]]
        const b: Vec3 = [p2[0] - here.at[0], p2[1] - here.at[1], p2[2] - here.at[2]]
        let nx = a[1] * b[2] - a[2] * b[1]
        let ny = a[2] * b[0] - a[0] * b[2]
        let nz = a[0] * b[1] - a[1] * b[0]
        const flip = nx * x + ny * y + nz * z < 0 ? -1 : 1
        const len = flip / Math.hypot(nx, ny, nz)
        nx *= len
        ny *= len
        nz *= len
        positions.push(...here.at)
        normals.push(nx, ny, nz)
        crowns.push(here.crown)
      }
    }
    // Each face's (u, v) axes are chosen so u x v points outward: one winding fits all six.
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const a = base + j * (n + 1) + i
        indices.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1)
      }
    }
  }
  return { positions, normals, crowns, indices }
}

/**
 * The whole brain. Per vertex: `aCrown` (0 in a groove, 1 on a fold) and
 * `aOrder` = (when it forms, when it crumbles), both 0..1. It forms roughly
 * from the stem upward, in patches, and crumbles in patches.
 * `detail` is the number of quads along a cube edge for the cerebrum.
 */
export function makeBrain(seed: number, detail = 136) {
  const rng = createRng(deriveSeed(seed, 'bb-brain'))
  const offset: Vec3 = [rng.range(0, 90), rng.range(0, 90), rng.range(0, 90)]
  const parts = [
    grow(cerebrum(offset, detail >= 96 ? 5 : 3.3), detail),
    grow(cerebellum(offset), Math.round(detail * 0.42)),
    grow(brainstem, Math.round(detail * 0.18)),
  ]

  const count = parts.reduce((sum, p) => sum + p.crowns.length, 0)
  const position = new Float32Array(count * 3)
  const normal = new Float32Array(count * 3)
  const crown = new Float32Array(count)
  const order = new Float32Array(count * 2)
  const index: number[] = []
  let at = 0
  for (const part of parts) {
    for (const i of part.indices) index.push(i + at)
    position.set(part.positions, at * 3)
    normal.set(part.normals, at * 3)
    crown.set(part.crowns, at)
    for (let v = 0; v < part.crowns.length; v++) {
      const [x, y, z] = [part.positions[v * 3], part.positions[v * 3 + 1], part.positions[v * 3 + 2]]
      const rise = 0.75 * ((y + 0.0092) / 0.0142) + 0.25 * ((z + 0.0082) / 0.0164)
      const patch = 0.5 + 0.9 * perlin.noise(x * 260 + offset[0], y * 260 + offset[1], z * 260 + offset[2])
      const crumble = 0.5 + 0.9 * perlin.noise(x * 200 - offset[2], y * 200 - offset[0], z * 200 - offset[1])
      order[(at + v) * 2] = Math.min(1, Math.max(0, 0.55 * rise + 0.45 * patch))
      order[(at + v) * 2 + 1] = Math.min(1, Math.max(0, crumble))
    }
    at += part.crowns.length
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(position, 3))
  geometry.setAttribute('normal', new BufferAttribute(normal, 3))
  geometry.setAttribute('aCrown', new BufferAttribute(crown, 1))
  geometry.setAttribute('aOrder', new BufferAttribute(order, 2))
  geometry.setIndex(index)
  return geometry
}
