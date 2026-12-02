import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { CinematicEffects } from '../../engine/CinematicEffects'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import { useShots, type Shot } from '../../engine/useShots'
import { Atom } from './Atom'
import { Comets } from './Comets'
import { Earth } from './Earth'
import { END_CAMERA, OPENING_CAMERA, updateFrame } from './frame'
import { Galaxies } from './Galaxies'
import { Galaxy } from './Galaxy'
import { createRedshiftLut } from './glsl'
import { Horizon } from './Horizon'
import { progressOf, storyAt } from './physics'
import { SolarSystem } from './SolarSystem'
import { Stretch } from './Stretch'

// The camera always orbits the origin; frame.ts scales and shifts the world
// so whatever we are watching sits there. Shots only choose the angle, and
// are placed by story position.
const shot = (at: number, position: Shot['position'], minDistance: number, maxDistance: number): Shot => ({
  at: progressOf(at),
  target: [0, 0, 0],
  position,
  minDistance,
  maxDistance,
})
const SHOTS = [
  shot(0, [...OPENING_CAMERA], 4, 160),
  shot(0.2, [26, 12, 36], 2, 160),
  shot(0.356, [10, 21, 27], 2, 120),
  shot(0.5, [4, 19, 23], 2, 120),
  shot(0.606, [6, 4.5, 20], 1, 120),
  shot(0.66, [9, 3.5, 12], 5, 80),
  shot(0.772, [3, 4, 21], 2, 80),
  shot(0.945, [...END_CAMERA], 1, 60),
]

export function Scene() {
  const redshift = useMemo(() => createRedshiftLut(), [])
  useEffect(() => () => redshift.dispose(), [redshift])

  // Runs before every stage so they all read the same moment.
  useFrame((state) => {
    const { dpr } = state.viewport
    updateFrame(storyAt(getProgress()), state.size.width * dpr, state.size.height * dpr, dpr)
  }, -10)

  useShots(SHOTS)

  return (
    <>
      <Galaxies seed={sessionSeed} redshift={redshift} />
      <Galaxy seed={sessionSeed} redshift={redshift} />
      <Comets seed={sessionSeed} redshift={redshift} />
      <SolarSystem seed={sessionSeed} redshift={redshift} />
      <Earth seed={sessionSeed} redshift={redshift} />
      <Atom seed={sessionSeed} redshift={redshift} />
      <Horizon />
      <CinematicEffects bloom={1.15} bloomThreshold={0.14}>
        <Stretch />
      </CinematicEffects>
    </>
  )
}
