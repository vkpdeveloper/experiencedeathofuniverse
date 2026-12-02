import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { CinematicEffects } from '../../engine/CinematicEffects'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import { useShots, type Shot } from '../../engine/useShots'
import { Atom } from './Atom'
import { Comets } from './Comets'
import { Earth } from './Earth'
import { OPENING_CAMERA, updateFrame } from './frame'
import { Galaxies } from './Galaxies'
import { Galaxy } from './Galaxy'
import { createRedshiftLut } from './glsl'
import { Horizon } from './Horizon'
import { SolarSystem } from './SolarSystem'

// The camera always orbits the origin; frame.ts scales and shifts the world
// so whatever we are watching sits there. Shots only choose the angle.
const SHOTS: Shot[] = [
  { at: 0, target: [0, 0, 0], position: [...OPENING_CAMERA], minDistance: 4, maxDistance: 160 },
  { at: 0.2, target: [0, 0, 0], position: [26, 12, 36], minDistance: 2, maxDistance: 160 },
  { at: 0.356, target: [0, 0, 0], position: [10, 21, 27], minDistance: 2, maxDistance: 120 },
  { at: 0.5, target: [0, 0, 0], position: [4, 19, 23], minDistance: 2, maxDistance: 120 },
  { at: 0.606, target: [0, 0, 0], position: [6, 4.5, 20], minDistance: 1, maxDistance: 120 },
  { at: 0.66, target: [0, 0, 0], position: [9, 3.5, 12], minDistance: 5, maxDistance: 80 },
  { at: 0.772, target: [0, 0, 0], position: [3, 4, 21], minDistance: 2, maxDistance: 80 },
  { at: 0.945, target: [0, 0, 0], position: [5, 3, 13], minDistance: 1, maxDistance: 60 },
]

export function Scene() {
  const redshift = useMemo(() => createRedshiftLut(), [])
  useEffect(() => () => redshift.dispose(), [redshift])

  // Runs before every stage so they all read the same moment.
  useFrame((state) => {
    const { dpr } = state.viewport
    updateFrame(getProgress(), state.size.width * dpr, state.size.height * dpr, dpr)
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
      <CinematicEffects bloom={1.15} bloomThreshold={0.14} />
    </>
  )
}
