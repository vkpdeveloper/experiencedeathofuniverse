import { AdditiveBlending, Color, type Data3DTexture, ShaderMaterial, Vector3 } from 'three'

// Shaders for the evaporating bodies. All of them include three's log-depth
// chunks because the shared Stage uses a logarithmic depth buffer, so glows and
// particles are hidden correctly behind the bodies.

// Ashima Arts 3D simplex noise (MIT, Ian McEwan / Stefan Gustavson).
const NOISE = /* glsl */ `
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
float fbm(vec3 p) {
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 5; i++) {
    sum += amp * snoise(p);
    p *= 2.03;
    amp *= 0.5;
  }
  return sum;
}
// Distance to the nearest of a jittered grid of crater centres (cellular noise).
vec2 craterField(vec3 p) {
  vec3 cell = floor(p);
  float best = 9.0;
  float size = 0.0;
  for (int x = -1; x <= 1; x++)
  for (int y = -1; y <= 1; y++)
  for (int z = -1; z <= 1; z++) {
    vec3 c = cell + vec3(float(x), float(y), float(z));
    vec3 h = fract(sin(vec3(dot(c, vec3(127.1, 311.7, 74.7)), dot(c, vec3(269.5, 183.3, 246.1)), dot(c, vec3(113.5, 271.9, 124.6)))) * 43758.5453);
    float d = length(p - c - h);
    // Only some cells hold a crater, of varied size.
    if (fract(h.z * 17.3) < 0.55) continue;
    float r = 0.18 + 0.42 * fract(h.x * 7.13 + h.y * 3.7);
    if (d / r < best) { best = d / r; size = r; }
  }
  return vec2(best, size);
}
// Nearest points of a jittered grid: x = distance to the nearest, y = how far
// from the wall between the two nearest cells (0 on the wall), zw = random
// numbers of the nearest cell.
vec4 cells(vec3 p) {
  vec3 cell = floor(p);
  float f1 = 9.0;
  float f2 = 9.0;
  vec2 id = vec2(0.0);
  for (int x = -1; x <= 1; x++)
  for (int y = -1; y <= 1; y++)
  for (int z = -1; z <= 1; z++) {
    vec3 c = cell + vec3(float(x), float(y), float(z));
    vec3 h = fract(sin(vec3(dot(c, vec3(127.1, 311.7, 74.7)), dot(c, vec3(269.5, 183.3, 246.1)), dot(c, vec3(113.5, 271.9, 124.6)))) * 43758.5453);
    float d = length(p - c - h);
    if (d < f1) { f2 = f1; f1 = d; id = fract(h.xy * 13.7 + h.z); }
    else if (d < f2) { f2 = d; }
  }
  return vec4(f1, f2 - f1, id);
}
`

export type BodyKind = 'black-hole' | 'neutron-star' | 'white-dwarf' | 'moon' | 'helmet' | 'metal'
const KINDS: Record<BodyKind, number> = {
  'black-hole': 0,
  'neutron-star': 1,
  'white-dwarf': 2,
  moon: 3,
  helmet: 4,
  metal: 5,
}

/**
 * A solid body that glows from its own surface. `uEmber` is the curvature glow
 * (shown as a dim ember), `uThermal` ordinary heat glow (the young white
 * dwarf), `uKey` a faint light so shapes read, `uBack` light from a glowing
 * neighbour (the Moon behind the helmet), `uStress` how far the body has
 * cracked open (0..1).
 *
 * The denser a body, the more power it makes (P ~ M rho^1.5), so each one
 * glows differently: the neutron star's whole surface shines, the white dwarf
 * glows from inside its crystal, the Moon and the helmet barely at all.
 */
