import { useEffect, useMemo } from 'react'
import { BufferAttribute, BufferGeometry, ShaderMaterial } from 'three'
import { cutUniforms, CUT_GLSL, EDGE_GLSL } from './cut'

// What lies beyond the cutoff: not dark space, just nothing. Drawn first, as a
// full-screen layer: every pixel whose line of sight crosses the edge shows
// the edge's flat colour; everything still in front of the edge draws over it.

export function Edge() {
  const { geometry, material } = useMemo(() => {
    const g = new BufferGeometry()
    // One triangle that covers the screen.
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
    const m = new ShaderMaterial({
      uniforms: { ...cutUniforms },
      vertexShader: /* glsl */ `
        varying vec3 vRay;
        void main() {
          vRay = vec3(position.x / projectionMatrix[0][0], position.y / projectionMatrix[1][1], -1.0);
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        ${CUT_GLSL}
        ${EDGE_GLSL}
        varying vec3 vRay;
        void main() {
          float s = cutSide(normalize(vRay) * 1e15);
          float w = fwidth(s) * 1.2;
          float line = 1.0 - smoothstep(0.0, w, abs(s));
          vec3 col = s > 0.0 ? EDGE_COLOR : vec3(0.0);
          gl_FragColor = vec4(col + vec3(0.09) * line, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
    })
    return { geometry: g, material: m }
  }, [])

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  return <mesh geometry={geometry} material={material} frustumCulled={false} renderOrder={-10000} />
}
