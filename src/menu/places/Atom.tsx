import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, ShaderMaterial } from 'three'
import { smoothstep } from '../../engine/mapping'
import { createRng } from '../../engine/random'
import { ATOM } from '../cosmos'

/** The Bohr radius, in the frame's units. */
const BOHR = 0.3

/**
 * A hydrogen atom in its ground state. The electron has no path: each dot
 * is a place it might be found, most often near one Bohr radius from the
 * proton, and the dots flicker because it is only ever found in one.
 */
function makeCloud(count: number) {
  const rng = createRng(41)
  const positions = new Float32Array((count + 1) * 3)
  const phases = new Float32Array(count + 1)
  // The proton, marked by a phase no electron dot has.
  phases[0] = 2
  for (let i = 1; i <= count; i++) {
    // Distance from the proton follows r² e^(-2r/a).
    const r = -0.5 * BOHR * Math.log(rng.next() * rng.next() * rng.next() + 1e-12)
    const [x, y, z] = rng.direction()
    positions.set([x * r, y * r, z * r], i * 3)
    phases[i] = rng.next()
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(positions, 3))
  g.setAttribute('phase', new BufferAttribute(phases, 1))
  return g
}

function createCloudMaterial() {
  return new ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 0 }, uPixelRatio: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute float phase;
      uniform float uTime;
      uniform float uOpacity;
      uniform float uPixelRatio;
      varying vec3 vColor;
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        float proton = step(1.5, phase);
        float flash = pow(0.5 + 0.5 * sin(phase * 6.2832 + uTime * (1.2 + 3.5 * fract(phase * 7.0))), 6.0);
        gl_PointSize = uPixelRatio * mix(1.3 + 2.4 * flash, 15.0, proton);
        vColor = mix(vec3(0.3, 0.62, 1.0) * (0.1 + 0.9 * flash), vec3(1.0, 0.75, 0.6) * 3.0, proton) * uOpacity;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0) discard;
        gl_FragColor = vec4(vColor * exp(-r2 * 5.0), 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: AdditiveBlending,
  })
}

export function Atom() {
  const geometry = useMemo(() => makeCloud(45_000), [])
  const material = useMemo(() => createCloudMaterial(), [])
  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )
  useFrame(({ clock, viewport }) => {
    material.uniforms.uTime.value = clock.elapsedTime
    material.uniforms.uPixelRatio.value = viewport.dpr
    // From far off the whole cloud is one pixel: fade it in as it opens up.
    material.uniforms.uOpacity.value = smoothstep(0.05, 1, ATOM.size)
  })
  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={3} />
}
