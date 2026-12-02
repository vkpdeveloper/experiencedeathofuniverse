import { Matrix4, Quaternion, Vector3 } from 'three'
import { createRng } from '../engine/random'
import { scenarios, type ScenarioId } from '../scenarios'
import { createFrame, rootDistance, type Frame, type Pose } from './flight'

// The menu's universe: one fixed place (the same on every visit, so every
// view is composed), from the whole observable universe down to one atom.
// Each ending lives where it happens or begins.
//
// Sizes inside a frame are true to each other. The steps between frames
// are shortened (a real zoom from a galaxy to its black hole would cross
// ten powers of ten with nothing to see), and the size shown on screen
// (`across`) is the real one.

const SEED = 4

// ---- The cosmic web (root frame; the ball of galaxies is 100 units in radius) ----

export const WEB_RADIUS = 100

/** The middle of a great empty region, cleared when the web is laid out. */
const VOID = new Vector3(-24, 14, 34)
const VOID_RADIUS = 17

export type Filament = {
  from: number
  to: number
  bend: Vector3
  /** Two sideways directions and phases: threads wander instead of running straight. */
  sway: [Vector3, Vector3]
  phase: [number, number]
}

function layoutWeb() {
  const rng = createRng(SEED)
  const nodes: Vector3[] = []
  while (nodes.length < 420) {
    const p = new Vector3(...rng.direction()).multiplyScalar(0.95 * WEB_RADIUS * Math.cbrt(rng.next()))
    if (p.distanceTo(VOID) > VOID_RADIUS && nodes.every((n) => n.distanceTo(p) > 8.5)) nodes.push(p)
  }
  // Each knot is tied to its nearest neighbours, but not to far ones:
  // long straight threads would make the web look like a wire frame.
  const filaments: Filament[] = []
  nodes.forEach((a, i) => {
    const nearest = nodes
      .map((b, j) => ({ j, d: a.distanceTo(b) }))
      .filter(({ j }) => j !== i)
      .sort((p, q) => p.d - q.d)
      .slice(0, 3)
    for (const { j, d } of nearest) {
      if (d > 1.6 * nearest[0].d || filaments.some((f) => f.from === j && f.to === i)) continue
      const along = nodes[j].clone().sub(a).normalize()
      const side = new Vector3(...rng.direction()).cross(along).normalize()
      filaments.push({
        from: i,
        to: j,
        bend: a.clone().add(nodes[j]).multiplyScalar(0.5).addScaledVector(side, rng.range(-0.22, 0.22) * d),
        sway: [side.clone().multiplyScalar(0.05 * d), side.clone().cross(along).multiplyScalar(0.05 * d)],
        phase: [rng.range(0, 6.28), rng.range(0, 6.28)],
      })
    }
  })
  const degree = nodes.map((_, i) => filaments.filter((f) => f.from === i || f.to === i).length)
  return { nodes, filaments, degree }
}

export const web = layoutWeb()

/** A point along a filament, 0..1. */
export function alongFilament(f: Filament, t: number, out: Vector3) {
  const u = 1 - t
  // The sway fades to nothing at both ends, where the thread meets its knots.
  const loose = 4 * u * t
  return out
    .copy(web.nodes[f.from])
    .multiplyScalar(u * u)
    .addScaledVector(f.bend, 2 * u * t)
    .addScaledVector(web.nodes[f.to], t * t)
    .addScaledVector(f.sway[0], loose * Math.sin(t * 9 + f.phase[0]))
    .addScaledVector(f.sway[1], loose * Math.sin(t * 14 + f.phase[1]))
}

// The view of the web is centred on its best-connected knot, the cluster is
// the richest knot on the rim of the void, and the Local Group sits just
// off a thread leading to it.
const byDegree = web.nodes.map((_, i) => i).sort((i, j) => web.degree[j] - web.degree[i])
const HUB = web.nodes[byDegree.find((i) => web.nodes[i].length() > 30 && web.nodes[i].length() < 50 && web.nodes[i].distanceTo(VOID) > 45)!]

