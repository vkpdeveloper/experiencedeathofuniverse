import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, type Mesh, PlaneGeometry, ShaderMaterial } from 'three'
import { noiseTexture } from '../../engine/universe/noise'

/**
 * A planetary nebula: the outer layers of a dying star, thrown off as a
 * hollow shell and lit by the white dwarf left at the centre. A hollow
 * shell looks like a ring because the line of sight is longest at its edge.
 */
function createNebulaMaterial() {
  return new ShaderMaterial({
    uniforms: { uNoise: { value: noiseTexture() } },
    vertexShader: /* glsl */ `
      varying vec2 vP;
      void main() {
        vP = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uNoise;
      varying vec2 vP;
      // How much of a shell between two radii a line of sight passes through.
      float shell(float b, float inner, float outer) {
        return sqrt(max(outer * outer - b * b, 0.0)) - sqrt(max(inner * inner - b * b, 0.0));
      }
      void main() {
        vec2 p = vP * vec2(1.08, 1.0);
        float r = length(p);
        float turn = atan(p.y, p.x) / 6.2832;
        float blotches = texture2D(uNoise, p * 0.4 + 0.3).g;
        float warp = texture2D(uNoise, p * 0.9 + 0.7).r;
        // The shell is lumpy, not a perfect ball.
        float b = r / (1.0 + 0.24 * (blotches - 0.5) + 0.1 * (warp - 0.5));
        // Gas streams outward in threads, which wander as they go.
        float threads = texture2D(uNoise, vec2(turn * 5.0 + (warp - 0.5) * 0.3, b * 0.3)).b;
        float strands = texture2D(uNoise, vec2(turn * 16.0 + (blotches - 0.5) * 0.4, b * 0.45 + 0.2)).a;
        float knots = texture2D(uNoise, p * 2.6).a;

        // Seen through its face the shell is mottled; at its edge the threads show.
        float weave = mix(blotches * 0.7 + knots * 0.3, threads, smoothstep(0.35, 0.7, b));

        // Oxygen glows teal in the thin hot gas inside; hydrogen and
        // nitrogen glow orange and red in the cooler shell around it.
        vec3 col = vec3(0.04, 0.5, 0.62) * shell(b, 0.0, 0.64) * 0.26 * (0.3 + 1.4 * blotches);
        col += vec3(0.4, 0.9, 0.8) * pow(knots, 4.0) * 0.7 * smoothstep(0.3, 0.6, b) * (1.0 - smoothstep(0.6, 0.72, b));
        vec3 rim = mix(vec3(1.0, 0.62, 0.2), vec3(0.95, 0.16, 0.12), smoothstep(0.62, 0.86, b));
        col += rim * shell(b, 0.62, 0.86) * 0.55 * (0.3 + 0.9 * weave + 0.9 * strands * knots);
        // A faint older halo, thrown off earlier, fades away outside.
        col += vec3(0.5, 0.05, 0.14) * exp(-max(b - 0.84, 0.0) / 0.14) * smoothstep(0.78, 0.9, b) * threads * (0.3 + 1.1 * strands);
        // The white dwarf.
        col += vec3(0.75, 0.88, 1.0) * (3.0 * exp(-r * r * 1400.0) + 0.12 * exp(-r * 30.0));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: AdditiveBlending,
  })
}

const QUAD = new PlaneGeometry(3, 3)

export function Nebula() {
  const quad = useRef<Mesh>(null)
  const material = useMemo(() => createNebulaMaterial(), [])
  useEffect(() => () => material.dispose(), [material])
  // A shell looks the same from every side, so it can simply face the camera.
  useFrame(({ camera }) => quad.current?.quaternion.copy(camera.quaternion))
  return <mesh ref={quad} geometry={QUAD} material={material} />
}
