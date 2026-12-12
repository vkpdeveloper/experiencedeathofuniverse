import { useFrame, useLoader } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  TextureLoader,
  type Mesh,
  type Points,
} from 'three'
import { blackbodyRgb } from '../physics/blackbody'
import { createRng } from '../random'

// Draw the sky at far depth so opaque planets and moons occlude it.
// The light at infinity follows the same directions for direct and bent rays.
export const skyGLSL = /* glsl */ `
  uniform sampler2D skyMap;
  vec3 sky(vec3 d) {
    d.xy = mat2(0.81, -0.5864, 0.5864, 0.81) * d.xy;
    float lon = atan(d.x, -d.z);
    vec2 uv = vec2(fract(0.52 + lon / 6.283185), 0.5 + asin(clamp(d.y, -1., 1.)) / 3.14159);
    vec3 c = texture2D(skyMap, uv).rgb;
    return pow(c, vec3(2.65)) * vec3(0.19, 0.34, 0.67) + vec3(.001, .0018, .004);
  }
`

// Unlike the distant sky, nearby stars have positions in space. Passing
// through a group changes their separation and apparent magnitude.
function neighbourhood(seed: number) {
  const rng = createRng(seed)
  const count = 42000
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const flux = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const dir = rng.direction()
    const distance = 0.8 + 19 * rng.next() ** 1.4
    const rgb = blackbodyRgb(2800 + 14000 * rng.next() ** 1.6)
    for (let j = 0; j < 3; j++) {
      positions[3 * i + j] = dir[j] * distance
      colors[3 * i + j] = rgb[j]
    }
    flux[i] = (0.05 + 0.66 * rng.next() ** 4 + 3 * rng.next() ** 85) * distance
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(positions, 3))
  g.setAttribute('tint', new BufferAttribute(colors, 3))
  g.setAttribute('flux', new BufferAttribute(flux, 1))
  return g
}

export function Starfield({ light, radius, seed }: { light: () => number; radius: number; seed: number }) {
  const texture = useLoader(TextureLoader, '/milky-way.webp')
  const geometry = useMemo(() => neighbourhood(seed), [seed])
  const uniforms = useMemo(
    () => ({
      skyMap: { value: texture },
      intensity: { value: 1 },
      pixels: { value: 1 },
      radius: { value: radius },
    }),
    [texture, radius],
  )
  const dome = useRef<Mesh>(null)
  const stars = useRef<Points>(null)
  useFrame(({ viewport }) => {
    const strength = light()
    uniforms.intensity.value = strength
    uniforms.pixels.value = viewport.dpr
    if (dome.current && stars.current) dome.current.visible = stars.current.visible = strength > 0
  })
  return (
    <>
      <mesh ref={dome} frustumCulled={false} renderOrder={-980}>
        <sphereGeometry args={[1, 48, 32]} />
        <shaderMaterial
          transparent
          depthWrite={false}
          blending={AdditiveBlending}
          side={BackSide}
          uniforms={uniforms}
          vertexShader={`
          varying vec3 dir;
          void main(){
            dir = position;
            gl_Position = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.);
            gl_Position.z = gl_Position.w;
          }`}
          fragmentShader={`
          ${skyGLSL}
          varying vec3 dir;
          uniform float intensity;
          void main(){ gl_FragColor = vec4(sky(normalize(dir)) * intensity, 1.); }
        `}
        />
      </mesh>
      <points ref={stars} geometry={geometry} scale={radius} frustumCulled={false} renderOrder={-979}>
        <shaderMaterial
          transparent
          depthWrite={false}
          blending={AdditiveBlending}
          uniforms={uniforms}
          vertexShader={`
          attribute float flux;
          attribute vec3 tint;
          uniform float radius, pixels, intensity;
          varying vec3 colour;
          varying float glare;
          void main() {
            vec4 pos = modelViewMatrix * vec4(position, 1.);
            float r = length(pos.xyz) / radius;
            float m = min(8., flux / max(r, .01));
            glare = smoothstep(.8, 3., m);
            gl_PointSize = (1.65 + 2.9 * sqrt(m) + 15. * glare) * pixels;
            colour = tint * m * intensity * smoothstep(.01, .2, r);
            gl_Position = projectionMatrix * pos;
            gl_Position.z = gl_Position.w;
          }
        `}
          fragmentShader={`
          varying vec3 colour;
          varying float glare;
          void main() {
            vec2 p = gl_PointCoord * 2. - 1.;
            float r = length(p);
            float core = exp(-r*r*(6. + glare*99.));
            float spikes = .1 * exp(-min(abs(p.x),abs(p.y))*40. - 3.*r);
            gl_FragColor = vec4(colour * (core + glare * (spikes + .13*exp(-r*5.))), 1.);
          }
        `}
        />
      </points>
    </>
  )
}
