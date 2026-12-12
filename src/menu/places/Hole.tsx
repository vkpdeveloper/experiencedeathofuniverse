import { useFrame, useLoader } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  CustomBlending,
  type Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  ShaderMaterial,
  TextureLoader,
  Vector3,
} from 'three'
import { fragment, vertex } from './lensing'
import { noiseTexture } from '../../engine/universe/noise'
import { HOLE } from '../cosmos'

const QUAD = new PlaneGeometry(1, 1)
/** The hole's shadow is this many Schwarzschild radii across (half of it). */
const SHADOW = Math.sqrt(27) / 2

export function Hole() {
  const texture = useLoader(TextureLoader, '/milky-way.webp')
  const quad = useRef<Mesh>(null)
  const material = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: {
          uHole: { value: HOLE.at },
          uRs: { value: 1 },
          uN: { value: new Vector3(-0.28, 1, 0.044).normalize() },
          uT: { value: new Vector3(1, 0.28, 0).normalize() },
          uTime: { value: 0 },
          uGain: { value: 1.1 },
          skyMap: { value: texture },
          uNoise: { value: noiseTexture() },
        },
        vertexShader: vertex,
        fragmentShader: fragment,
        transparent: true,
        depthWrite: false,
        blending: CustomBlending,
        blendSrc: OneFactor,
        blendDst: OneMinusSrcAlphaFactor,
      }),
    [texture],
  )
  useEffect(() => () => material.dispose(), [material])

  useFrame((state) => {
    const q = quad.current
    if (!q) return
    // Every pixel of the hole is a traced light ray: draw it only while it can be seen.
    q.visible = HOLE.size > 2e-3 && HOLE.size < 40
    if (!q.visible) return
    const rs = HOLE.size / SHADOW
    material.uniforms.uRs.value = rs
    material.uniforms.uTime.value = state.clock.elapsedTime
    q.position.copy(state.camera.position).sub(HOLE.at).setLength(HOLE.size).add(HOLE.at)
    q.lookAt(state.camera.position)
    q.scale.setScalar(rs * 56)
  })

  return <mesh ref={quad} geometry={QUAD} material={material} renderOrder={-1} frustumCulled={false} />
}
