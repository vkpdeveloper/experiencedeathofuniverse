import { AdditiveBlending, BackSide, Color, ShaderMaterial, Vector3 } from 'three'

// Point shaders for this ending, extended from the engine's star material
// (same soft core + halo, same flux-conserving minimum size).

const pointSize = /* glsl */ `
  float px = size * pointScale * uSizeScale * projectionMatrix[1][1] * uViewportHeight * 0.5 / -mv.z;
  // Minimum size in CSS pixels, so dense phone screens don't shrink points to dust.
  float minPx = uMinPixels * uPixelRatio;
  vDim = clamp(px / minPx, 0.0, 1.0);
  vDim *= vDim;
  gl_PointSize = clamp(px, minPx, 160.0 * uPixelRatio);
`

const softPoint = /* glsl */ `
  varying vec3 vColor;
  varying float vDim;
  void main() {
    vec2 d = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(d, d);
    if (r2 > 1.0) discard;
    float core = exp(-r2 * 7.0);
    float halo = 0.12 * exp(-r2 * 2.0);
    gl_FragColor = vec4(vColor * (core + halo) * vDim, 1.0);
  }
`

const hidden = /* glsl */ `
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  gl_PointSize = 0.0;
  vColor = vec3(0.0);
  vDim = 0.0;
`

const additive = { transparent: true, depthWrite: false, blending: AdditiveBlending } as const

const sizeUniforms = () => ({
  uSizeScale: { value: 1 },
  uMinPixels: { value: 1.2 },
  uViewportHeight: { value: 1000 },
  uPixelRatio: { value: 1 },
})

/**
 * The home galaxy. Each star has `aLife` (log10 years it has left) so stars
 * burn out in the right order, hot blue ones first, red dwarfs last; and
 * `aScatter`, where its matter drifts in from when the universe reassembles.
 * A dead star leaves an ember (white dwarf) that cools from white to red by
 * ~1e15 yr; from ~1e16 to 1e20 yr close encounters fling ~90% of them out of
 * the galaxy and the rest fall to the centre (Adams & Laughlin 1997). Embers
 * are far brighter here than real white dwarfs, and keep glowing after they
 * would have cooled to black, so the dying galaxy and its scattering read.
 */
