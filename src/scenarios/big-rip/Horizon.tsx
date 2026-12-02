import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, DoubleSide, ShaderMaterial, SphereGeometry, type Mesh } from 'three'
import { smoothstep } from '../../engine/mapping'
import { frame } from './frame'

// The event horizon around the thing we are watching: the farthest a signal
// sent now could ever reach before the rip, d = 3/7 c × (time left) for
// w = -1.5. It is not a surface you could see; it is drawn as a faint red rim
// (light from near it is redshifted without limit) so you can watch it close in.

const vertexShader = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vNormal = normalize(mat3(modelMatrix) * normal);
    vView = normalize(cameraPosition - world.xyz);
    gl_Position = projectionMatrix * viewMatrix * world;
    #include <logdepthbuf_vertex>
  }
`

const fragmentShader = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  uniform float uOpacity;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    #include <logdepthbuf_fragment>
    float facing = abs(dot(normalize(vNormal), normalize(vView)));
    // facing can round past 1, and pow of a negative is NaN (it would black out the bloom).
    float rim = pow(max(1.0 - facing, 0.0), 4.0);
    gl_FragColor = vec4(vec3(1.0, 0.2, 0.05) * rim * 0.22 * uOpacity, 1.0);
  }
`

export function Horizon() {
  const mesh = useRef<Mesh>(null)
  const geometry = useMemo(() => new SphereGeometry(1, 96, 64), [])
  const material = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: { uOpacity: { value: 0 } },
        vertexShader,
        fragmentShader,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        blending: AdditiveBlending,
      }),
    [],
  )
  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useFrame(() => {
    const m = mesh.current
    if (!m) return
    const radius = frame.cosmos.horizon / frame.view
    const lr = Math.log10(Math.max(radius, 1e-30))
    // Visible while it is about the size of the view; it shrinks to a point.
    // In the last instants it burns brighter as it closes on the last quark.
    const end = smoothstep(0.98, 0.997, frame.p)
    const opacity = Math.max(smoothstep(-1.6, -0.6, lr), end) * (1 - smoothstep(1.7, 2.4, lr)) * (1 + 2.5 * end)
    m.visible = opacity > 0.001
    m.scale.setScalar(Math.max(radius, 0.05))
    material.uniforms.uOpacity.value = opacity * (1 - smoothstep(0.998, 1, frame.p))
  })

  return <mesh ref={mesh} geometry={geometry} material={material} frustumCulled={false} renderOrder={10} />
}
