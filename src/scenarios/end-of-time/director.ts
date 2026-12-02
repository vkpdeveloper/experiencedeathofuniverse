import { useFrame, useThree } from '@react-three/fiber'
import { useRef } from 'react'
import { MathUtils, type PerspectiveCamera, Vector3 } from 'three'
import { getProgress } from '../../engine/timeline'

// The engine's useShots glides in straight lines, which is fine between
// similar views but not across this ending's scales (a planet a few planet
// radii away, a galaxy 30 kpc away, the multiverse 2 million kpc away): a
// straight line spends nearly the whole glide far from both. This director
// glides in log distance instead and keeps the smaller subject centred until
// the larger one fits, so every moment of a glide frames something.

export type Framing = { target: Vector3; position: Vector3 }

export type Shot = {
  /** Timeline position where this shot begins. */
  at: number
  /** Where the camera should be at progress p. Called every frame, so it can follow a moving subject. */
  frame: (p: number, camera: PerspectiveCamera, out: Framing) => void
  minDistance: number
  maxDistance: number
}

/** The parts of drei's OrbitControls this director drives. */
type Controls = { target: Vector3; minDistance: number; maxDistance: number; update: () => void }

/**
 * Distance at which a subject with the given half-width and half-height
 * fills the frame, on any screen shape.
 */
export function fitDistance(camera: PerspectiveCamera, halfWidth: number, halfHeight: number) {
  const tanV = Math.tan(MathUtils.degToRad(camera.fov / 2))
  return Math.max(halfWidth / (tanV * camera.aspect), halfHeight / tanV)
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)
// Distance changes on a steeper curve, so the scales between two subjects
// (where there is least to see) pass quickest.
const easeScale = (t: number) => (t < 0.5 ? 16 * t ** 5 : 1 - (-2 * t + 2) ** 5 / 2)

const goal: Framing = { target: new Vector3(), position: new Vector3() }
const left: Framing = { target: new Vector3(), position: new Vector3() }
const held = new Vector3()
const fromPos = new Vector3()
const fromTarget = new Vector3()
const fromDir = new Vector3()
const toDir = new Vector3()
const delta = new Vector3()

/**
 * Glides to each shot over `glideSeconds` of real time. While a shot holds,
 * the viewer can orbit and zoom freely, and the camera rides along with the
 * shot's target if it moves.
 */
export function useDirector(shots: Shot[], glideSeconds: number) {
  const camera = useThree((s) => s.camera) as PerspectiveCamera
  const controls = useThree((s) => s.controls) as Controls | null
  const active = useRef(-1)
  // A glide starts from wherever the camera was, relative to the subject of
  // the shot it is leaving, which may still be moving.
  const glide = useRef<{ from: Shot; offset: Vector3; target: Vector3; t: number } | null>(null)

  useFrame((state, dt) => {
    if (!controls) return
    const p = getProgress()
    let index = 0
    for (let i = 0; i < shots.length; i++) if (shots[i].at <= p) index = i
    const shot = shots[index]
    shot.frame(p, camera, goal)

    if (index !== active.current) {
      const previous = shots[active.current]
      active.current = index
      // The zoom limits apply once the camera has arrived (OrbitControls
      // would otherwise clamp the glide's first steps).
      controls.minDistance = 0
      controls.maxDistance = Infinity
      if (!previous) {
        camera.position.copy(goal.position)
        controls.target.copy(goal.target)
        controls.minDistance = shot.minDistance
        controls.maxDistance = shot.maxDistance
        controls.update()
        glide.current = null
        held.copy(goal.target)
      } else {
        // `held` is still the old shot's subject as of last frame.
        glide.current = {
          from: previous,
          offset: camera.position.clone().sub(held),
          target: controls.target.clone().sub(held),
          t: 0,
        }
      }
    }

    const g = glide.current
    if (g) {
      g.t = Math.min(1, g.t + dt / glideSeconds)
      const k = ease(g.t)
      g.from.frame(p, camera, left)
      fromPos.copy(left.target).add(g.offset)
      fromTarget.copy(left.target).add(g.target)
      const d0 = fromDir.subVectors(fromPos, fromTarget).length()
      const d1 = toDir.subVectors(goal.position, goal.target).length()
      const d = d0 * (d1 / d0) ** easeScale(g.t)
      // Across a big change of scale, the target moves with the distance, not
      // the clock: zooming out, the small subject stays centred until the
      // big one fits; zooming in, the camera finds the small one first.
      const w = Math.abs(Math.log(d1 / d0)) < 1 ? k : (d - d0) / (d1 - d0)
      controls.target.lerpVectors(fromTarget, goal.target, w)
      fromDir.normalize().lerp(toDir.normalize(), k).normalize()
      camera.position.copy(controls.target).addScaledVector(fromDir, d)
      controls.update()
      state.invalidate()
      if (g.t >= 1) {
        glide.current = null
        controls.minDistance = shot.minDistance
        controls.maxDistance = shot.maxDistance
      }
    } else {
      // Ride along with a moving subject (the planet crosses ~1,000 camera
      // distances per century along its galactic orbit).
      delta.subVectors(goal.target, held)
      camera.position.add(delta)
      controls.target.add(delta)
    }
    held.copy(goal.target)
  })
}
