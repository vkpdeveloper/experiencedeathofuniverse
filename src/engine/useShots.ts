import { useFrame, useThree } from '@react-three/fiber'
import { useRef } from 'react'
import { Quaternion, Vector3 } from 'three'
import { getProgress } from './timeline'

/** The parts of drei's OrbitControls this hook drives. */
type OrbitControls = { target: Vector3; minDistance: number; maxDistance: number; update: () => void }

export type Shot = {
  /** Timeline position where this shot begins. */
  at: number
  /** Where the camera looks (orbit centre). */
  target: [number, number, number]
  /** Camera position. */
  position: [number, number, number]
  /** Zoom limits while this shot is active. */
  minDistance?: number
  maxDistance?: number
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

/**
 * Director camera. When the timeline enters a new shot the camera glides
 * there (over `glideSeconds` of real time); between shots the viewer is free
 * to orbit and zoom. Works while paused and when scrubbing backwards.
 */
export function useShots(shots: Shot[], glideSeconds = 2.2) {
  const camera = useThree((s) => s.camera)
  const controls = useThree((s) => s.controls) as OrbitControls | null
  const active = useRef(-1)
  const glide = useRef<{
    from: Vector3
    target: Vector3
    end: Vector3
    rotation: Quaternion
    distance: number
    ratio: number
    t: number
  } | null>(null)
  const rotation = useRef(new Quaternion()).current

  useFrame((state, dt) => {
    if (!controls) return
    const p = getProgress()
    let index = 0
    for (let i = 0; i < shots.length; i++) if (shots[i].at <= p) index = i
    const shot = shots[index]

    if (index !== active.current) {
      const first = active.current === -1
      active.current = index
      if (first) {
        controls.minDistance = shot.minDistance ?? 0
        controls.maxDistance = shot.maxDistance ?? Infinity
        camera.position.set(...shot.position)
        controls.target.set(...shot.target)
        controls.update()
        glide.current = null
      } else {
        // Interpolate the direction around the subject and the distance in
        // log space. A straight chord would cut through the object on a turn.
        const end = new Vector3(...shot.target)
        const from = camera.position.clone().sub(controls.target)
        const to = new Vector3(...shot.position).sub(end)
        const distance = Math.max(1e-12, from.length())
        glide.current = {
          from,
          target: controls.target.clone(),
          end,
          distance,
          ratio: to.length() / distance,
          rotation: new Quaternion().setFromUnitVectors(from.normalize(), to.normalize()),
          t: 0,
        }
        controls.minDistance = 0
        controls.maxDistance = Infinity
      }
    }

    const g = glide.current
    if (g) {
      g.t = Math.min(1, g.t + dt / glideSeconds)
      const k = ease(g.t)
      rotation.identity().slerp(g.rotation, k)
      controls.target.lerpVectors(g.target, g.end, k)
      camera.position
        .copy(g.from)
        .applyQuaternion(rotation)
        .multiplyScalar(g.distance * g.ratio ** k)
        .add(controls.target)
      if (g.t >= 1) {
        controls.minDistance = shot.minDistance ?? 0
        controls.maxDistance = shot.maxDistance ?? Infinity
        glide.current = null
      }
      controls.update()
      state.invalidate()
    }
  })
}
