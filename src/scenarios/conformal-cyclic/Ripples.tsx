import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  DoubleSide,
  InstancedBufferAttribute,
  Matrix4,
  ShaderMaterial,
  SphereGeometry,
  type InstancedMesh,
} from 'three'
import { shells } from './catalog'
import { frame } from './director'

// Gravitational-wave shells from black-hole encounters in clusters, drawn as
// faint bubbles (gravitational waves are invisible; this shows where they are).
// In comoving space a shell grows at the speed of light until conformal time
// runs out, so it stops at the size the event horizon had when it set off.
// A circling pair sends most of its waves along its orbital axis and least
// around its equator, so no shell is an even circle.

function createMaterial() {
  return new ShaderMaterial({
    uniforms: { uOpacity: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute vec3 axis;
      varying float vRim;
      varying float vPower;
      void main() {
        vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vec3 n = normalize(mat3(modelMatrix * instanceMatrix) * normal);
        vec3 view = normalize(cameraPosition - world.xyz);
        vRim = 1.0 - abs(dot(n, view));
        // Gravitational-wave power from a circular pair: (1 + 6c^2 + c^4) / 8.
        float c = dot(n, axis);
        vPower = (1.0 + 6.0 * c * c + c * c * c * c) / 8.0;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying float vRim;
      varying float vPower;
      void main() {
        // A soft wavefront that thickens toward its edge and melts away right
        // at it, so each shell reads as a faint bubble and not a drawn circle.
        float x = clamp(vRim, 0.0, 1.0);
        float glow = pow(x, 4.0) * (1.0 - pow(x, 12.0)) * 0.9 + 0.03 * x * x;
        gl_FragColor = vec4(vec3(0.55, 0.7, 1.0) * glow * (0.12 + 1.5 * vPower) * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    side: DoubleSide,
    blending: AdditiveBlending,
  })
}

const matrix = new Matrix4()
const largest = Math.max(0, ...shells.map((s) => s.radius))

export function Ripples() {
  const geometry = useMemo(() => {
    const g = new SphereGeometry(1, 96, 64)
    g.setAttribute('axis', new InstancedBufferAttribute(new Float32Array(shells.flatMap((s) => s.axis)), 3))
    return g
  }, [])
  const material = useMemo(() => createMaterial(), [])
  const mesh = useRef<InstancedMesh>(null)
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
    material.uniforms.uOpacity.value = 0.4 * frame.reveal * frame.handover * frame.memory
    shells.forEach((s, i) => {
      // Radius = how far light has got since launch = horizon then - horizon now.
      const r = Math.max(1e-6, s.radius - frame.horizon)
      matrix.makeScale(r, r, r).setPosition(s.center[0], s.center[1], s.center[2])
      m.setMatrixAt(i, matrix)
    })
    m.instanceMatrix.needsUpdate = true
    m.visible = frame.horizon < largest && frame.reveal > 0 && frame.handover > 0 && frame.memory > 0
  })

  if (!shells.length) return null
  return <instancedMesh ref={mesh} args={[geometry, material, shells.length]} frustumCulled={false} />
}
