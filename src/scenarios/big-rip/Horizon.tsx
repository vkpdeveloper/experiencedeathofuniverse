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
  varying vec3 vObject;
  void main() {
    vObject = position;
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
  uniform float uTime;
  uniform float uHeat;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vObject;
  float hash3(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }
  void main() {
    #include <logdepthbuf_fragment>
    float facing = abs(dot(normalize(vNormal), normalize(vView)));
    // facing can round past 1, and pow of a negative is NaN (it would black out the bloom).
    float x = max(1.0 - facing, 0.0);
    // A soft veil that deepens toward the limb and then dissolves into black
    // right at it: light from nearer the horizon is redshifted further, and at
    // the horizon itself none arrives. It seethes, so it never reads as a ring.
    float veil = pow(x, 4.5) * (1.0 - pow(x, 10.0)) + uHeat * 0.6 * facing * facing;
    float n = noise3(vObject * 3.5 + vec3(0.0, uTime * 0.25, 0.0)) * 0.6 + noise3(vObject * 9.0 - vec3(uTime * 0.4, 0.0, 0.0)) * 0.4;
    vec3 red = mix(vec3(1.0, 0.24, 0.06), vec3(0.55, 0.02, 0.0), x);
    vec3 col = mix(red, vec3(1.0, 0.9, 0.85), uHeat) * veil * (0.5 + 1.1 * n);
    gl_FragColor = vec4(col * 0.42 * uOpacity, 1.0);
  }
`

export function Horizon() {
  const mesh = useRef<Mesh>(null)
  const geometry = useMemo(() => new SphereGeometry(1, 96, 64), [])
  const material = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: { uOpacity: { value: 0 }, uTime: { value: 0 }, uHeat: { value: 0 } },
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

  useFrame((state) => {
    const m = mesh.current
    if (!m) return
    const radius = frame.cosmos.horizon / frame.view
    const lr = Math.log10(Math.max(radius, 1e-30))
    // Visible while it is about the size of the view; it shrinks to a point.
    // In the last instants it burns brighter as it closes on the last quark.
    const end = smoothstep(0.98, 0.997, frame.p)
    // Then, at the very last, it flares white as it shuts: the tear.
    const tear = smoothstep(0.9955, 0.9985, frame.p) ** 3
    const opacity = Math.max(smoothstep(-1.6, -0.6, lr), end) * (1 - smoothstep(1.7, 2.4, lr)) * (1 + 2.5 * end + 14 * tear)
    m.visible = opacity > 0.001
    m.scale.setScalar(Math.max(radius, 0.05 + 0.45 * tear))
    material.uniforms.uTime.value = state.clock.elapsedTime
    material.uniforms.uHeat.value = tear
    material.uniforms.uOpacity.value = opacity * (1 - smoothstep(0.9985, 0.9996, frame.p))
  })

  return <mesh ref={mesh} geometry={geometry} material={material} frustumCulled={false} renderOrder={10} />
}
