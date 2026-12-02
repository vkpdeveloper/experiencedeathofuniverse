import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import type { Group } from 'three'
import { sessionSeed } from '../route'
import { makeCosmicWeb } from './cosmicWeb'
import { createDeepFieldMaterial, DeepField } from './DeepField'
import { createSkyStarsMaterial, SkyStars } from './SkyStars'

/**
 * Slowly turning deep space for the intro and menu. Space turns, not the
 * camera, so foreground content can sit at fixed positions in front of it.
 */
export function Backdrop() {
  const space = useRef<Group>(null)
  const galaxies = useMemo(() => makeCosmicWeb(sessionSeed), [])
  const deepField = useMemo(() => {
    const m = createDeepFieldMaterial(sessionSeed)
    m.uniforms.uSizeScale.value = 2.2
    return m
  }, [])
  const sky = useMemo(() => createSkyStarsMaterial(), [])

  useFrame((state) => {
    const t = state.clock.elapsedTime
    if (space.current) {
      space.current.rotation.set(Math.sin(t * 0.006) * 0.08, t * 0.008, 0)
    }
  })

  return (
    <group ref={space}>
      <SkyStars seed={sessionSeed} material={sky} />
      <DeepField galaxies={galaxies} material={deepField} />
    </group>
  )
}
