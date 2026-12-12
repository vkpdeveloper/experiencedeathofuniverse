import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { Euler, Quaternion, Vector3 } from 'three'
import { clamp } from './mapping'

/** Detach from the directed shot to explore the frozen moment in first person. */
export function FlightCamera({ directed }: { directed: boolean }) {
  const camera = useThree((s) => s.camera)
  const controls = useThree((s) => s.controls)
  const canvas = useThree((s) => s.gl.domElement)
  const invalidate = useThree((s) => s.invalidate)
  const flight = useMemo(
    () => ({
      position: camera.position.clone(),
      orientation: camera.quaternion.clone(),
      start: camera.position.clone(),
      facing: camera.quaternion.clone(),
      turn: new Euler(0, 0, 0, 'YXZ'),
      delta: new Vector3(),
      rotation: new Quaternion(),
      keys: new Set<string>(),
      thrust: 0,
      scale:
        controls && 'target' in controls && controls.target instanceof Vector3
          ? camera.position.distanceTo(controls.target)
          : camera.position.length(),
    }),
    [camera, controls],
  )

  useEffect(() => {
    const pointers = new Map<number, { x: number; y: number }>()
    const down = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId)
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    }
    const move = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId)
      if (!p) return
      const other = [...pointers.values()].find((q) => q !== p)
      if (other) {
        const before = Math.hypot(p.x - other.x, p.y - other.y)
        const after = Math.hypot(e.clientX - other.x, e.clientY - other.y)
        flight.thrust += (after - before) * 0.004
      } else {
        flight.turn.y -= (e.clientX - p.x) * 0.004
        flight.turn.x = clamp(flight.turn.x - (e.clientY - p.y) * 0.004, -Math.PI / 2, Math.PI / 2)
      }
      p.x = e.clientX
      p.y = e.clientY
      invalidate()
    }
    const up = (e: PointerEvent) => pointers.delete(e.pointerId)
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      flight.thrust -= clamp(e.deltaY * 0.001, -0.3, 0.3)
      invalidate()
    }
    const press = (e: KeyboardEvent) => {
      flight.keys.add(e.key.toLowerCase())
      invalidate()
    }
    const release = (e: KeyboardEvent) => flight.keys.delete(e.key.toLowerCase())
    const stop = () => flight.keys.clear()
    const controller = new AbortController()
    const options = { signal: controller.signal }
    canvas.addEventListener('pointerdown', down, options)
    canvas.addEventListener('pointermove', move, options)
    canvas.addEventListener('pointerup', up, options)
    canvas.addEventListener('pointercancel', up, options)
    canvas.addEventListener('wheel', wheel, { ...options, passive: false })
    window.addEventListener('keydown', press, options)
    window.addEventListener('keyup', release, options)
    window.addEventListener('blur', stop, options)
    return () => {
      controller.abort()
      camera.position.copy(flight.start)
      camera.quaternion.copy(flight.facing)
      invalidate()
    }
  }, [camera, canvas, flight, invalidate])

  // In the observatory, place the camera before the billboards face it.
  // In a paused ending the director must run first, before we take over.
  useFrame(
    (_, dt) => {
      const f = flight
      const speed = Math.min(0.07, dt) * (f.keys.has('shift') ? 2 : 0.42)
      const held = (key: string) => Number(f.keys.has(key))
      f.orientation.copy(f.facing).multiply(f.rotation.setFromEuler(f.turn))
      const impulse = f.thrust * 0.22
      f.thrust -= impulse
      f.delta.set(
        (held('d') - held('a')) * speed,
        (held('e') - held('q')) * speed,
        (held('s') - held('w')) * speed - impulse,
      )
      f.position.addScaledVector(f.delta.applyQuaternion(f.orientation), f.scale)
      camera.position.copy(f.position)
      camera.quaternion.copy(f.orientation)
      camera.updateMatrixWorld()
      if (f.delta.lengthSq() > 1e-9) invalidate()
    },
    directed ? 0.5 : -1.5,
  )
  return null
}
