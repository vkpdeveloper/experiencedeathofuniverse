import { noiseTexture } from '../../engine/universe/noise'
import { photosphere } from '../../engine/universe/photosphere'
import { AdditiveBlending, CanvasTexture, Color, ShaderMaterial, SpriteMaterial } from 'three'

// A red dwarf's surface: blackbody colour with limb darkening and slowly
// churning convection cells. Brightness is in HDR units for the bloom pass.

export const NOISE_GLSL = /* glsl */ `
  float hash3(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float noise3(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }
  float fbm(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * noise3(p); p *= 2.03; a *= 0.5; }
    return v;
  }
`

export function createStarSurfaceMaterial() {
  return new ShaderMaterial({
    uniforms: {
      uNoise: { value: noiseTexture() },
      uColor: { value: new Color(1, 0.5, 0.2) },
      uIntensity: { value: 2 },
      uOpacity: { value: 1 },
      uFlow: { value: 0 },
      uCells: { value: 7 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vNormal;
      varying vec3 vPos;
      void main() {
        vNormal = normalize(normalMatrix * normal);
        vPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      ${photosphere}
      ${NOISE_GLSL}
      uniform vec3 uColor;
      uniform float uIntensity;
      uniform float uOpacity;
      uniform float uFlow;
      uniform float uCells;
      varying vec3 vNormal;
      varying vec3 vPos;
      void main() {
        #include <logdepthbuf_fragment>
        float mu = clamp(abs(vNormal.z), 0.0, 1.0);
        // Quadratic limb darkening, strong as in cool M dwarfs.
        float limb = 1.0 - 0.55 * (1.0 - mu) - 0.3 * (1.0 - mu) * (1.0 - mu);
        vec3 p = normalize(vPos) * uCells;
        float cells = fbm(p + vec3(0.0, uFlow, uFlow * 0.7));
        float spots = smoothstep(0.62, 0.75, fbm(p * 0.35 + 11.0 + uFlow * 0.2));
        float g = 0.72 + 0.55 * cells - 0.35 * spots;
        float heat;
        g *= .23 + .7 * convectionLight(normalize(vPos), uFlow * 3., heat);
        gl_FragColor = vec4(uColor * uIntensity * limb * g * uOpacity, 1.0);
      }
    `,
  })
}

/** Soft radial glow drawn around a star, additive. */
export function createGlowSprite() {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(0.08, 'rgba(255,255,255,0.55)')
  g.addColorStop(0.3, 'rgba(255,255,255,0.12)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  const texture = new CanvasTexture(canvas)
  const material = new SpriteMaterial({ map: texture, blending: AdditiveBlending, depthWrite: false, transparent: true })
  return { texture, material }
}
