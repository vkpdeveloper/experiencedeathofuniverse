import { useFrame } from '@react-three/fiber'
import { useEffect, useRef, type ReactNode } from 'react'
import { type Group, Quaternion, Vector3 } from 'three'
import {
  ATOM,
  EARTH,
  frames,
  GALAXY,
  GIANT,
  HOLE,
  LOCAL,
  NEBULA,
  NEIGHBOUR,
  places,
  realWidth,
  SUN,
  UNIVERSE,
} from './cosmos'
import { clonePose, createFlight, type Flight, type Frame, originIn, rootDistance } from './flight'
import { Atom } from './places/Atom'
import { Earth } from './places/Earth'
import { Giant } from './places/Giant'
import type { View } from './useExplore'
import { Horizon } from './places/Horizon'
import { Hole } from './places/Hole'
import { Motes } from './places/Motes'
import { Nebula } from './places/Nebula'
import { Starfield } from '../engine/universe/Starfield'
import { smoothstep } from '../engine/mapping'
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
type Props = { index: number; view: View; onWidth: (metres: number) => void }

function Rig({ index, onWidth, view: input }: Props) {
  const now = useRef(clonePose(places[index].pose)).current
  const target = useRef(index)
  const travel = useRef<{ flight: Flight; t: number } | null>(null)
  const reducedMotion = useRef(matchMedia('(prefers-reduced-motion: reduce)').matches).current
  const look = useRef({ x: 0, y: 0, zoom: 1, width: 0, offset: 1 }).current

  useEffect(() => {
    if (target.current === index) return
    target.current = index
    travel.current = { flight: createFlight(clonePose(now), places[index].pose), t: 0 }
  }, [index, now])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const t = reducedMotion ? 0 : state.clock.elapsedTime
    const flying = travel.current
    if (flying) {
      flying.t = reducedMotion ? 1 : Math.min(1, flying.t + dt / flying.flight.seconds)
      const s = flying.t
      flying.flight.at(s * s * s * (s * (6 * s - 15) + 10), now)
      if (s >= 1) travel.current = null
    }

    const aspect = state.size.width / state.size.height
    const portrait = aspect < 0.92
    const ease = 1 - Math.exp(-dt * 7)
    look.offset += ((input.free ? 0 : 1) - look.offset) * ease
    // Keep the observer outside solid bodies, even at maximum zoom.
    const min = now.frame === SUN || now.frame === GIANT || now.frame === EARTH || now.frame === HOLE ? 1.32 : 0
    look.zoom += (input.zoom - look.zoom) * ease
    const fit = portrait ? Math.max(1, 0.71 / aspect) : 1
    const distance = Math.max(min, now.distance * fit * look.zoom)
    // Portrait framing moves the camera back, but the reference scale
    // should only change when the observer actually zooms or travels.
    const width = (realWidth(rootDistance(now)) * distance) / (now.distance * fit)
    if (Math.abs(1 - look.width / width) > 0.00001) {
      look.width = width
      onWidth(width)
    }
    const scale = REACH / distance
    for (const frame of frames) {
      frame.size = (scale * frame.rootScale) / now.frame.rootScale
      originIn(frame, now.frame, frame.at).sub(now.center).multiplyScalar(scale)
    }

    look.x += (input.yaw - look.x) * ease
    look.y += (input.pitch - look.y) * ease
    view.copy(now.facing)
    view.multiply(turn.setFromAxisAngle(Y, look.x + 0.028 * Math.sin(t * 0.09)))
    view.multiply(turn.setFromAxisAngle(X, look.y - 0.009 * Math.sin(t * 0.14)))
    const camera = state.camera
    camera.position.set(0, 0, REACH).applyQuaternion(view)
    camera.quaternion.copy(view)
    // Shift the lens rather than turning the camera. The shadow stays
    // circular even with the subject composed off-centre beside the title.
    camera.projectionMatrix.elements[8] = (portrait ? 0 : -0.415) * look.offset
    camera.projectionMatrix.elements[9] = (portrait ? -0.42 : -0.115) * look.offset
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
  }, -2)

  return null
}

/** Holds a frame's content in the scene, and hides it while it is too small or too large to matter. */
function Within({
  frame,
  from = 0,
  to = Infinity,
  children,
}: {
  frame: Frame
  from?: number
  to?: number
  children: ReactNode
}) {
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
export function Universe({ index, view, onWidth }: Props) {
  return (
    <>
      <Rig index={index} view={view} onWidth={onWidth} />
      <Starfield seed={27} radius={11} light={() => 0.22 + 0.78 * smoothstep(1, 3, Math.log10(GALAXY.size))} />
      <Within frame={UNIVERSE} to={2e4}>
        <Web />
      </Within>
      <Within frame={LOCAL} from={2e-3} to={2e6}>
        <Spiral
          frame={LOCAL}
          seed={5}
          stars={70_000}
          arms={2}
          pitch={16}
          size={0.046}
          position={NEIGHBOUR}
          rotation={[0.9, 0.3, -0.5]}
        />
      </Within>
      <Within frame={GALAXY} from={5e-5} to={1e5}>
        <Spiral frame={GALAXY} seed={9} stars={110_000} arms={2} pitch={13} />
      </Within>
      <Within frame={NEBULA} from={2e-3} to={200}>
        <Nebula />
      </Within>
      <Hole />
      <Within frame={HOLE} from={0.015} to={22}>
        <Horizon />
      </Within>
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
