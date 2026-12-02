import { AdditiveBlending, BackSide, Color, ShaderMaterial, Vector3 } from 'three'

// Point shaders for this ending, extended from the engine's star material
// (same soft core + halo, same flux-conserving minimum size).

const pointSize = /* glsl */ `
  float px = size * pointScale * uSizeScale * projectionMatrix[1][1] * uViewportHeight * 0.5 / -mv.z;
  vDim = clamp(px / uMinPixels, 0.0, 1.0);
  vDim *= vDim;
  gl_PointSize = clamp(px, uMinPixels, 160.0);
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
})

/**
 * The home galaxy. Each star has `aLife` (log10 years it has left) so stars
 * burn out in the right order, hot blue ones first, red dwarfs last; and
 * `aScatter`, where its matter drifts in from when the universe reassembles.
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
      varying vec3 vColor;
      varying float vDim;
      void main() {
        float alive = 1.0 - smoothstep(aLife - 0.08, aLife + 0.12, uLogYears);
        // Stars land at different moments, so the galaxy condenses gradually.
        float s = clamp(uScatter * 1.7 - aSeed * 0.7, 0.0, 1.0);
        s = s * s * (3.0 - 2.0 * s);
        vec3 p = position + aScatter * s;
        float ang = s * 2.2;
        float ca = cos(ang), sa = sin(ang);
        p.xz = vec2(ca * p.x - sa * p.z, sa * p.x + ca * p.z);
        // Matter in transit is drawn as larger, brighter motes so the flow reads.
        float light = alive * uGain * uOpacity * (1.0 + 1.5 * s);
        float pointScale = 1.0 + 2.5 * s;
        if (light < 0.002) { ${hidden} return; }
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        ${pointSize}
        vColor = color * light;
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
        float think = uThink * formed * (pow(max(wave * wave2, 0.0), 4.0) * 2.2 + spark * 3.0);
        float pointScale = 1.0;
        vec4 mv = modelViewMatrix * vec4(pos, 1.0);
        gl_Position = projectionMatrix * mv;
        ${pointSize}
        // Surface points facing away are dimmed, so the near side reads as a solid form.
        float facing = 1.0;
        if (dot(aNormal, aNormal) > 0.25) {
          float c = dot(normalize(normalMatrix * aNormal), normalize(-mv.xyz));
          facing = mix(0.15, 1.0, smoothstep(-0.35, 0.45, c));
        }
        vColor = (color * (0.3 + 0.7 * formed) + uSparkColor * think) * facing * fadeIn * fadeOut * uOpacity;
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
      varying vec3 vColor;
      varying float vDim;
      void main() {
        float blink = pow(max(sin(uTime * (0.25 + aSeed * 1.2) + aSeed * 628.0), 0.0), 80.0);
        if (uOpacity * blink < 0.003) { ${hidden} return; }
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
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
 * The de Sitter horizon seen from inside: a uniform, nearly black glow with a
 * faint thermal grain. Its real temperature (2.2e-30 K) peaks at wavelengths
 * the size of the horizon, so this is a visual stand-in, kept just above black.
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
      void main() {
        float grain = hash(floor(gl_FragCoord.xy / 2.0) + floor(uTime * 20.0) * 17.31);
        float slow = 0.5 + 0.25 * sin(dot(vDir, vec3(2.1, 1.3, 1.7)) * 2.0 + uTime * 0.05)
                         + 0.25 * sin(dot(vDir, vec3(-1.2, 2.4, 0.6)) * 3.0 - uTime * 0.04);
        vec3 base = vec3(0.006, 0.0075, 0.012) * (0.6 + 0.8 * slow);
        vec3 col = base + vec3(0.010, 0.011, 0.014) * grain * grain;
        gl_FragColor = vec4(col * uOpacity, 1.0);
      }
    `,
    side: BackSide,
    depthTest: false,
    ...additive,
  })
}
