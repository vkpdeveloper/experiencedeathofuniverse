import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, ShaderMaterial } from 'three'
import { createRng } from '../../engine/random'
import { UNIVERSE } from '../cosmos'

/** Each mote lives from 0.25 to 100 scene units from what the camera looks at, then starts over. */
const NEAR = 0.25
const SPAN = Math.log(100 / NEAR)

function makeMotes(count: number) {
  const rng = createRng(51)
  // Two ends per mote, so it can stretch into a streak.
  const positions = new Float32Array(count * 6)
  const phases = new Float32Array(count * 2)
  const ends = new Float32Array(count * 2)
  for (let i = 0; i < count; i++) {
    const dir = rng.direction()
    positions.set([...dir, ...dir], i * 6)
    phases[i * 2] = phases[i * 2 + 1] = rng.next()
    ends[i * 2 + 1] = 1
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(positions, 3))
  g.setAttribute('phase', new BufferAttribute(phases, 1))
  g.setAttribute('end', new BufferAttribute(ends, 1))
  return g
}

function createMoteMaterial() {
  return new ShaderMaterial({
    uniforms: { uZoom: { value: 0 }, uStretch: { value: 0 }, uOpacity: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute float phase;
      attribute float end;
      uniform float uZoom;
      uniform float uStretch;
      uniform float uOpacity;
      varying float vLight;
      void main() {
        float span = ${SPAN.toFixed(4)};
        float l = mod(phase * span + uZoom, span);
        vec4 mv = modelViewMatrix * vec4(position * ${NEAR} * exp(l - end * uStretch), 1.0);
        gl_Position = projectionMatrix * mv;
        // Fade at both ends of a mote's life, and where it brushes past the camera.
        vLight = uOpacity * smoothstep(0.0, 1.0, l) * (1.0 - smoothstep(span - 1.0, span, l)) * smoothstep(0.5, 3.0, -mv.z);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vLight;
      void main() {
        gl_FragColor = vec4(vec3(0.6, 0.72, 1.0) * vLight, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: AdditiveBlending,
  })
}

/**
 * Dust that streams past while the view zooms, so crossing the long empty
 * stretches between places still feels like moving. It is the same at
 * every scale and fades away when the view comes to rest.
 */
export function Motes() {
  const geometry = useMemo(() => makeMotes(400), [])
  const material = useMemo(() => createMoteMaterial(), [])
  const last = useRef({ zoom: null as number | null, speed: 0 }).current
  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )
  useFrame((_, delta) => {
    const dt = Math.max(Math.min(delta, 0.1), 1e-3)
    const zoom = Math.log(UNIVERSE.size)
    last.speed += ((zoom - (last.zoom ?? zoom)) / dt - last.speed) * (1 - Math.exp(-dt * 6))
    last.zoom = zoom
    material.uniforms.uZoom.value = ((zoom % SPAN) + SPAN) % SPAN
    material.uniforms.uStretch.value = Math.max(-0.14, Math.min(0.14, last.speed * 0.02))
    material.uniforms.uOpacity.value = 0.13 * Math.min(1, Math.abs(last.speed) * 0.4)
    material.visible = material.uniforms.uOpacity.value > 0.003
  })
  return <lineSegments geometry={geometry} material={material} frustumCulled={false} />
}
