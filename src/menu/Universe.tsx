import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef, type ReactNode } from 'react'
import { type Group, Quaternion, Vector3 } from 'three'
import { ATOM, EARTH, frames, GALAXY, GIANT, LOCAL, NEBULA, NEIGHBOUR, places, realWidth, SUN, UNIVERSE } from './cosmos'
import { clonePose, createFlight, type Flight, type Frame, originIn, rootDistance } from './flight'
import { Atom } from './places/Atom'
import { Earth } from './places/Earth'
import { Giant } from './places/Giant'
import { Hole } from './places/Hole'
import { Motes } from './places/Motes'
import { Nebula } from './places/Nebula'
import { Sky } from './places/Sky'
import { Spiral } from './places/Spiral'
import { Sun } from './places/Sun'
import { Web } from './places/Web'

/** The camera always sits this far from what it looks at; the universe is scaled around it instead. */
const REACH = 10

const X = new Vector3(1, 0, 0)
const Y = new Vector3(0, 1, 0)
const turn = new Quaternion()
const view = new Quaternion()

/**
 * Flies the camera to the picked place and lets it drift there. Each tick
 * it places every frame in the scene around the camera, so whatever is
 * near is always drawn with small, exact numbers.
 */
function Rig({ index, onWidth }: { index: number; onWidth: (metres: number) => void }) {
  const now = useRef(clonePose(places[index].pose)).current
  const target = useRef(index)
  const travel = useRef<{ flight: Flight; t: number } | null>(null)
  const look = useRef({ x: 0, y: 0, width: 0 }).current

  useEffect(() => {
    if (target.current === index) return
    target.current = index
    travel.current = { flight: createFlight(clonePose(now), places[index].pose), t: 0 }
  }, [index, now])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const t = state.clock.elapsedTime
    const flying = travel.current
    if (flying) {
      flying.t = Math.min(1, flying.t + dt / flying.flight.seconds)
      const s = flying.t
      flying.flight.at(s * s * s * (s * (6 * s - 15) + 10), now)
      if (s >= 1) travel.current = null
    }

    const width = realWidth(rootDistance(now))
    if (width !== look.width) {
      look.width = width
      onWidth(width)
    }

    // Tall screens are narrow: step back so the place still fits across.
    const aspect = state.size.width / state.size.height
    const fit = Math.max(1, 0.8 / aspect)
    // Arriving eases in from a little further out, then the view breathes.
    const settle = 1 + 0.45 * Math.exp(-t * 1.3)
    const distance = now.distance * fit * settle * (1 + 0.025 * Math.sin(t * 0.21))
    const scale = REACH / distance
    for (const frame of frames) {
      frame.size = (scale * frame.rootScale) / now.frame.rootScale
      originIn(frame, now.frame, frame.at).sub(now.center).multiplyScalar(scale)
    }

    // A slow sway, plus a little look-around with the pointer.
    const ease = 1 - Math.exp(-dt * 2.5)
    look.x += (state.pointer.x - look.x) * ease
    look.y += (state.pointer.y - look.y) * ease
    view.copy(now.facing)
    view.multiply(turn.setFromAxisAngle(Y, 0.16 * Math.sin(t * 0.11) + 0.07 * look.x))
    view.multiply(turn.setFromAxisAngle(X, 0.05 * Math.sin(t * 0.083 + 1) - 0.05 * look.y))
    state.camera.position.set(0, 0, REACH).applyQuaternion(view)
    // Look a little below the place, so it sits above the title.
    state.camera.quaternion.copy(view).multiply(turn.setFromAxisAngle(X, aspect < 1 ? -0.15 : -0.11))
  }, -2)

  return null
}

/** Holds a frame's content in the scene, and hides it while it is too small or too large to matter. */
function Within({ frame, from = 0, to = Infinity, children }: { frame: Frame; from?: number; to?: number; children: ReactNode }) {
  const group = useRef<Group>(null)
  useFrame(() => {
    const g = group.current
    if (!g) return
    g.position.copy(frame.at)
    g.scale.setScalar(frame.size)
    g.visible = frame.size > from && frame.size < to
  }, -1)
  return <group ref={group}>{children}</group>
}

/**
 * Everything in the menu's universe. `index` is the picked place;
 * `onWidth` hears the real width of the view, in metres, whenever it changes.
 */
export function Universe({ index, onWidth }: { index: number; onWidth: (metres: number) => void }) {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera)
  // Build every shader up front, so the first flight into a new place does not stutter.
  useEffect(() => {
    gl.compile(scene, camera)
  }, [gl, scene, camera])

  return (
    <>
      <Rig index={index} onWidth={onWidth} />
      <Sky />
      <Within frame={UNIVERSE} to={2e4}>
        <Web />
      </Within>
      <Within frame={LOCAL} from={2e-3} to={2e6}>
        <Spiral frame={LOCAL} seed={5} stars={70_000} arms={2} pitch={16} size={0.046} position={NEIGHBOUR} rotation={[0.9, 0.3, -0.5]} />
      </Within>
      <Within frame={GALAXY} from={5e-5} to={1e5}>
        <Spiral frame={GALAXY} seed={9} stars={110_000} arms={2} pitch={13} />
      </Within>
      <Within frame={NEBULA} from={2e-3} to={200}>
        <Nebula />
      </Within>
      <Hole />
      <Within frame={SUN} from={1e-5} to={1e4}>
        <Sun />
      </Within>
      <Within frame={GIANT} from={1e-2} to={1e3}>
        <Giant />
      </Within>
      <Within frame={EARTH} from={1e-2} to={1e8}>
        <Earth />
      </Within>
      <Within frame={ATOM} from={0.03}>
        <Atom />
      </Within>
      <Motes />
    </>
  )
}
