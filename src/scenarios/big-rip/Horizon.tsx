import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, DoubleSide, ShaderMaterial, SphereGeometry, type Mesh } from 'three'
import { smoothstep } from '../../engine/mapping'
import { frame } from './frame'
import { S_SILENCE } from './moments'

// The event horizon around the thing we are watching: the farthest a signal
// sent now could ever reach before the rip, d = 3/7 c × (time left) for
// w = -1.5. It is not a surface you could see. It is drawn as the last light
// of everything that has crossed it: redshifted without limit, so a deep red
// that thickens toward the edge and then gives way to black, where nothing
// can be seen at all. Inside it space is faintly stained red; outside is
// nothing. It streams and seethes so it never reads as a drawn ring.

const vertexShader = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec3 vNormal;
  varying vec3 vViewNormal;
  varying vec3 vView;
  varying vec3 vObject;
  void main() {
    vObject = position;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vNormal = normalize(mat3(modelMatrix) * normal);
    vViewNormal = normalMatrix * normal;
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
  varying vec3 vViewNormal;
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
    // facing can round past 1, and sqrt or pow of a negative is NaN (it would black out the bloom).
    float facing = clamp(abs(dot(normalize(vNormal), normalize(vView))), 0.0, 1.0);
    // Distance in from the edge, as a fraction of the radius on screen.
    float e = 1.0 - sqrt(max(1.0 - facing * facing, 0.0));

    // Streamers: light smeared along the direction things left in. They run
    // in from the edge, each its own length, drifting and flickering.
    vec2 around = normalize(vViewNormal.xy + 1e-5);
    float coarse = noise3(vec3(around * 5.0, uTime * 0.11 + 7.0));
    float fine = noise3(vec3(around * 23.0, uTime * 0.23 - e * 6.0));
    float hair = noise3(vec3(around * 71.0, uTime * 0.4 + e * 14.0));
    float depth = 0.01 + 0.1 * coarse * coarse * (0.4 + fine);
    float streamers = exp(-e / depth) * (0.3 + 0.8 * fine + 0.8 * hair * hair);

    // A slow seethe over the whole surface, and a thin burning line where the
    // last light piles up, dissolving into black right at the edge.
    float seethe = noise3(vObject * 3.5 + vec3(0.0, uTime * 0.25, 0.0)) * 0.6 + noise3(vObject * 9.0 - vec3(uTime * 0.4, 0.0, 0.0)) * 0.4;
    float line = exp(-e / 0.01) * smoothstep(0.0, 0.005, e);
    float stain = 0.012 + 0.04 * exp(-e / 0.3);

    float glow = streamers * (0.3 + 0.9 * seethe) + line * (0.5 + 1.2 * seethe) + stain * (0.6 + 0.8 * seethe);
    // Deepest red at the very edge, where the redshift runs away.
    vec3 red = mix(vec3(0.5, 0.012, 0.0), vec3(1.0, 0.2, 0.045), smoothstep(0.0, 0.25, e) * (0.4 + 0.6 * fine));
    vec3 col = mix(red, vec3(1.0, 0.62, 0.42), uHeat) * glow;
    gl_FragColor = vec4(col * 0.5 * uOpacity, 1.0);
  }
`

export function Horizon() {
  const mesh = useRef<Mesh>(null)
  const geometry = useMemo(() => new SphereGeometry(1, 128, 96), [])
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
    // Visible while it is about the size of the view. At the end the view
    // follows it (frame.ts), and it burns hotter as it shuts on the last
    // quark; the instant it shuts, it is gone.
    const closing = smoothstep(0.972, S_SILENCE, frame.p)
    const band = Math.max(smoothstep(-1.6, -0.6, lr), closing > 0 ? 1 : 0) * (1 - smoothstep(1.7, 2.4, lr))
    const opacity = frame.p < S_SILENCE ? band * (1 + 2.5 * closing ** 2 + 10 * closing ** 12) : 0
    m.visible = opacity > 0.001
    m.scale.setScalar(Math.max(radius, 0.02))
    material.uniforms.uTime.value = state.clock.elapsedTime
    material.uniforms.uHeat.value = 0.25 * closing ** 2 + 0.75 * closing ** 12
    material.uniforms.uOpacity.value = opacity
  })

  return <mesh ref={mesh} geometry={geometry} material={material} frustumCulled={false} renderOrder={10} />
}
