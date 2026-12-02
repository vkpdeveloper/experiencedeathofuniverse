import { CustomBlending, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, type Texture } from 'three'

/**
 * A small glass world showing one ending, drawn on a camera-facing quad.
 * The picture bulges like a ball, darkens at the limb and has a thin
 * glowing rim. Output is premultiplied so the glow outside the disc adds
 * light without hiding what is behind it.
 */
export function createOrbMaterial(map: Texture) {
  return new ShaderMaterial({
    uniforms: {
      uMap: { value: map },
      uFocus: { value: 0 },
      // three leaves sRGB video frames encoded, so the shader decodes them.
      uVideo: { value: 0 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      uniform sampler2D uMap;
      uniform float uFocus;
      uniform float uVideo;
      varying vec2 vUv;

      // The disc fills this much of the quad; the rest is room for the glow.
      const float DISC = ${DISC.toFixed(2)};
      const vec3 GLOW = vec3(0.55, 0.7, 1.0);

      void main() {
        #include <logdepthbuf_fragment>
        vec2 p = (vUv * 2.0 - 1.0) / DISC;
        float r = length(p);
        float edge = fwidth(r) * 1.5;
        float inside = 1.0 - smoothstep(1.0 - edge, 1.0, r);
        float z = sqrt(max(0.0, 1.0 - r * r));

        vec3 img = texture2D(uMap, 0.5 + 0.5 * p * (0.72 + 0.28 * r * r)).rgb;
        img = mix(img, pow(img, vec3(2.2)), uVideo);
        vec3 col = img * mix(0.5, 1.5, uFocus) * mix(0.4, 1.0, pow(z, 0.6));
        col += GLOW * pow(1.0 - z, 4.0) * mix(0.3, 1.1, uFocus);

        float halo = exp(-(r - 1.0) * 9.0) * smoothstep(1.0 / DISC, 1.05, r);
        vec3 outside = GLOW * halo * mix(0.12, 0.45, uFocus);

        gl_FragColor = vec4(mix(outside, col, inside), inside);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
  })
}

export const DISC = 0.78
