import { AdditiveBlending, BufferAttribute, BufferGeometry, ShaderMaterial } from 'three'
import { clamp, lerp } from '../../engine/mapping'
import { KAPPA2, progressAt, pull, releaseTime, stretchK, T_END, timeAt } from './model'

// Shared machinery for "things that let go": every bound element (star, galaxy,
// gas parcel, electron) has an angular frequency omega. While the pull a''/a is
// below (27/256) omega^2 its orbit swells adiabatically toward 4/3 of its size;
// after that it rides the expansion outward. Both parts are pure functions of
// timeline progress, so scrubbing in either direction is exact.

export const ESCAPE_GLSL = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  uniform float uLogQ;      // ln(a''/a) now, in 1/Gyr^2
  uniform float uK;         // visual stretch exponent now
  uniform float uTrailK;    // stretch exponent covered by a trail
  uniform float uProgress;
  attribute float aLogW2;   // ln(kappa^2 omega^2): the pull that frees this element
  attribute float aRelease; // progress at release
  attribute float aKRelease;

  float preSwell() {
    float r = clamp(exp(uLogQ - aLogW2), 0.0, 1.0);
    float R = ${KAPPA2.toFixed(8)} * r;
    float x = 1.0;
    for (int i = 0; i < 16; i++) x = 1.0 + R * x * x * x * x;
    // Fixed-point iteration converges slowly at the very edge; finish the last step.
    return mix(min(x, 1.33333), 1.33333, smoothstep(0.97, 1.0, r));
  }
  float escapeAt(float k) { return 1.33333 * exp(clamp(k - aKRelease, 0.0, 30.0)); }
  float released() { return step(aRelease, uProgress); }
  float headFactor() { return released() > 0.5 ? escapeAt(uK) : preSwell(); }
  float tailFactor() { return released() > 0.5 ? escapeAt(uK - uTrailK) : preSwell(); }
  float escapedFolds() { return released() * max(uK - aKRelease, 0.0); }