export function createBodyMaterial(kind: BodyKind, seed: number) {
  return new ShaderMaterial({
    defines: { KIND: KINDS[kind] },
    uniforms: {
      uEmber: { value: new Color(0, 0, 0) },
      uThermal: { value: new Color(0, 0, 0) },
      uKeyDir: { value: new Vector3(0.4, 0.6, 0.7).normalize() },
      uKey: { value: 0.3 },
      uBackDir: { value: new Vector3(0, 0, -1) },
      uBack: { value: new Color(0, 0, 0) },
      uStress: { value: 0 },
      uSeed: { value: seed % 97 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vObj;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vObj = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vView = cameraPosition - wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uEmber;
      uniform vec3 uThermal;
      uniform vec3 uKeyDir;
      uniform float uKey;
      uniform vec3 uBackDir;
      uniform vec3 uBack;
      uniform float uStress;
      uniform float uSeed;
      varying vec3 vObj;
      varying vec3 vNormal;
      varying vec3 vView;
      ${NOISE}
      void main() {
        #include <logdepthbuf_fragment>
        vec3 n = normalize(vNormal);
        vec3 v = normalize(vView);
        vec3 p = normalize(vObj);
        float ndv = max(dot(n, v), 0.0);
        float fres = pow(1.0 - ndv, 3.0);
        vec3 albedo = vec3(0.2);
        float emissivity = 1.0;
        float shine = 0.0;
        float gloss = 20.0;
        vec3 shineTint = vec3(1.0);
        vec3 reflection = vec3(0.0);
        // Own glow: emit across the surface, plus limb where the glowing layer is seen edge-on.
        vec3 emit = vec3(0.0);
        float inner = 0.05;
        float limb = 0.3;
        #if KIND == 0
          // Event horizon: perfectly black.
          gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
          return;
        #elif KIND == 1
          // Neutron star: an iron crust smoother than any mirror. Particles made
          // inside are absorbed and re-emitted by the surface (Falcke+ 2025), so
          // the whole disc glows; its gravity bends light enough to show part of
          // the far side, which flattens the limb.
          float g = fbm(p * 4.0 + uSeed);
          // Starquakes: as it shrinks, the crust breaks along ragged faults,
          // a few at first, and the hotter layer below shows through.
          vec3 warp = vec3(snoise(p * 4.0 + uSeed), snoise(p * 4.0 - uSeed), snoise(p * 4.0 + 31.0)) * 0.16;
          vec4 plate = cells(p * 2.3 + warp + uSeed);
          float reveal = smoothstep(0.0, 0.2, uStress - 0.25 - 0.75 * (0.5 + 0.5 * snoise(p * 2.1 + uSeed)));
          float crack = (1.0 - smoothstep(0.0, 0.014, plate.y)) * reveal;
          albedo = vec3(0.16, 0.155, 0.15) * (0.85 + 0.3 * g);
          shine = 0.6;
          gloss = 90.0;
          emit = uEmber * (0.3 + 0.1 * g + 0.06 * plate.z * reveal) + (uEmber + vec3(0.1, 0.2, 0.4) * length(uEmber)) * 2.2 * crack;
          limb = 0.2;
          inner = 0.0;
        #elif KIND == 2
          // White dwarf, cooled to a black dwarf: one crystal of carbon and
          // oxygen the size of the Earth. Its glow is seen through the facets,
          // brightest looking straight in, with light leaking along the grain.
          vec4 facet = cells(p * 15.0 + uSeed);
          float g = fbm(p * 3.0 + uSeed);
          vec3 tilt = vec3(facet.z, facet.w, fract(facet.z * 7.3 + facet.w * 3.1)) - 0.5;
          n = normalize(n + 0.45 * tilt);
          albedo = vec3(0.15, 0.165, 0.2) * (0.6 + 0.8 * facet.w) * (0.8 + 0.4 * g);
          shine = 1.6;
          gloss = 110.0;
          shineTint = vec3(0.8, 0.9, 1.0);
          float grain = 1.0 - smoothstep(0.0, 0.05, facet.y);
          // The glow sits below the surface: sampled a little way in along
          // the line of sight, so it shifts behind the facets as the view turns.
          float fire = smoothstep(-0.35, 0.55, fbm((p - v * 0.3) * 2.4 - uSeed));
          // When it turns unstable, fractures of light spread through it.
          vec4 fault = cells(p * 2.2 - uSeed);
          float reveal = smoothstep(0.0, 0.3, uStress * 1.5 - (0.5 + 0.5 * snoise(p * 1.1 - uSeed)));
          float crack = (1.0 - smoothstep(0.0, 0.035, fault.y)) * reveal;
          emit = uEmber * ((0.015 + 0.8 * pow(ndv, 2.6) * (0.4 + 0.6 * fire)) * (0.55 + 0.9 * facet.z) + 0.1 * grain * ndv + 3.0 * crack);
          limb = 0.12;
          inner = 0.0;
        #elif KIND == 3
          // The Moon: bright highlands, dark basalt seas, craters.
          float seas = smoothstep(0.05, 0.3, fbm(p * 1.4 + uSeed));
          float grain = fbm(p * 18.0);
          vec2 c1 = craterField(p * 5.0 + uSeed);
          vec2 c2 = craterField(p * 13.0 - uSeed);
          float bowl = smoothstep(1.0, 0.55, c1.x) * 0.35 + smoothstep(1.0, 0.6, c2.x) * 0.25;
          float rim = smoothstep(0.75, 0.95, c1.x) * smoothstep(1.15, 0.95, c1.x) * 0.5
                    + smoothstep(0.8, 0.95, c2.x) * smoothstep(1.1, 0.95, c2.x) * 0.3;
          vec3 highland = vec3(0.24, 0.235, 0.225);
          vec3 sea = vec3(0.095, 0.095, 0.1);
          albedo = mix(highland, sea, seas) * (0.85 + 0.25 * grain) * (1.0 - bowl * 0.5 + rim * 0.6);
          // Darker ground radiates better (Kirchhoff), so the seas glow brighter.
          emissivity = 0.55 + 1.6 * (0.25 - albedo.g);
          inner = 0.035;
          limb = 0.22;
        #elif KIND == 4
          // Helmet: white hard shell with a gold-coated visor facing +z.
          // A wide oval visor wrapping round the front.
          vec2 q = vec2(atan(p.x, p.z) / 1.25, (p.y - 0.02) / 0.6);
          float d = length(q);
          float front = smoothstep(-0.25, 0.1, p.z);
          float visor = (1.0 - smoothstep(0.97, 1.0, d)) * front;
          float rim = (smoothstep(0.97, 1.0, d) - smoothstep(1.08, 1.12, d)) * front;
          float seam = 1.0 - 0.3 * (1.0 - smoothstep(0.0, 0.012, abs(p.x))) * (1.0 - front);
          albedo = mix(vec3(0.62, 0.62, 0.6) * seam, vec3(0.05, 0.035, 0.012), visor);
          albedo = mix(albedo, vec3(0.3), rim);
          shine = mix(0.06, 0.5, visor) + rim * 0.5;
          gloss = mix(10.0, 90.0, visor);
          shineTint = mix(vec3(1.0), vec3(1.0, 0.74, 0.36), visor);
          emissivity = mix(0.4, 0.1, visor);
          // Gold coating: a soft reflection of the sky, warmer where it faces the glowing Moon.
          vec3 refl = reflect(-v, n);
          float skyGrad = 0.04 + 0.1 * smoothstep(-0.3, 0.9, refl.y);
          float moonSpot = smoothstep(0.55, 0.95, dot(refl, uBackDir));
          reflection = visor * (vec3(1.0, 0.72, 0.32) * skyGrad * uKey + uBack * moonSpot * vec3(1.0, 0.8, 0.5) * 1.5);
        #else
          // Metal ring.
          albedo = vec3(0.42, 0.42, 0.44);
          shine = 0.8;
          gloss = 50.0;
          emissivity = 0.2;
        #endif
        float key = max(dot(n, uKeyDir), 0.0);
        vec3 h = normalize(uKeyDir + v);
        float spec = pow(max(dot(n, h), 0.0), gloss) * shine;
        vec3 col = albedo * (vec3(0.82, 0.88, 1.0) * uKey * key + 0.012);
        col += shineTint * spec * uKey + reflection;
        // Light from a glowing neighbour, wrapping round the edge.
        float back = max(dot(n, uBackDir) + 0.25, 0.0) / 1.25;
        col += uBack * back * (albedo + 0.15 * shine * shineTint);
        col += uEmber * emissivity * (inner + limb * fres) + emit;
        // Thermal glow with mild limb darkening.
        col += uThermal * (0.55 + 0.45 * ndv);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })
}

/**
 * Camera-facing glow around a body. Radii are in units of the body's outline
 * on screen (`uLimb` corrects for perspective, so 1 is exactly its edge).
 * Three layers: a razor-thin `uEdge` at the outline (a black hole's photon
 * ring: its glow is made at 1.15-1.25 horizon radii, Wondrak+ 2023, and
 * strong lensing piles that light up at the shadow's edge), a `uCore` hugging
 * the body, and a wide `uHaze`. The haze drifts outward in uneven wisps.
 */
export function createGlowMaterial(noise: Data3DTexture) {
  return new ShaderMaterial({
    uniforms: {
      uNoise: { value: noise },
      uColor: { value: new Color(1, 0.4, 0.1) },
      uRadius: { value: 1 },
      uLimb: { value: 1 },
      uExtent: { value: 6 },
      uEdge: { value: 0 },
      uEdgeWidth: { value: 0.015 },
      uCore: { value: 0.6 },
      uFalloff: { value: 0.35 },
      uHaze: { value: 0.12 },
      uWisps: { value: 0.6 },
      uFlow: { value: 0.05 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      uniform float uRadius;
      uniform float uExtent;
      varying vec2 vR;
      void main() {
        vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vec2 corner = position.xy * 2.0;
        mv.xy += corner * uRadius * uExtent;
        vR = corner * uExtent;
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp sampler3D;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform sampler3D uNoise;
      uniform vec3 uColor;
      uniform float uLimb;
      uniform float uExtent;
      uniform float uEdge;
      uniform float uEdgeWidth;
      uniform float uCore;
      uniform float uFalloff;
      uniform float uHaze;
      uniform float uWisps;
      uniform float uFlow;
      uniform float uTime;
      varying vec2 vR;
      void main() {
        #include <logdepthbuf_fragment>
        float r = length(vR) / uLimb;
        float out_ = max(r - 1.0, 0.0);
        float haze = uCore * exp(-out_ / uFalloff) + uHaze * exp(-out_ / (uFalloff * 6.0));
        // Wisps drifting outward. Two copies of the noise slide out and
        // cross-fade, so the pattern flows for ever without stretching. It
        // is sampled across the screen, never around the circle, so it has
        // no spokes or petals.
        vec2 dir = vR / max(length(vR), 1e-4);
        float ph = fract(uTime * uFlow);
        float a = texture(uNoise, vec3(vR * 0.33 - dir * ph * 0.5, 0.21 + uTime * 0.004)).r;
        float b = texture(uNoise, vec3(vR * 0.33 - dir * fract(ph + 0.5) * 0.5 + 0.37, 0.67 + uTime * 0.004)).r;
        float wisp = smoothstep(0.3, 0.72, mix(b, a, 1.0 - abs(2.0 * ph - 1.0)));
        haze *= mix(1.0, 0.3 + 1.5 * wisp, uWisps);
        float g = haze + uEdge * exp(-out_ / uEdgeWidth) * step(1.0, r);
        g *= 1.0 - smoothstep(uExtent * 0.7, uExtent, r * uLimb);
        gl_FragColor = vec4(uColor * g, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

/**
 * The flash of a final burst: a point of light with the wide skirts of glare,
 * and the thin shell of its blast wave seen edge-on as a widening ring.
 * `uAge` runs 0..1 over the burst; the quad's half-width is `uReach`.
 */
export function createFlashMaterial() {
  return new ShaderMaterial({
    uniforms: {
      uColor: { value: new Color(1, 1, 1) },
      uReach: { value: 10 },
      uAge: { value: -1 },
      uFlash: { value: 2 },
      uRing: { value: 0.5 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      uniform float uReach;
      varying vec2 vR;
      void main() {
        vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vR = position.xy * 2.0;
        mv.xy += vR * uReach;
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uColor;
      uniform float uAge;
      uniform float uFlash;
      uniform float uRing;
      varying vec2 vR;
      void main() {
        #include <logdepthbuf_fragment>
        float r = length(vR);
        float t = clamp(uAge, 0.0, 1.0);
        float glare = uFlash * exp(-t * 14.0) * 0.004 / (r * r + 0.0006);
        // The blast wave coasts outward and thins as it spreads.
        float front = 0.92 * (1.0 - pow(1.0 - t, 2.5));
        float width = 0.006 + 0.03 * t;
        float d = (r - front) / width;
        float ring = uRing * pow(1.0 - t, 2.0) * exp(-d * d) / (1.0 + 6.0 * front);
        float inside = uRing * 0.12 * pow(1.0 - t, 3.0) * (1.0 - smoothstep(front * 0.4, front, r));
        float g = (glare + ring + inside) * (1.0 - smoothstep(0.8, 1.0, r));
        gl_FragColor = vec4(uColor * g, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

/**
 * Particles created by curved space, streaming off a body. Motion uses clock
 * time (decorative); how many and how bright come from the timeline.
 * Particles marked `inward` fall back in (a black hole swallows part of what
 * it makes).
 */
export function createShedMaterial() {
  return new ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uRadius: { value: 1 },
      uSpawn: { value: 1.02 },
      uReach: { value: 3 },
      uRate: { value: 0.08 },
      uEase: { value: 1.3 },
      uDensity: { value: 1 },
      uShadow: { value: 0 },
      uColor: { value: new Color(1, 0.4, 0.1) },
      uSize: { value: 0.025 },
      uViewportHeight: { value: 1000 },
      uPixelRatio: { value: 1 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec3 dir;
      attribute float seed;
      attribute float inward;
      uniform float uTime;
      uniform float uRadius;
      uniform float uSpawn;
      uniform float uReach;
      uniform float uRate;
      // Below 1 the particles lift off quickly and slow (dust); above 1 they speed up as they go (a wind).
      uniform float uEase;
      uniform float uDensity;
      // 1 for a black hole: nothing in front of its shadow can be seen, because
      // light from there is bent away from us.
      uniform float uShadow;
      uniform float uSize;
      uniform float uViewportHeight;
      // Minimum sizes are in CSS pixels, so phones (dpr 3) see the same particles.
      uniform float uPixelRatio;
      varying float vAlpha;
      void main() {
        float speed = 0.6 + 0.8 * fract(seed * 13.7);
        float phase = fract(seed + uTime * uRate * speed);
        float r;
        float a;
        if (inward > 0.5) {
          r = mix(uSpawn, 1.0, phase);
          a = smoothstep(0.0, 0.15, phase) * (1.0 - phase);
        } else {
          r = uSpawn + pow(phase, uEase) * uReach;
          a = smoothstep(0.0, 0.08, phase) * pow(1.0 - phase, 2.0);
        }
        // Thin the stream when emission is weak.
        a *= step(fract(seed * 91.7), uDensity);
        vec4 mv = modelViewMatrix * vec4(dir * r * uRadius, 1.0);
        vec3 fromCentre = mv.xyz - modelViewMatrix[3].xyz;
        a *= 1.0 - uShadow * step(0.0, fromCentre.z) * (1.0 - smoothstep(1.0, 1.12, length(fromCentre.xy) / uRadius));
        gl_Position = projectionMatrix * mv;
        float px = uSize * uRadius * projectionMatrix[1][1] * uViewportHeight * 0.5 / max(-mv.z, 1e-6);
        float dim = clamp(px / (1.5 * uPixelRatio), 0.0, 1.0);
        gl_PointSize = clamp(px, 1.5 * uPixelRatio, 24.0 * uPixelRatio);
        vAlpha = a * dim * dim;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uColor;
      varying float vAlpha;
      void main() {
        #include <logdepthbuf_fragment>
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0) discard;
        gl_FragColor = vec4(uColor * vAlpha * exp(-r2 * 4.0), 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

/** Expanding shell of debris for a final burst; `uAge` runs 0..1 over the burst. */
export function createBurstMaterial() {
  return new ShaderMaterial({
    uniforms: {
      uAge: { value: -1 },
      uStart: { value: 0.3 },
      uReach: { value: 12 },
      uColor: { value: new Color(1, 1, 1) },
      uBrightness: { value: 2 },
      uSize: { value: 0.05 },
      uViewportHeight: { value: 1000 },
      uPixelRatio: { value: 1 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec3 dir;
      attribute float speed;
      uniform float uAge;
      uniform float uStart;
      uniform float uReach;
      uniform float uSize;
      uniform float uViewportHeight;
      // Minimum sizes are in CSS pixels, so phones (dpr 3) see the same particles.
      uniform float uPixelRatio;
      varying float vAlpha;
      void main() {
        float t = clamp(uAge, 0.0, 1.0);
        // Fast at first, coasting later.
        float travel = 1.0 - pow(1.0 - t, 2.5);
        vec4 mv = modelViewMatrix * vec4(dir * (uStart + speed * travel * uReach), 1.0);
        gl_Position = projectionMatrix * mv;
        float px = uSize * projectionMatrix[1][1] * uViewportHeight * 0.5 / max(-mv.z, 1e-6);
        gl_PointSize = clamp(px, 1.5 * uPixelRatio, 5.0 * uPixelRatio);
        vAlpha = (uAge < 0.0 || uAge > 1.0) ? 0.0 : pow(1.0 - t, 1.6) * clamp(px / (1.5 * uPixelRatio), 0.3, 1.0);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uColor;
      uniform float uBrightness;
      varying float vAlpha;
      void main() {
        #include <logdepthbuf_fragment>
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0 || vAlpha <= 0.0) discard;
        gl_FragColor = vec4(uColor * uBrightness * vAlpha * exp(-r2 * 4.0), 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}
