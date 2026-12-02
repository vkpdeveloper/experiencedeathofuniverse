import { useFrame, useThree } from '@react-three/fiber'
import { useRef } from 'react'
import { Vector3 } from 'three'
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
  const glide = useRef<{ fromPos: Vector3; fromTarget: Vector3; t: number } | null>(null)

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
    if (g) {
      g.t = Math.min(1, g.t + dt / glideSeconds)
      const k = ease(g.t)
      camera.position.lerpVectors(g.fromPos, new Vector3(...shot.position), k)
      controls.target.lerpVectors(g.fromTarget, new Vector3(...shot.target), k)
      controls.update()
      if (g.t >= 1) glide.current = null
      state.invalidate()
    }
  })
}