export const CLUSTER_NODE = byDegree.find((i) => web.nodes[i].distanceTo(VOID) < VOID_RADIUS + 9)!
const CLUSTER = web.nodes[CLUSTER_NODE]

const LOCAL_GROUP = (() => {
  const thread = web.filaments.find((f) => f.from === CLUSTER_NODE || f.to === CLUSTER_NODE)!
  const on = alongFilament(thread, 0.5, new Vector3())
  const away = on.clone().sub(VOID).normalize()
  return on.addScaledVector(away, 4)
})()

/** Where the void's one lonely dwarf galaxy drifts. */
export const LONELY = VOID

// ---- Frames ----

const xyz = (v: Vector3): [number, number, number] => [v.x, v.y, v.z]

/** The observable universe. */
export const UNIVERSE = createFrame(null)
/** Our galaxy and its big neighbour. 1 = the gap between them. */
export const LOCAL = createFrame(UNIVERSE, xyz(LOCAL_GROUP), 0.25)
/** Where the neighbour galaxy sits in the Local Group. */
export const NEIGHBOUR: [number, number, number] = [0.46, 0.3, -0.3]
/** Our galaxy. 1 = the disk's scale length; the disk lies in the xz plane. */
export const GALAXY = createFrame(LOCAL, [-0.4, -0.24, 0.12], 0.036)
/** A dying star's shell of gas, out in a spiral arm. 1 = its radius. */
export const NEBULA = createFrame(GALAXY, [2.05, 0.03, 1.35], 3e-4)
/** The black hole at the galaxy's centre. 1 = the radius of its shadow. */
export const HOLE = createFrame(GALAXY, [0, 0, 0], 1e-6)
/** The Sun. 1 = its radius. */
export const SUN = createFrame(GALAXY, [-1.7, 0.02, -1.85], 3e-8)
/** A ringed giant planet. 1 = its radius. */
export const GIANT = createFrame(SUN, [760, 0, 480], 0.1)
/** Earth. 1 = its radius. */
export const EARTH = createFrame(SUN, [-70, 0, 203], 0.02)
/** One atom adrift above Earth. 1 = the radius of its electron cloud. */
export const ATOM = createFrame(EARTH, [1.7, 2.2, 2.4], 1e-6)

export const frames = [UNIVERSE, LOCAL, GALAXY, NEBULA, HOLE, SUN, GIANT, EARTH, ATOM]

/** The direction sunlight travels at a planet's frame. */
export const sunlight = (planet: Frame) => planet.offset.clone().normalize()

// ---- Places ----

const UP = new Vector3(0, 1, 0)
const ORIGIN = new Vector3()

/** Faces the camera sitting in direction `from` of what it looks at. `roll` tips the horizon. */
function facing(from: [number, number, number] | Vector3, roll = 0) {
  const eye = from instanceof Vector3 ? from.clone() : new Vector3(...from)
  const q = new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(eye, ORIGIN, UP))
  return q.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), roll))
}

const LIGHT_YEAR = 9.4607e15

type Spot = {
  /** The place, in a few plain words. */
  where: string
  /** Real width of the view, in metres. */
  across: number
  pose: Pose
}

