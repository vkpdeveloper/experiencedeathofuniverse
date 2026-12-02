import { useFrame, useThree } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import { Quaternion, Vector3 } from 'three'
import { getProgress } from '../../engine/timeline'
import type { Shot } from '../../engine/useShots'

type OrbitControls = { target: Vector3; minDistance: number; maxDistance: number; update: () => void }

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)
/** Gentler at the start than `ease`, so a long travel gets going sooner. */
const travel = (t: number) => (1 - Math.cos(Math.PI * t)) / 2

/** Targets closer than this count as the same subject: the camera swings around it. */
const SAME_SUBJECT = 5
/** While travelling, the camera keeps at least this far from the subject it is leaving. */
const CLEARANCE = 4.5

/**
 * The engine's useShots glides position and target in straight lines. Here
 * the subjects are tens of units apart in a dead, black sky, so a straight
 * glide would look at empty space halfway, or cut through a body. Instead:
 * - between subjects the camera turns to the next one first, then travels,
 *   never passing closer than CLEARANCE to the one it leaves;
 * - around one subject it swings at a smoothly changing distance; the final
 *   pull-back leaves the dark inside of the halo quickly.
 * Between glides the viewer is free to orbit (autoRotate keeps it moving).
 */
export function useDirector(shots: Shot[], glideSeconds = 2.8) {
  const camera = useThree((s) => s.camera)
  const controls = useThree((s) => s.controls) as OrbitControls | null
  const active = useRef(-1)
  const glide = useRef<{ fromPos: Vector3; fromTarget: Vector3; t: number } | null>(null)
  const v = useMemo(
    () => ({ to: new Vector3(), toTarget: new Vector3(), a: new Vector3(), b: new Vector3(), turn: new Quaternion(), part: new Quaternion() }),
    [],
  )

  useFrame((state, dt) => {
    if (!controls) return
    const p = getProgress()
    let index = 0
    for (let i = 0; i < shots.length; i++) if (shots[i].at <= p) index = i
    const shot = shots[index]

    if (index !== active.current) {
      const first = active.current === -1
      active.current = index
      controls.minDistance = shot.minDistance ?? 0
      controls.maxDistance = shot.maxDistance ?? Infinity
      if (first) {
        camera.position.set(...shot.position)
        controls.target.set(...shot.target)
        controls.update()
        glide.current = null
      } else {
        glide.current = { fromPos: camera.position.clone(), fromTarget: controls.target.clone(), t: 0 }
      }
    }

    const g = glide.current
    if (!g) return
    g.t = Math.min(1, g.t + dt / glideSeconds)
    v.to.set(...shot.position)
    v.toTarget.set(...shot.target)

    if (g.fromTarget.distanceTo(v.toTarget) < SAME_SUBJECT) {
      const from = v.a.subVectors(g.fromPos, g.fromTarget)
      const to = v.b.subVectors(v.to, v.toTarget)
      // A huge pull-back rushes out and settles, so it doesn't linger close in.
      const k = to.length() > 10 * from.length() ? 1 - (1 - g.t) ** 3 : ease(g.t)
      controls.target.lerpVectors(g.fromTarget, v.toTarget, k)
      const distance = from.length() + (to.length() - from.length()) * k
      v.turn.setFromUnitVectors(from.normalize(), to.normalize())
      v.part.identity().slerp(v.turn, k)
      camera.position.copy(controls.target).addScaledVector(from.applyQuaternion(v.part), distance)
    } else {
      // Look first (the target arrives in the first 40% of the glide), then go.
      controls.target.lerpVectors(g.fromTarget, v.toTarget, ease(Math.min(1, g.t / 0.4)))
      camera.position.lerpVectors(g.fromPos, v.to, travel(g.t))
      const away = v.a.subVectors(camera.position, g.fromTarget)
      if (away.length() < CLEARANCE) camera.position.copy(g.fromTarget).addScaledVector(away.normalize(), CLEARANCE)
    }
    controls.update()
    state.invalidate()
    if (g.t >= 1) glide.current = null
  })
}
