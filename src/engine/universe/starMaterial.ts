import { AdditiveBlending, ShaderMaterial } from 'three'

/**
 * Soft, physically-coloured star points. Attributes: `position`, `color`
 * (linear RGB, may exceed 1 for bloom) and `size` (world-space diameter).
 * Uniforms are plain numbers so scenes can animate them in useFrame.
 * Copy and extend this shader when a scene needs per-star motion.
 */
export function createStarMaterial({ opacity = 1, sizeScale = 1, minPixels = 1.2 } = {}) {
  return new ShaderMaterial({
    uniforms: {
      uOpacity: { value: opacity },
      uSizeScale: { value: sizeScale },
      uMinPixels: { value: minPixels },
      uViewportHeight: { value: 1000 },
    },
    vertexShader: /* glsl */ `
      attribute float size;
      attribute vec3 color;
      uniform float uSizeScale;
      uniform float uMinPixels;
      uniform float uViewportHeight;
      varying vec3 vColor;
      varying float vDim;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float px = size * uSizeScale * projectionMatrix[1][1] * uViewportHeight * 0.5 / -mv.z;
        // Stars smaller than a pixel keep a minimum size but lose brightness,
        // which conserves flux instead of making distant stars look bigger.
        vDim = clamp(px / uMinPixels, 0.0, 1.0);
        vDim *= vDim;
        gl_PointSize = max(px, uMinPixels);
        vColor = color;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying vec3 vColor;
      varying float vDim;
      void main() {
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0) discard;
        float core = exp(-r2 * 7.0);
        float halo = 0.12 * exp(-r2 * 2.0);
        gl_FragColor = vec4(vColor * (core + halo) * vDim * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}
