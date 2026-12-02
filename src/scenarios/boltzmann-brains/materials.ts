import { AdditiveBlending, BackSide, Color, ShaderMaterial, Vector2, Vector4 } from 'three'
import { BRAIN } from './physics'

// Shaders for this ending. The point shaders extend the engine's star material
// (same soft core + halo, same flux-conserving minimum size) and write the
// logarithmic depth, so the solid brain and star hide what is behind them.

const pointSize = /* glsl */ `
  float px = size * pointScale * uSizeScale * projectionMatrix[1][1] * uViewportHeight * 0.5 / -mv.z;
  // Minimum size in CSS pixels, so dense phone screens don't shrink points to dust.
  float minPx = uMinPixels * uPixelRatio;
  vDim = clamp(px / minPx, 0.0, 1.0);
  vDim *= vDim;
  gl_PointSize = clamp(px, minPx, 160.0 * uPixelRatio);
  #include <logdepthbuf_vertex>
`

const pointHead = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  attribute float size;
  attribute vec3 color;
  uniform float uSizeScale;
  uniform float uMinPixels;
  uniform float uViewportHeight;
  uniform float uPixelRatio;
  varying vec3 vColor;
  varying float vDim;
`

const softPoint = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  varying vec3 vColor;
  varying float vDim;
  void main() {
    #include <logdepthbuf_fragment>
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

const noise = /* glsl */ `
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
 *
 * The same stars are the sky the brain remembers: `uReveal` spreads them
 * outward from the centre, and `uFalter` drops whole patches when the memory
 * fails.
 */