`

export const escapeUniforms = () => ({
  uLogQ: { value: 0 },
  uK: { value: 0 },
  uTrailK: { value: 0 },
  uProgress: { value: 0 },
})

/** Trail length in progress units: a few seconds of film. */
const TRAIL = 0.012

/** Sets the escape uniforms of each material for this progress. */
export function updateEscape(progress: number, ...materials: ShaderMaterial[]) {
  const logQ = Math.log(pull(timeAt(progress)))
  const k = stretchK(progress)
  const trailK = k - stretchK(Math.max(0, progress - TRAIL))
  for (const { uniforms } of materials) {
    uniforms.uProgress.value = progress
    uniforms.uLogQ.value = logQ
    uniforms.uK.value = k
    uniforms.uTrailK.value = trailK
  }
}

/** Per-element release attributes from angular frequencies (1/Gyr). */
export function releaseAttributes(omegas: Float64Array | number[]) {
  const n = omegas.length
  const logW2 = new Float32Array(n)
  const release = new Float32Array(n)
  const kRelease = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const w = omegas[i]
    logW2[i] = Math.log(KAPPA2 * w * w)
    // Releases beyond the film never happen on screen.
    const t = releaseTime(w)
    release[i] = t > T_END ? 2 : progressAt(t)
    kRelease[i] = stretchK(release[i])
  }
  return { logW2, release, kRelease }
}

/** Opacity and scale for a stage that zooms in from small and leaves by growing past the camera. */
export function stageTransition(p: number, inFrom: number, inTo: number, outFrom: number, outTo: number) {
  const fadeIn = inTo > inFrom ? clamp((p - inFrom) / (inTo - inFrom)) : 1
  const fadeOut = outTo > outFrom ? clamp((p - outFrom) / (outTo - outFrom)) : 0
  const easeIn = 1 - (1 - fadeIn) ** 3
  const scale = Math.exp(lerp(Math.log(0.04), 0, easeIn) + lerp(0, Math.log(25), fadeOut ** 2))
  const opacity = fadeIn * (1 - fadeOut)
  return { scale, opacity, visible: opacity > 0.001 }
}

export type EscapeCloud = {
  positions: Float32Array
  colors: Float32Array
  sizes: Float32Array
  omegas: Float64Array
  count: number
}

/** Points (the bodies) plus line segments (their trails) sharing one set of attributes. */
export function buildEscapeGeometries(cloud: EscapeCloud, extra?: Record<string, { array: Float32Array; size: number }>) {
  const rel = releaseAttributes(cloud.omegas)
  const points = new BufferGeometry()
  points.setAttribute('position', new BufferAttribute(cloud.positions, 3))
  points.setAttribute('color', new BufferAttribute(cloud.colors, 3))
  points.setAttribute('size', new BufferAttribute(cloud.sizes, 1))
  points.setAttribute('aLogW2', new BufferAttribute(rel.logW2, 1))
  points.setAttribute('aRelease', new BufferAttribute(rel.release, 1))
  points.setAttribute('aKRelease', new BufferAttribute(rel.kRelease, 1))
  for (const [name, a] of Object.entries(extra ?? {})) points.setAttribute(name, new BufferAttribute(a.array, a.size))

  // Trails: two vertices per element (head, tail), drawn only once released.
  const n = cloud.count
  const doubled = (src: Float32Array, size: number) => {
    const out = new Float32Array(n * 2 * size)
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < size; k++) {
        out[(2 * i) * size + k] = src[i * size + k]
        out[(2 * i + 1) * size + k] = src[i * size + k]
      }
    }
    return out
  }
  const end = new Float32Array(n * 2)
  for (let i = 0; i < n; i++) end[2 * i + 1] = 1
  const lines = new BufferGeometry()
  lines.setAttribute('position', new BufferAttribute(doubled(cloud.positions, 3), 3))
  lines.setAttribute('color', new BufferAttribute(doubled(cloud.colors, 3), 3))
  lines.setAttribute('aLogW2', new BufferAttribute(doubled(rel.logW2, 1), 1))
  lines.setAttribute('aRelease', new BufferAttribute(doubled(rel.release, 1), 1))
  lines.setAttribute('aKRelease', new BufferAttribute(doubled(rel.kRelease, 1), 1))
  lines.setAttribute('aEnd', new BufferAttribute(end, 1))
  for (const [name, a] of Object.entries(extra ?? {})) lines.setAttribute(name, new BufferAttribute(doubled(a.array, a.size), a.size))
  return { points, lines }
}

type CloudMaterialOptions = {
  /** Brightness lost per e-fold of escape, so fleeing pieces fade into the dark. */
  fade?: number
  minPixels?: number
  trailBrightness?: number
  /** Optional GLSL that may rewrite `col` (vec3) using custom attributes. */
  colorChunk?: string
  /** Optional GLSL that may rewrite `base` (vec3, the element's position before swelling or escape). */
  positionChunk?: string
  /** Declarations (attributes, functions) the chunks need. */
  attributes?: string
}

/** Soft star-like points that swell and escape. Uniforms: escape + uOpacity, uSizeScale, uViewportHeight, uPixelRatio. */
export function createEscapePointsMaterial({ fade = 0.25, minPixels = 1.2, colorChunk = '', positionChunk = '', attributes = '' }: CloudMaterialOptions = {}) {
  return new ShaderMaterial({
    uniforms: {
      ...escapeUniforms(),
      uOpacity: { value: 1 },
      uSizeScale: { value: 1 },
      uMinPixels: { value: minPixels },
      uViewportHeight: { value: 1000 },
      uPixelRatio: { value: 1 },
      uFade: { value: fade },
      uMix: { value: 0 },
    },
    vertexShader: /* glsl */ `
      ${ESCAPE_GLSL}
      attribute float size;
      attribute vec3 color;
      ${attributes}
      uniform float uSizeScale;
      uniform float uMinPixels;
      uniform float uViewportHeight;
      uniform float uPixelRatio;
      uniform float uFade;
      uniform float uMix;
      varying vec3 vColor;
      void main() {
        vec3 base = position;
        ${positionChunk}
        vec4 mv = modelViewMatrix * vec4(base * headFactor(), 1.0);
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
        float px = size * uSizeScale * projectionMatrix[1][1] * uViewportHeight * 0.5 / max(-mv.z, 1e-6);
        // uMinPixels is in CSS pixels, so a 3x phone screen looks like a 1x one.
        float minPx = uMinPixels * uPixelRatio;
        float dim = clamp(px / minPx, 0.0, 1.0);
        gl_PointSize = max(px, minPx);
        vec3 col = color;
        ${colorChunk}
        vColor = col * dim * dim * exp(-uFade * escapedFolds());
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      uniform float uOpacity;
      varying vec3 vColor;
      void main() {
        #include <logdepthbuf_fragment>
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0) discard;
        float core = exp(-r2 * 7.0);
        float halo = 0.12 * exp(-r2 * 2.0);
        gl_FragColor = vec4(vColor * (core + halo) * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

/** Thin threads from where each escaping element was a moment ago to where it is now. */
export function createEscapeTrailsMaterial({ fade = 0.25, trailBrightness = 0.5, colorChunk = '', positionChunk = '', attributes = '' }: CloudMaterialOptions = {}) {
  return new ShaderMaterial({
    uniforms: {
      ...escapeUniforms(),
      uOpacity: { value: 1 },
      uFade: { value: fade },
      uBrightness: { value: trailBrightness },
      uMix: { value: 0 },
    },
    vertexShader: /* glsl */ `
      ${ESCAPE_GLSL}
      attribute vec3 color;
      attribute float aEnd;
      ${attributes}
      uniform float uFade;
      uniform float uBrightness;
      uniform float uMix;
      varying vec3 vColor;
      void main() {
        float f = aEnd > 0.5 ? tailFactor() : headFactor();
        vec3 base = position;
        ${positionChunk}
        gl_Position = projectionMatrix * modelViewMatrix * vec4(base * f, 1.0);
        #include <logdepthbuf_vertex>
        vec3 col = color;
        ${colorChunk}
        vColor = col * uBrightness * released() * (1.0 - aEnd) * exp(-uFade * escapedFolds());
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      uniform float uOpacity;
      varying vec3 vColor;
      void main() {
        #include <logdepthbuf_fragment>
        gl_FragColor = vec4(vColor * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}
