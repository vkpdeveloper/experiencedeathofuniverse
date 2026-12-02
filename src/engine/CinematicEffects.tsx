import { Bloom, EffectComposer, ToneMapping, Vignette } from '@react-three/postprocessing'
import { ToneMappingMode } from 'postprocessing'
import type { ReactElement } from 'react'

type Props = {
  bloom?: number
  bloomThreshold?: number
  vignette?: number
  /** Extra postprocessing effects, applied before tone mapping. */
  children?: ReactElement | ReactElement[]
}

/** Shared look: soft HDR bloom on stars, gentle vignette, ACES tone mapping. */
export function CinematicEffects({ bloom = 1.1, bloomThreshold = 0.12, vignette = 0.55, children }: Props) {
  return (
    <EffectComposer multisampling={0}>
      <Bloom mipmapBlur intensity={bloom} luminanceThreshold={bloomThreshold} luminanceSmoothing={0.3} radius={0.75} />
      <>{children}</>
      <Vignette eskil={false} offset={0.25} darkness={vignette} />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
    </EffectComposer>
  )
}
