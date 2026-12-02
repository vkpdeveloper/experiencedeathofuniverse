import { useFrame } from '@react-three/fiber'
import { useMemo } from 'react'
import { CinematicEffects } from '../engine/CinematicEffects'
import { keyframes } from '../engine/mapping'
import { cmbTemperature, integrateExpansion, lambdaCdm } from '../engine/physics/cosmology'
import { formatTemperature, formatYears } from '../engine/physics/format'
import { sessionSeed } from '../engine/route'
import { getProgress } from '../engine/timeline'
import type { Scenario } from '../engine/types'
import { makeCosmicWeb } from '../engine/universe/cosmicWeb'
import { createDeepFieldMaterial, DeepField } from '../engine/universe/DeepField'
import { makeSpiralGalaxy } from '../engine/universe/makeGalaxy'
import { StarCloudPoints } from '../engine/universe/StarCloudPoints'
import { useShots } from '../engine/useShots'

// Stand-in used until an ending ships its own module. It is also a small
// working example of the engine: real LambdaCDM expansion driving the deep field.

const history = integrateExpansion(lambdaCdm(), { untilGyr: 100, steps: 2000 })
const gyrAt = keyframes([[0, 0], [1, 100]])

function Scene() {
  const galaxies = useMemo(() => makeCosmicWeb(sessionSeed), [])
  const material = useMemo(() => createDeepFieldMaterial(sessionSeed), [])
  const home = useMemo(() => makeSpiralGalaxy({ seed: sessionSeed, stars: 60_000, scaleLength: 0.004 }), [])

  useShots([
    { at: 0, target: [0, 0, 0], position: [0.03, 0.02, 0.05], minDistance: 0.005, maxDistance: 400 },
    { at: 0.3, target: [0, 0, 0], position: [12, 6, 18], minDistance: 0.005, maxDistance: 400 },
  ])

  useFrame(() => {
    material.uniforms.uExpansion.value = history.aAt(gyrAt(getProgress()))
  })

  return (
    <>
      <StarCloudPoints cloud={home} />
      <DeepField galaxies={galaxies} material={material} />
      <CinematicEffects />
    </>
  )
}

export function placeholder(): Scenario {
  return {
    durationSeconds: 60,
    chapters: [
      { at: 0, title: 'Today', caption: 'This ending is still being built. Meanwhile, here is our expanding universe.' },
      { at: 0.3, title: 'Drifting apart', caption: 'Dark energy pushes galaxy groups away from each other.' },
    ],
    readouts: (p) => {
      const t = gyrAt(p)
      const a = history.aAt(t)
      return [
        { label: 'Time from now', value: formatYears(t * 1e9) },
        { label: 'Universe size', value: `${a.toFixed(2)}× today` },
        { label: 'Background glow', value: formatTemperature(cmbTemperature(a)) },
      ]
    },
    Scene,
  }
}
