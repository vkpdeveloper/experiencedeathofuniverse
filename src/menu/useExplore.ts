import { useEffect, useRef, useState } from 'react'
import { clamp } from '../engine/mapping'

export type View = { yaw: number; pitch: number; zoom: number; free: boolean }
const initial: View = { yaw: 0, pitch: 0, zoom: 1, free: false }

export function useExplore(disabled: boolean) {
  const view = useRef({ ...initial }).current
  const [free, setFree] = useState(false)
  function reset() {
    view.yaw = view.pitch = 0
    view.zoom = 1
    view.free = false
    setFree(false)
  }
  useEffect(() => {
    if (disabled) return
    const pointers = new Map<number, { x: number; y: number }>()
    const engage = () => {
      if (view.free) return
      view.free = true
      setFree(true)
    }
    const down = (e: PointerEvent) => {
      if (!(e.target instanceof HTMLCanvasElement)) return
      e.target.setPointerCapture(e.pointerId)
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    }
    const zoom = (scale: number) => {
      engage()
      view.zoom = clamp(view.zoom * scale, 0.24, 14)
    }
    const move = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId)
      if (!p) return
      const dx = e.clientX - p.x,
        dy = e.clientY - p.y
      if (!view.free && Math.hypot(dx, dy) < 4) return
      engage()
      const other = [...pointers.values()].find((q) => q !== p)
      if (other) {
        zoom(
          Math.hypot(p.x - other.x, p.y - other.y) / Math.max(1, Math.hypot(e.clientX - other.x, e.clientY - other.y)),
        )
      } else {
        view.yaw -= dx * 0.005
        view.pitch = clamp(view.pitch - dy * 0.005, -1.48, 1.48)
      }
      p.x = e.clientX
      p.y = e.clientY
    }
    const up = (e: PointerEvent) => pointers.delete(e.pointerId)
    const wheel = (e: WheelEvent) => {
      if (e.target instanceof HTMLCanvasElement) {
        e.preventDefault()
        zoom(Math.exp(clamp(e.deltaY * 0.0014, -0.35, 0.35)))
      }
    }
    window.addEventListener('pointerdown', down)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    window.addEventListener('wheel', wheel, { passive: false })
    return () => {
      window.removeEventListener('pointerdown', down)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      window.removeEventListener('wheel', wheel)
    }
  }, [disabled, view])
  return { view, free, reset }
}
