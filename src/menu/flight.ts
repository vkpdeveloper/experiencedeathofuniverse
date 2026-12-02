import { Quaternion, Vector3 } from 'three'

// The menu spans the whole universe down to one atom: far more powers of
// ten than a number can hold in one coordinate system. So space is a tree
// of frames, each with its own units, and every position is kept in the
// frame it is close to. Nothing is ever measured from a far-away origin.

/** A coordinate system nested inside its parent's. */
export type Frame = {
  parent: Frame | null
  /** This frame's origin, in the parent's units. */
  offset: Vector3
  /** Parent units per unit of this frame. */
  scale: number
  /** Root units per unit of this frame. */
  rootScale: number
  depth: number
  /** Scene units per unit of this frame right now. The camera rig sets it, and `at`, every tick. */
  size: number
  /** Where this frame's origin is in the scene right now. */
  at: Vector3
}

export function createFrame(parent: Frame | null, offset: [number, number, number] = [0, 0, 0], scale = 1): Frame {
  return {
    parent,
    offset: new Vector3(...offset),
    scale,
    rootScale: (parent?.rootScale ?? 1) * scale,
    depth: (parent?.depth ?? -1) + 1,
    size: 1,
    at: new Vector3(),
  }
}

const pa = new Vector3()
const pb = new Vector3()

/**
 * Where frame `a`'s origin is, in frame `b`'s units. Both are walked up to
 * their nearest shared ancestor, so the answer is as precise as the gap
 * between them, however deep they are.
 */
export function originIn(a: Frame, b: Frame, out: Vector3) {
  pa.set(0, 0, 0)
  pb.set(0, 0, 0)
  let x = a
  let y = b
  while (x !== y) {
    if (x.depth >= y.depth) {
      pa.multiplyScalar(x.scale).add(x.offset)
      x = x.parent!
    } else {
      pb.multiplyScalar(y.scale).add(y.offset)
      y = y.parent!
    }
  }
  return out.subVectors(pa, pb).multiplyScalar(x.rootScale / b.rootScale)
}

/** Where the camera is: `distance` from `center` (both in `frame`'s units), on the side `facing` points to. */
export type Pose = { frame: Frame; center: Vector3; distance: number; facing: Quaternion }

export const clonePose = (p: Pose): Pose => ({ ...p, center: p.center.clone(), facing: p.facing.clone() })

/** How far the camera is from what it looks at, in root units. */
export const rootDistance = (p: Pose) => p.distance * p.frame.rootScale

const SEGMENTS = 256

/**
 * A camera move between two poses that may differ in scale by dozens of
 * powers of ten. Distance changes steadily in log space (each moment zooms
 * by the same factor) and the centre moves at a speed proportional to the
 * distance, so the move looks like a straight dive at its target however
 * far it goes. Going sideways between two small things first pulls back
 * until both fit in view.
 */
export function createFlight(from: Pose, to: Pose) {
  const a = from.frame
  const b = to.frame
  // The other end's centre, measured from this end's centre in this end's units.
  const toB = originIn(b, a, new Vector3()).addScaledVector(to.center, b.rootScale / a.rootScale).sub(from.center)
  const toA = originIn(a, b, new Vector3()).addScaledVector(from.center, a.rootScale / b.rootScale).sub(to.center)

  const la = Math.log(rootDistance(from))
  const lb = Math.log(rootDistance(to))
  const span = Math.min(toB.length() * a.rootScale, toA.length() * b.rootScale)
  const pullBack = span > 0 ? Math.max(0, Math.log(span * 0.6) - Math.max(la, lb)) : 0
  const logDistance = (s: number) => la + (lb - la) * s + pullBack * 4 * s * (1 - s)

  // How much of the way the centre has gone by each step, and how much is
  // left. Each is summed from its own end, so both stay exact where they
  // are tiny, which is exactly where the camera is close to something.
  const logs = Float64Array.from({ length: SEGMENTS + 1 }, (_, i) => logDistance(i / SEGMENTS))
  /** Distance summed over step `i` between fractions `f0` and `f1` of it (log distance is a straight line within a step). */
  const within = (i: number, f0: number, f1: number) => {
    const rise = (logs[i + 1] - logs[i]) * (f1 - f0)
    const mean = rise === 0 ? 1 : Math.expm1(rise) / rise
    return ((f1 - f0) / SEGMENTS) * Math.exp(logs[i] + (logs[i + 1] - logs[i]) * f0) * mean
  }
  const done = new Float64Array(SEGMENTS + 1)
  const left = new Float64Array(SEGMENTS + 1)
  for (let i = 0; i < SEGMENTS; i++) done[i + 1] = done[i] + within(i, 0, 1)
  for (let i = SEGMENTS - 1; i >= 0; i--) left[i] = left[i + 1] + within(i, 0, 1)
  const whole = done[SEGMENTS]

  return {
    /** 4 means a slow, far zoom; 1.2 is a short hop. */
    seconds: Math.min(4.2, 1.1 + 0.16 * (Math.abs(lb - la) + 2 * pullBack)),
    /** Writes the pose at `s` (0 = start, 1 = arrived) into `out`. */
    at(s: number, out: Pose) {
      const x = Math.min(1, Math.max(0, s)) * SEGMENTS
      const i = Math.min(SEGMENTS - 1, Math.floor(x))
      const soFar = done[i] + within(i, 0, x - i)
      if (soFar < whole / 2) {
        out.frame = a
        out.center.copy(from.center).addScaledVector(toB, soFar / whole)
      } else {
        out.frame = b
        out.center.copy(to.center).addScaledVector(toA, (left[i + 1] + within(i, x - i, 1)) / whole)
      }
      out.distance = Math.exp(logDistance(s)) / out.frame.rootScale
      out.facing.slerpQuaternions(from.facing, to.facing, s * s * (3 - 2 * s))
    },
  }
}

export type Flight = ReturnType<typeof createFlight>
