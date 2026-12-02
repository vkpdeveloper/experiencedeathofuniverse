import { CustomBlending, OneFactor, OneMinusSrcAlphaFactor, PlaneGeometry, ShaderMaterial, type Texture } from 'three'
import { blackbodyGlsl } from './light'
import { simplexGlsl } from './noise'

/** Half-width of the sheet, in stellar radii of the unheated star. */
const EXTENT = 9

/**
 * What comes off our star, on a sheet that always faces the camera.
 *
 * While the sky cooks it, the star's outer layers evaporate (Rees 1969). The
 * gas is cooler than the sky behind it, so it shows dark: the star smokes.
 * When the sky reaches the temperature of the star's core, the leftover
 * nuclear fuel ignites and the star blows apart: a flash and one shell of
 * light racing outward. The shapes of the streamers and the shell are a look,
 * not a simulation.
 */
export function createCorona(lut: Texture) {
  const geometry = new PlaneGeometry(2, 2)
  const material = new ShaderMaterial({
    uniforms: {
      uLut: { value: lut },
      /** Scene units per stellar radius of the unheated star. */
      uScale: { value: 1 },
      /** The star's radius now, relative to unheated. */
      uRadius: { value: 1 },
      uSkyLogT: { value: 0 },
      /** The star's own temperature and screen brightness: the gas has its colour. */
      uStarLogT: { value: 0 },
      uStarBrightness: { value: 0 },
      /** 0..1: how hard the sky is stripping the star. */
      uHeat: { value: 0 },
      /** 0..1 through the explosion, 0 before it. */
      uBurst: { value: 0 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      uniform float uScale;
      uniform float uRadius;
      varying vec2 vP;
      varying float vLimb;
      void main() {
        vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        // A sphere seen up close looks wider than its radius: this is where
        // its edge falls on the sheet.
        float size = uScale * uRadius;
        float d = max(length(mv.xyz), size * 1.02);
        vLimb = uRadius / sqrt(1.0 - (size * size) / (d * d));
        vP = position.xy * ${EXTENT.toFixed(1)};
        mv.xy += vP * uScale;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uLut;
      uniform float uSkyLogT;
      uniform float uStarLogT;
      uniform float uStarBrightness;
      uniform float uHeat;
      uniform float uBurst;
      uniform float uTime;
      varying vec2 vP;
      varying float vLimb;
      ${simplexGlsl}
      ${blackbodyGlsl}
      void main() {
        float len = length(vP);
        vec2 radial = vP / max(len, 1e-4);
        // Distance from the centre in units of the star's visible radius.
        float rho = len / vLimb;
        float edge = 1.0 - smoothstep(0.8, 1.0, len / ${EXTENT.toFixed(1)});
        vec3 light = vec3(0.0);
        float veil = 0.0;

        if (uHeat > 0.0) {
          float beyond = max(rho - 1.0, 0.0);
          // Long thin streamers, curling a little as they leave. They flow
          // outward: the pattern is fed from the limb.
          float curl = 0.3 * beyond;
          vec2 spun = mat2(cos(curl), -sin(curl), sin(curl), cos(curl)) * radial;
          float broad = 0.5 + 0.5 * snoise(vec3(spun * 4.5, beyond * 0.5 - uTime * 0.22));
          float fine = 0.5 + 0.5 * snoise(vec3(spun * 13.0, beyond * 1.6 - uTime * 0.5 + 5.0));
          float wisps = 2.4 * broad * broad * (0.35 + 0.9 * fine) * exp(-beyond * mix(9.0, 0.75, uHeat));
          // Plus a thin dense layer hugging the limb.
          float gas = wisps + 0.6 * exp(-beyond * 7.0);
          veil = clamp(gas * uHeat, 0.0, 0.9) * smoothstep(0.93, 1.0, rho);
        }

        if (uBurst > 0.0) {
          float fade = (1.0 - uBurst) * (1.0 - uBurst);
          float front = uBurst * 7.0;
          float width = 0.1 + 0.14 * front;
          float shell = exp(-pow((len - front) / width, 2.0));
          // The gas behind the shell, still glowing.
          float wake = smoothstep(front, front * 0.2, len) * 0.35;
          float torn = 0.45 + 1.1 * pow(0.5 + 0.5 * snoise(vec3(radial * 4.0, front * 0.3)), 2.0);
          float flash = 5.0 * exp(-len * len / (0.4 + 6.0 * uBurst)) * exp(-uBurst * 7.0);
          light = blackbody(uSkyLogT + 0.4) * ((shell * torn * 3.5 + wake) * fade + flash);
        }

        veil *= edge;
        // Premultiplied: the gas covers the sky behind it, the explosion adds light.
        gl_FragColor = vec4(blackbody(uStarLogT) * uStarBrightness * veil + light * edge, veil);
      }
    `,
    // Transparent so it is drawn after the star's disc, which it surrounds.
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
  })
  return { geometry, material }
}
