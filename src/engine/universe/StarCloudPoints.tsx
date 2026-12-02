import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, type ComponentProps } from 'react'
import { BufferAttribute, BufferGeometry, type ShaderMaterial } from 'three'
import type { StarCloud } from './makeGalaxy'
import { createStarMaterial } from './starMaterial'

type Props = Omit<ComponentProps<'points'>, 'geometry' | 'material'> & {
  cloud: StarCloud
  opacity?: number
  sizeScale?: number
  /** Supply your own material (e.g. an extended star shader) instead of the default. */
  material?: ShaderMaterial
}

/** Renders a StarCloud (e.g. from makeSpiralGalaxy) with the shared star shader. */
export function StarCloudPoints({ cloud, opacity = 1, sizeScale = 1, material, ...props }: Props) {
  const geometry = useMemo(() => {
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(cloud.positions, 3))
    g.setAttribute('color', new BufferAttribute(cloud.colors, 3))
    g.setAttribute('size', new BufferAttribute(cloud.sizes, 1))
    return g
  }, [cloud])
  const mat = useMemo(() => material ?? createStarMaterial({ opacity, sizeScale }), [material, opacity, sizeScale])

  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => () => mat.dispose(), [mat])

  useFrame((state) => {
    if (mat.uniforms.uViewportHeight) {
      mat.uniforms.uViewportHeight.value = state.size.height * state.viewport.dpr
    }
    if (mat.uniforms.uPixelRatio) mat.uniforms.uPixelRatio.value = state.viewport.dpr
  })

  return <points geometry={geometry} material={mat} frustumCulled={false} {...props} />
}
