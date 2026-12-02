import { useFrame } from '@react-three/fiber'
import { Bloom, EffectComposer, ToneMapping, Vignette } from '@react-three/postprocessing'
import { type BloomEffect, ToneMappingMode } from 'postprocessing'
import { useRef } from 'react'
import { lerp } from '../../engine/mapping'

/**
 * The shared cinematic look (engine/CinematicEffects: bloom, vignette, ACES),
 * with bloom that can change over the film. Against black space, bloom makes
 * stars glow; once the whole sky is on fire it would wash everything out, so
 * it tightens to only the hottest filaments. `glow` (0..1) picks the mix.
 */
export function Effects({ glow }: { glow: () => number }) {
  const bloom = useRef<BloomEffect>(null)
  useFrame(() => {
    const b = bloom.current
    if (!b) return
    const k = glow()
    b.intensity = lerp(1.1, 0.55, k)
    b.luminanceMaterial.threshold = lerp(0.12, 0.42, k)
  })
  return (
    <EffectComposer multisampling={0}>
      <Bloom ref={bloom} mipmapBlur intensity={1.1} luminanceThreshold={0.12} luminanceSmoothing={0.3} radius={0.75} />
      <Vignette eskil={false} offset={0.25} darkness={0.55} />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
    </EffectComposer>
  )
}