const spots: Record<ScenarioId, Spot> = {
  'heat-death': {
    where: 'The observable universe',
    across: 93e9 * LIGHT_YEAR,
    pose: { frame: UNIVERSE, center: new Vector3(), distance: 262, facing: facing([0.25, 0.2, 1]) },
  },
  cyclic: {
    where: 'The cosmic web',
    across: 1e9 * LIGHT_YEAR,
    pose: { frame: UNIVERSE, center: HUB.clone(), distance: 21, facing: facing(HUB) },
  },
  'boltzmann-brains': {
    where: 'A void between galaxies',
    across: 3e8 * LIGHT_YEAR,
    pose: { frame: UNIVERSE, center: VOID.clone(), distance: 9, facing: facing(VOID) },
  },
  'big-bounce': {
    where: 'A cluster of galaxies',
    across: 1e7 * LIGHT_YEAR,
    pose: { frame: UNIVERSE, center: CLUSTER.clone(), distance: 6, facing: facing(VOID.clone().sub(CLUSTER)) },
  },
  'big-crunch': {
    where: 'Our galaxy and Andromeda',
    across: 3e6 * LIGHT_YEAR,
    pose: { frame: LOCAL, center: new Vector3(0.03, 0.03, -0.09), distance: 1.5, facing: facing([0.1, 0.25, 1], -0.37) },
  },
  'vacuum-decay': {
    where: 'The Milky Way',
    across: 1e5 * LIGHT_YEAR,
    pose: { frame: GALAXY, center: new Vector3(), distance: 9.5, facing: facing([0.25, 0.75, 1], 0.35) },
  },
  'everything-evaporates': {
    where: 'The shell of a dying star',
    across: 3 * LIGHT_YEAR,
    pose: { frame: NEBULA, center: new Vector3(), distance: 3.6, facing: facing([0.3, 0.2, 1]) },
  },
  'conformal-cyclic': {
    where: 'The black hole at the heart of the galaxy',
    across: 2e11,
    pose: { frame: HOLE, center: new Vector3(), distance: 15, facing: facing([0.2, 0.17, 1], -0.12) },
  },
  'little-rip': {
    where: 'The Sun',
    across: 1.39e9,
    pose: { frame: SUN, center: new Vector3(), distance: 4.6, facing: facing([-0.5, 0.25, 1]) },
  },
  'end-of-time': {
    where: 'A ringed giant planet',
    across: 2.8e8,
    pose: { frame: GIANT, center: new Vector3(), distance: 7, facing: facing([-1, 0.2, 0.45], 0.2) },
  },
  'big-rip': {
    where: 'Earth',
    across: 1.2742e7,
    pose: { frame: EARTH, center: new Vector3(), distance: 3.5, facing: facing([0.95, 0.3, -0.25]) },
  },
  'bubble-of-nothing': {
    where: 'One hydrogen atom',
    across: 1e-10,
    pose: { frame: ATOM, center: new Vector3(), distance: 4.4, facing: facing([0.92, 0.08, 0.39]) },
  },
}

/** The endings, from the largest place to the smallest: stepping to the next one dives deeper. */
export const places = scenarios
  .map((s) => ({ ...s, ...spots[s.id] }))
  .sort((p, q) => rootDistance(q.pose) - rootDistance(p.pose))

const anchors = places.map((p) => [Math.log(rootDistance(p.pose)), Math.log(p.across)] as const).reverse()

/** The real width of the view, in metres, for a camera `distance` root units from what it looks at. */
export function realWidth(distance: number) {
  const l = Math.log(distance)
  // Between two places the real size follows the zoom; past the ends it scales with it.
  let i = 1
  while (i < anchors.length - 1 && l > anchors[i][0]) i++
  const [l0, w0] = anchors[i - 1]
  const [l1, w1] = anchors[i]
  if (l <= l0) return Math.exp(w0 + l - l0)
  if (l >= l1) return Math.exp(w1 + l - l1)
  return Math.exp(w0 + ((w1 - w0) * (l - l0)) / (l1 - l0))
}

const UNITS: [number, string][] = [
  [LIGHT_YEAR, 'light-years'],
  [1e3, 'km'],
  [1, 'm'],
  [1e-3, 'mm'],
  [1e-6, 'micrometres'],
  [1e-9, 'nanometres'],
]
const WORDS: [number, string][] = [
  [1e9, ' billion'],
  [1e6, ' million'],
  [1, ''],
]

/** "3 million light-years", "280,000 km", "0.1 nanometres". */
export function formatWidth(metres: number) {
  const [unit, name] = UNITS.find(([size]) => metres >= size * 0.095) ?? UNITS[UNITS.length - 1]
  const n = metres / unit
  const [word, suffix] = WORDS.find(([size]) => n >= size) ?? WORDS[2]
  return `${Number((n / word).toPrecision(2)).toLocaleString('en-US')}${suffix} ${name}`
}
