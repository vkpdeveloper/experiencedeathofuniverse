import { useFrame } from '@react-three/fiber'
import { useMemo } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, Vector3 } from 'three'
import { createRng } from '../../engine/random'

// Each active region has a bundle of magnetic loops anchored below the
// photosphere. Tilt, expansion and a travelling pulse separate the strands.
function makeLoops() {
  const rng = createRng(828)
  const points: number[] = []
  const params: number[] = []
  for (let i = 0; i < 58; i++) {
    const n = new Vector3(...rng.direction())
    const t = new Vector3(...rng.direction()).cross(n).normalize()
    const b = new Vector3().crossVectors(n, t)
    const span = 0.024 + 0.135 * rng.next() ** 3
    const lean = rng.range(-0.7, 0.7)
    const seed = rng.next() * 10
    for (let j = 0; j < 24; j++) {
      const height = span * rng.range(0.5, 1.25)
      const offset = span * rng.normal() * 0.09
      const twist = rng.range(-0.45, 0.45)
      for (let k = 0; k < 36; k++) {
        for (const f of [k / 36, (k + 1) / 36]) {
          const phase = f * Math.PI
          const y = Math.sin(phase) * height
          const x = Math.cos(phase) * (span * 0.6 + 0.2 * y)
          const z = offset + y * (lean + twist * Math.cos(phase))
          const p = n
            .clone()
            .multiplyScalar(0.974 + y)
            .addScaledVector(t, x)
            .addScaledVector(b, z)
          points.push(p.x, p.y, p.z)
          params.push(f, seed, height)
        }
      }
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(points), 3))
  geometry.setAttribute('loopData', new BufferAttribute(new Float32Array(params), 3))
  return geometry
}

export function Prominences() {
  const geometry = useMemo(() => makeLoops(), [])
  const uniforms = useMemo(() => ({ time: { value: 0 } }), [])
  useFrame(({ clock }) => {
    uniforms.time.value = clock.elapsedTime
  })
  return (
    <lineSegments geometry={geometry} renderOrder={2}>
      <shaderMaterial
        transparent
        depthWrite={false}
        blending={AdditiveBlending}
        uniforms={uniforms}
        vertexShader={`
        #include <common>
        #include <logdepthbuf_pars_vertex>
        attribute vec3 loopData;
        varying float brightness;
        uniform float time;
        void main() {
          float phase = time * .37 + loopData.y;
          vec3 p = position;
          p *= 1. + (length(p) - .98) * .19 * sin(phase + loopData.z * 5.);
          float wave = .5 + .5 * sin(loopData.x * 6.28 - time + loopData.z * 20.);
          brightness = (.12 + .65 * wave * wave) * (.55 + .45 * sin(phase));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.);
          #include <logdepthbuf_vertex>
        }
      `}
        fragmentShader={`
        #include <logdepthbuf_pars_fragment>
        varying float brightness;
        void main() {
          #include <logdepthbuf_fragment>
          gl_FragColor = vec4(vec3(1.,.18,.016) * brightness,1.);
        }
      `}
      />
    </lineSegments>
  )
}