export function createGalaxyMaterial() {
  return new ShaderMaterial({
    uniforms: {
      ...sizeUniforms(),
      uLogYears: { value: 0 },
      uScatter: { value: 0 },
      uGain: { value: 1 },
      uOpacity: { value: 1 },
      uReveal: { value: 1 },
      uFalter: { value: 0 },
    },
    vertexShader: /* glsl */ `
      ${pointHead}
      attribute float aLife;
      attribute float aSeed;
      attribute vec3 aScatter;
      uniform float uLogYears;
      uniform float uScatter;
      uniform float uGain;
      uniform float uOpacity;
      uniform float uReveal;
      uniform float uFalter;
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
        float seen = 1.0;
        if (uReveal < 1.0) seen = smoothstep(0.0, 0.14, uReveal * 1.9 - length(position) / 0.03 - aSeed * 0.3);
        if (uFalter > 0.0) {
          float island = 0.5 + 0.5 * sin(position.x * 520.0 + 1.3) * sin(position.z * 430.0 + position.x * 210.0 + 0.7);
          seen *= step(uFalter * 0.92, island + aSeed * 0.12);
        }
        // Matter in transit is drawn as larger, brighter motes so the flow reads.
        float light = alive * uGain * uOpacity * (1.0 + 1.5 * s) * seen;
        float pointScale = 1.0 + 1.5 * s + 2.0 * evap;
        ember *= uGain * uOpacity * seen;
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
 * Matter that fluctuates out of the void: pairs, atoms, dust, the gas of a
 * star, the dust of a brain. Each particle carries its own timing `aTimes` =
 * (appear, formed, dissolving, gone) in timeline progress, plus where it
 * drifts in from (`aFrom`) and out to (`aTo`). Large fluctuations look like
 * decay run backwards: scattered matter converges, holds, then disperses
 * (Dyson, Kleban & Susskind 2002).
 * With `uLand` = 1 a particle goes dark once it has landed: a solid surface
 * takes over from it there, and hands back to it when it crumbles.
 */
export function createFluctuationMaterial() {
  return new ShaderMaterial({
    uniforms: {
      ...sizeUniforms(),
      uProgress: { value: 0 },
      uLand: { value: 0 },
      uOpacity: { value: 1 },
    },
    vertexShader: /* glsl */ `
      ${pointHead}
      attribute vec3 aFrom;
      attribute vec3 aTo;
      attribute vec4 aTimes;
      uniform float uProgress;
      uniform float uLand;
      uniform float uOpacity;
      void main() {
        float p = uProgress;
        if (uOpacity <= 0.0 || p < aTimes.x || p > aTimes.w) { ${hidden} return; }
        float a = smoothstep(aTimes.x, aTimes.y, p);
        float d = smoothstep(aTimes.z, aTimes.w, p);
        float fadeIn = smoothstep(aTimes.x, mix(aTimes.x, aTimes.y, 0.4), p);
        float fadeOut = 1.0 - smoothstep(mix(aTimes.z, aTimes.w, 0.45), aTimes.w, p);
        float formed = a * (1.0 - d);
        float landed = 1.0 - uLand * smoothstep(0.9, 1.0, formed);
        if (landed <= 0.0) { ${hidden} return; }
        float u = 1.0 - a;
        vec3 pos = position + aFrom * u * u + aTo * d * d;
        // Matter still flying in reads as larger, softer sparks.
        float pointScale = 1.0 + u;
        vec4 mv = modelViewMatrix * vec4(pos, 1.0);
        gl_Position = projectionMatrix * mv;
        ${pointSize}
        vColor = color * (0.6 + 0.4 * formed) * landed * fadeIn * fadeOut * uOpacity;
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
      ${pointHead}
      attribute float aSeed;
      uniform float uTime;
      uniform float uOpacity;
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
      ${noise}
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

/**
 * The brain's surface (see brain.ts). Nothing lights it: there is no light
 * left. So the body is nearly black, edged in the cold glow of the horizon,
 * and what shows is its own activity, drawn like a scan of a living brain:
 * warmth in the folds, slow patches drifting across the cortex, single cells
 * firing. It forms and crumbles along `aOrder`. As it remembers, the whole
 * surface floods with light, and at the cut everything stops in one frame.
 *
 * `uLife` = (start, formed, cut, end) and `uRecall` = (recall, vivid) in
 * timeline progress. Drawn as instances, each brain replays that life from
 * `aLife` = (its own start, how many times faster, a random seed).
 */
export function createBrainMaterial() {
  return new ShaderMaterial({
    uniforms: {
      uProgress: { value: 0 },
      uTime: { value: 0 },
      uFade: { value: 1 },
      uLife: { value: new Vector4(BRAIN.start, BRAIN.formed, BRAIN.cut, BRAIN.end) },
      uRecall: { value: new Vector2(BRAIN.recall, BRAIN.vivid) },
      uCold: { value: new Color(0.42, 0.56, 1) },
      uWarm: { value: new Color(1, 0.62, 0.3) },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute float aCrown;
      attribute vec2 aOrder;
      #ifdef USE_INSTANCING
        attribute vec3 aLife;
      #endif
      uniform float uProgress;
      uniform vec4 uLife;
      varying vec3 vNormal;
      varying vec3 vView;
      varying vec3 vObj;
      varying float vCrown;
      varying vec2 vOrder;
      varying float vLocal;
      varying float vSeed;
      void main() {
        vec4 local = vec4(position, 1.0);
        vec3 n = normal;
        vLocal = uProgress;
        vSeed = 0.0;
        #ifdef USE_INSTANCING
          vLocal = uLife.x + (uProgress - aLife.x) * aLife.y;
          vSeed = aLife.z;
          local = instanceMatrix * local;
          n = mat3(instanceMatrix) * n;
        #endif
        vec4 mv = modelViewMatrix * local;
        vNormal = normalMatrix * n;
        vView = -mv.xyz;
        vObj = position;
        vCrown = aCrown;
        vOrder = aOrder;
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
        if (vLocal < uLife.x || vLocal > uLife.w) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      ${noise}
      uniform float uTime;
      uniform float uFade;
      uniform vec4 uLife;
      uniform vec2 uRecall;
      uniform vec3 uCold;
      uniform vec3 uWarm;
      varying vec3 vNormal;
      varying vec3 vView;
      varying vec3 vObj;
      varying float vCrown;
      varying vec2 vOrder;
      varying float vLocal;
      varying float vSeed;
      void main() {
        #include <logdepthbuf_fragment>
        float p = vLocal;
        float fine = noise(vObj * 3000.0);
        float born = smoothstep(uLife.x + 0.006, uLife.y - 0.004, p) * 1.3 - 0.15;
        float birth = born - (vOrder.x * 0.8 + fine * 0.2);
        if (birth < 0.0) discard;
        float gone = smoothstep(uLife.z + 0.008, uLife.w, p) * 1.3 - 0.15;
        float death = vOrder.y * 0.75 + fine * 0.25 - gone;
        if (death < 0.0) discard;

        // Clamped: interpolation can overshoot by a hair, and pow() of a negative is NaN.
        float crown = clamp(vCrown, 0.0, 1.0);
        // Remembering, it opens along its grooves: they widen until only the
        // crowns of the folds are left, then nothing. What it remembers shows through.
        float opening = crown * 0.85 + fine * 0.15 - (1.0 - uFade) * 1.1;
        if (opening < 0.0) discard;
        float ndv = clamp(dot(normalize(vNormal), normalize(vView)), 0.0, 1.0);
        float rim = pow(1.0 - ndv, 3.0);
        float alive = 1.0 - step(uLife.z, p);
        float think = smoothstep(uLife.y - 0.012, uLife.y + 0.012, p) * alive;
        float recall = smoothstep(uRecall.x, uRecall.y, p) * alive;
        float t = uTime + vSeed * 50.0;

        // The body. After the cut it is black for a moment, then a cold dead shell.
        float shell = mix(smoothstep(uLife.z + 0.01, uLife.z + 0.03, p), 1.0, alive);
        // The others (they carry a seed) keep a faint rim, or a dead one is just a hole in the crowd.
        shell = max(shell, 0.45 * step(1e-5, vSeed));
        vec3 col = uCold * (0.03 * ndv + 0.45 * rim) * (0.3 + 0.7 * crown) * shell;

        // Slow patches of activity drifting over the folds, and single cells firing.
        vec3 q = vObj * 480.0 + vSeed * 9.0;
        float flowA = noise(q + vec3(0.0, t * 0.4, t * 0.25));
        float flowB = noise(q * 2.3 - vec3(t * 0.35, 0.0, t * 0.3));
        float act = smoothstep(0.52, 0.86, flowA * 0.65 + flowB * 0.35 + 0.25 * recall);
        vec3 cellAt = vObj * 5200.0;
        float h = hash3(floor(cellAt));
        float fire = step(0.9, h) * smoothstep(0.45, 0.1, length(fract(cellAt) - 0.5))
          * pow(max(sin(t * (2.0 + 6.0 * fract(h * 37.0)) + h * 80.0), 0.0), 24.0);
        float crease = pow(1.0 - crown, 1.4);
        vec3 ember = uWarm * vec3(1.0, 0.5, 0.25) * crease * (0.3 + 0.7 * flowB);
        vec3 wave = (uWarm * 0.7 * act + vec3(1.0, 0.94, 0.82) * 0.6 * act * act * act) * crown;
        vec3 sparks = vec3(1.0, 0.85, 0.6) * fire * 3.0 * (0.25 + act);
        col += (ember + wave + sparks) * think * (0.4 + 0.6 * ndv);
        // Remembering: light pours out through the folds until the whole thing is alight.
        col += recall * recall * (uWarm * 0.22 * crown + vec3(1.0, 0.9, 0.74) * 1.5 * crease);
        col += vec3(1.0, 0.88, 0.7) * 1.6 * (1.0 - smoothstep(0.0, 0.1, opening)) * step(uFade, 0.999);

        // The edge where it is still forming burns white; where it crumbles, a dull cold line.
        col += vec3(0.7, 0.85, 1.0) * 1.8 * (1.0 - smoothstep(0.0, 0.05, birth)) * (1.0 - smoothstep(uLife.y, uLife.y + 0.01, p));
        col += uCold * 0.3 * (1.0 - smoothstep(0.0, 0.04, death)) * step(uLife.z + 0.008, p) * shell;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    transparent: true,
  })
}

/**
 * Every other brain, too far away to see as more than a point: each forms
 * cold, warms as it remembers, and goes out at once, over and over in new
 * places. They are shown together; really each is alone, separated from the
 * next by more time than this timeline can count. `uDensity` is how many are
 * about (0..1).
 */
export function createCrowdMaterial() {
  return new ShaderMaterial({
    uniforms: { ...sizeUniforms(), uProgress: { value: 0 }, uDensity: { value: 0 } },
    vertexShader: /* glsl */ `
      ${pointHead}
      attribute vec2 aSeed;
      uniform float uProgress;
      uniform float uDensity;
      float hash(float x) { return fract(sin(x * 12.9898) * 43758.5453); }
      void main() {
        float period = 0.02 + 0.03 * aSeed.x;
        float t = (uProgress + aSeed.y * 7.31) / period;
        float turn = floor(t);
        // One life fills 40-90% of its turn; the rest is dark.
        float f = (t - turn) / (0.4 + 0.5 * aSeed.y);
        if (uDensity <= 0.0 || f > 1.0 || hash(aSeed.x + turn * 0.137) > uDensity) { ${hidden} return; }
        // Somewhere new each time.
        float ang = hash(turn + aSeed.y) * 6.2832;
        float ca = cos(ang), sa = sin(ang);
        vec3 pos = vec3(ca * position.x - sa * position.z, position.y, sa * position.x + ca * position.z);
        float form = smoothstep(0.0, 0.3, f);
        float recall = smoothstep(0.45, 0.9, f);
        float alive = step(f, 0.9);
        float pointScale = 0.5 + recall * alive;
        vec4 mv = modelViewMatrix * vec4(pos, 1.0);
        gl_Position = projectionMatrix * mv;
        ${pointSize}
        vec3 cold = vec3(0.42, 0.56, 1.0) * 0.5 * form;
        vec3 warm = vec3(1.0, 0.62, 0.3) * 1.4 * recall * recall;
        vColor = color * mix(cold * 0.12, cold + warm, alive);
      }
    `,
    fragmentShader: softPoint,
    ...additive,
  })
}

/**
 * A Sun-like star's surface: convection cells, and a limb that darkens and
 * reddens (we see less deep, so cooler gas, toward the edge). `uHeat` runs
 * from a dull red protostar (0) to the Sun's 5772 K white (1).
 */
export function createStarSurfaceMaterial() {
  return new ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uHeat: { value: 0 }, uOpacity: { value: 0 } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vNormal;
      varying vec3 vView;
      varying vec3 vObj;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalMatrix * normal;
        vView = -mv.xyz;
        vObj = normalize(position);
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      ${noise}
      uniform float uTime;
      uniform float uHeat;
      uniform float uOpacity;
      varying vec3 vNormal;
      varying vec3 vView;
      varying vec3 vObj;
      void main() {
        #include <logdepthbuf_fragment>
        float mu = clamp(dot(normalize(vNormal), normalize(vView)), 0.0, 1.0);
        // Solar limb darkening, I(mu) = 1 - 0.6 (1 - mu), stronger in blue than red.
        vec3 limb = 1.0 - vec3(0.52, 0.68, 0.84) * (1.0 - mu);
        float cells = fbm(vObj * 22.0 + vec3(0.0, uTime * 0.12, uTime * 0.07));
        float large = fbm(vObj * 5.0 - vec3(uTime * 0.04, 0.0, uTime * 0.03));
        float surface = 0.8 + 1.1 * (cells - 0.5) + 0.5 * (large - 0.5);
        vec3 tint = mix(vec3(1.0, 0.28, 0.07), vec3(1.0, 0.9, 0.8), uHeat);
        gl_FragColor = vec4(tint * limb * surface * (0.3 + 0.8 * uHeat), uOpacity);
      }
    `,
    transparent: true,
  })
}