export function createGalaxyMaterial() {
  return new ShaderMaterial({
    uniforms: {
      ...sizeUniforms(),
      uLogYears: { value: 0 },
      uScatter: { value: 0 },
      uGain: { value: 1 },
      uOpacity: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute float size;
      attribute vec3 color;
      attribute float aLife;
      attribute float aSeed;
      attribute vec3 aScatter;
      uniform float uLogYears;
      uniform float uScatter;
      uniform float uGain;
      uniform float uOpacity;
      uniform float uSizeScale;
      uniform float uMinPixels;
      uniform float uViewportHeight;
      uniform float uPixelRatio;
      varying vec3 vColor;
      varying float vDim;
      void main() {
        float alive = 1.0 - smoothstep(aLife - 0.08, aLife + 0.12, uLogYears);
        float cool = smoothstep(aLife, 15.5, uLogYears);
        float lum = min(dot(color, vec3(0.3, 0.6, 0.1)), 0.6);
        float ember = (1.0 - alive) * (0.04 + lum) * (1.0 - cool * 0.6) * (1.0 - smoothstep(21.0, 68.0, uLogYears));
        vec3 emberTint = mix(vec3(0.85, 0.85, 0.95), vec3(1.0, 0.42, 0.18), cool);
        // Galactic evaporation: each remnant leaves at its own moment.
        float evap = smoothstep(16.0 + aSeed * 1.5, 19.5 + aSeed, uLogYears);
        // Stars land at different moments, so the galaxy condenses gradually.
        float s = clamp((uScatter - aSeed * 0.6) / 0.4, 0.0, 1.0);
        s = s * s * (3.0 - 2.0 * s);
        vec3 p = position + aScatter * s;
        if (aSeed < 0.1) p *= 1.0 - evap;
        else p += aScatter * 1.2 * evap * evap;
        float ang = s * 2.2 + evap * (0.6 + aSeed);
        float ca = cos(ang), sa = sin(ang);
        p.xz = vec2(ca * p.x - sa * p.z, sa * p.x + ca * p.z);
        // Matter in transit is drawn as larger, brighter motes so the flow reads.
        float light = alive * uGain * uOpacity * (1.0 + 1.5 * s);
        float pointScale = 1.0 + 1.5 * s + 2.0 * evap;
        ember *= uGain * uOpacity;
        if (light + ember < 0.002) { ${hidden} return; }
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        ${pointSize}
        vColor = color * light + emberTint * ember;
      }
    `,
    fragmentShader: softPoint,
    ...additive,
  })
}

/**
 * Matter that fluctuates out of the void: pairs, atoms, dust, a brain, a star.
 * Each particle carries its own timing `aTimes` = (appear, formed, dissolving,
 * gone) in timeline progress, plus where it drifts in from (`aFrom`) and out to
 * (`aTo`). Large fluctuations look like decay run backwards: scattered matter
 * converges, holds, then disperses (Dyson, Kleban & Susskind 2002).
 * `uStart`/`uBase`/`uRate` replay a cloud at another time and speed.
 */
export function createFluctuationMaterial() {
  return new ShaderMaterial({
    uniforms: {
      ...sizeUniforms(),
      uProgress: { value: 0 },
      uStart: { value: 0 },
      uBase: { value: 0 },
      uRate: { value: 1 },
      uTime: { value: 0 },
      uThink: { value: 0 },
      uOpacity: { value: 1 },
      uSparkColor: { value: new Color(1, 0.75, 0.45) },
      uWave: { value: new Vector3(700, 300, 900) },
    },
    vertexShader: /* glsl */ `
      attribute float size;
      attribute vec3 color;
      attribute vec3 aFrom;
      attribute vec3 aTo;
      attribute vec4 aTimes;
      attribute float aSeed;
      attribute vec3 aNormal;
      uniform float uProgress;
      uniform float uStart;
      uniform float uBase;
      uniform float uRate;
      uniform float uTime;
      uniform float uThink;
      uniform float uOpacity;
      uniform vec3 uSparkColor;
      uniform vec3 uWave;
      uniform float uSizeScale;
      uniform float uMinPixels;
      uniform float uViewportHeight;
      uniform float uPixelRatio;
      varying vec3 vColor;
      varying float vDim;
      void main() {
        float p = uBase + (uProgress - uStart) * uRate;
        if (uOpacity <= 0.0 || p < aTimes.x || p > aTimes.w) { ${hidden} return; }
        float a = smoothstep(aTimes.x, aTimes.y, p);
        float d = smoothstep(aTimes.z, aTimes.w, p);
        float fadeIn = smoothstep(aTimes.x, mix(aTimes.x, aTimes.y, 0.4), p);
        float fadeOut = 1.0 - smoothstep(mix(aTimes.z, aTimes.w, 0.45), aTimes.w, p);
        float formed = a * (1.0 - d);
        float u = 1.0 - a;
        vec3 pos = position + aFrom * u * u + aTo * d * d;
        // Thought: slow waves sweeping through the structure plus scattered sparks.
        float wave = sin(dot(position, uWave) - uTime * 2.6 + aSeed * 1.5);
        float wave2 = sin(dot(position, uWave.zxy) * 0.7 + uTime * 1.7);
        float spark = pow(max(sin(uTime * (1.5 + aSeed * 4.0) + aSeed * 97.0), 0.0), 40.0);
        float think = uThink * formed * (pow(max(wave * wave2, 0.0), 3.0) * 4.5 + spark * 6.0);
        // Matter still flying in reads as larger, softer sparks.
        float pointScale = 1.0 + u;
        vec4 mv = modelViewMatrix * vec4(pos, 1.0);
        gl_Position = projectionMatrix * mv;
        ${pointSize}
        // Surface points facing away are dimmed, so the near side reads as a solid form.
        float facing = 1.0;
        if (dot(aNormal, aNormal) > 0.25) {
          float c = dot(normalize(normalMatrix * aNormal), normalize(-mv.xyz));
          facing = mix(1.0, mix(0.15, 1.0, smoothstep(-0.35, 0.45, c)), a);
        }
        // While it thinks the whole form glows a little warmer, as if lit from inside.
        vColor = (color * (0.6 + 0.4 * formed + 0.9 * uThink * formed) + uSparkColor * think) * facing * fadeIn * fadeOut * uOpacity;
      }
    `,
    fragmentShader: softPoint,
    ...additive,
  })
}

/**
 * Random flickers of the horizon's thermal bath. Each point blinks briefly at
 * its own rhythm (decorative clock time; the bath itself never changes).
 */
export function createFlickerMaterial() {
  return new ShaderMaterial({
    uniforms: { ...sizeUniforms(), uTime: { value: 0 }, uOpacity: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute float size;
      attribute vec3 color;
      attribute float aSeed;
      uniform float uTime;
      uniform float uOpacity;
      uniform float uSizeScale;
      uniform float uMinPixels;
      uniform float uViewportHeight;
      uniform float uPixelRatio;
      varying vec3 vColor;
      varying float vDim;
      void main() {
        float blink = pow(max(sin(uTime * (0.25 + aSeed * 1.2) + aSeed * 628.0), 0.0), 40.0);
        if (uOpacity * blink < 0.003) { ${hidden} return; }
        // Each flicker wanders a little while it is lit.
        vec3 drift = 0.004 * vec3(sin(uTime * 0.21 + aSeed * 40.0), sin(uTime * 0.17 + aSeed * 73.0), cos(uTime * 0.19 + aSeed * 11.0));
        vec4 mv = modelViewMatrix * vec4(position + drift, 1.0);
        gl_Position = projectionMatrix * mv;
        float pointScale = 1.0;
        ${pointSize}
        vColor = color * blink * uOpacity;
      }
    `,
    fragmentShader: softPoint,
    ...additive,
  })
}

/**
 * The de Sitter horizon seen from inside, nearly black. Its real glow
 * (2.2e-30 K) is uniform on average with wavelengths the size of the horizon,
 * so nothing here is to scale: the slow, curling veils stand for the bath's
 * thermal fluctuations and are made bright enough to see (decorative clock time).
 */
export function createHorizonMaterial() {
  return new ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      varying vec3 vDir;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      float hash3(vec3 p) {
        p = fract(p * 0.3183099 + 0.1) * 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float noise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
          mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y),
          f.z);
      }
      float fbm(vec3 p) {
        float sum = 0.0, amp = 0.5;
        for (int i = 0; i < 4; i++) {
          sum += amp * noise(p);
          p = p * 2.03 + vec3(1.7, 9.2, 3.1);
          amp *= 0.5;
        }
        return sum;
      }
      void main() {
        vec3 q = vDir * 2.4;
        float t = uTime * 0.05;
        vec3 warp = vec3(fbm(q + vec3(0.0, t, 0.0)), fbm(q + vec3(5.2, 1.3, -t)), fbm(q + vec3(-t, 2.8, 7.1)));
        float veil = smoothstep(0.42, 0.85, fbm(q + 2.0 * warp + t * 0.6));
        vec3 tint = mix(vec3(0.055, 0.03, 0.12), vec3(0.015, 0.06, 0.085), warp.y);
        float grain = hash(floor(gl_FragCoord.xy / 2.0) + floor(uTime * 20.0) * 17.31);
        vec3 col = vec3(0.005, 0.0065, 0.012) + tint * veil * veil + vec3(0.008, 0.009, 0.012) * grain * grain;
        gl_FragColor = vec4(col * uOpacity, 1.0);
      }
    `,
    side: BackSide,
    depthTest: false,
    ...additive,
  })
}
