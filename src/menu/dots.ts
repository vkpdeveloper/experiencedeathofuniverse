import { useFrame } from '@react-three/fiber'
import { AdditiveBlending, BufferAttribute, BufferGeometry, ShaderMaterial } from 'three'
import type { Frame } from './flight'

/**
 * Soft glowing dots (stars, gas, electrons) whose `size` is in their
 * frame's units, so they keep their true size at any zoom. On screen they
 * are never smaller than `minPixels` (they dim instead: `falloff` 2 keeps
 * their light exactly the same, less keeps far ones easier to see) and
 * never larger than `maxPixels`. With `vanish`, dots
 * that would be larger fade out instead, which is right for thin gas.
 * `fog` dims dots beyond the thing being looked at, which gives depth.
 */
export function createDotMaterial({ minPixels = 1.2, maxPixels = 4, sharp = 7, vanish = false, fog = 0, falloff = 2 } = {}) {
  return new ShaderMaterial({
    uniforms: {
      uScale: { value: 1 },
      uOpacity: { value: 1 },
      uMinPixels: { value: minPixels },
      uMaxPixels: { value: maxPixels },
      uVanish: { value: vanish ? 1 : 0 },
      uSharp: { value: sharp },
      uFog: { value: fog },
      uFalloff: { value: falloff },
      uViewportHeight: { value: 1000 },
      uPixelRatio: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute float size;
      attribute vec3 color;
      uniform float uScale;
      uniform float uOpacity;
      uniform float uMinPixels;
      uniform float uMaxPixels;
      uniform float uVanish;
      uniform float uFog;
      uniform float uFalloff;
      uniform float uViewportHeight;
      uniform float uPixelRatio;
      varying vec3 vColor;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float dist = max(-mv.z, 1e-4);
        float px = size * uScale * projectionMatrix[1][1] * uViewportHeight * 0.5 / dist;
        float minPx = uMinPixels * uPixelRatio;
        float maxPx = uMaxPixels * uPixelRatio;
        float dim = pow(clamp(px / minPx, 0.0, 1.0), uFalloff);
        // The camera is 10 from what it looks at: dots it brushes past fade.
        dim *= smoothstep(0.3, 2.5, dist);
        dim *= mix(1.0, 1.0 - smoothstep(maxPx * 0.5, maxPx, px), uVanish);
        // Fog: what lies beyond the thing being looked at sinks into the dark.
        dim *= exp(-max(dist - 8.0, 0.0) * uFog);
        gl_PointSize = clamp(px, minPx, maxPx);
        vColor = color * dim * uOpacity;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uSharp;
      varying vec3 vColor;
      void main() {
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0) discard;
        gl_FragColor = vec4(vColor * (exp(-r2 * uSharp) + 0.1 * exp(-r2 * 2.0)), 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: AdditiveBlending,
  })
}

export function dotGeometry(positions: Float32Array, colors: Float32Array, sizes: Float32Array) {
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(positions, 3))
  g.setAttribute('color', new BufferAttribute(colors, 3))
  g.setAttribute('size', new BufferAttribute(sizes, 1))
  return g
}

/** Keeps a dot material in step with the zoom and the screen. `scale` is the dots' own scale inside the frame. */
export function useDots(material: ShaderMaterial, frame: Frame, scale = 1) {
  useFrame((state) => {
    material.uniforms.uScale.value = frame.size * scale
    material.uniforms.uViewportHeight.value = state.size.height * state.viewport.dpr
    material.uniforms.uPixelRatio.value = state.viewport.dpr
  })
}
