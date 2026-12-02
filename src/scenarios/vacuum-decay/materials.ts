import { AdditiveBlending, Color, ShaderMaterial, Vector3 } from 'three'
import { ATLAS_GRID, createGalaxyAtlas } from '../../engine/universe/galaxyAtlas'

// Shaders for this ending. Galaxies and stars test themselves against the
// bubble analytically (no depth buffer), so the true-vacuum region can hide
// everything inside it and everything behind it.

/** Uniforms shared by every material that knows about the bubble. */
export function createBubbleUniforms() {
  return {
    /** Bubble centre, world units (Mpc). */
    uBubbleCenter: { value: new Vector3() },
    /** Wall radius, world units. 0 = no bubble yet. */
    uBubbleRadius: { value: 0 },
    /**
     * 0 = god's-eye view: the wall where it truly is "now" (cosmic time).
     * 1 = what Earth (the origin) can see: light from a galaxy shows it
     * swallowed only if |x - centre| + |x| < radius, which never holds before
     * the wall reaches us, because the wall travels with the light.
     */
    uSeen: { value: 0 },
  }
}
export type BubbleUniforms = ReturnType<typeof createBubbleUniforms>

const BUBBLE_GLSL = /* glsl */ `
  uniform vec3 uBubbleCenter;
  uniform float uBubbleRadius;
  uniform float uSeen;
  // 1 = visible, 0 = gone (inside the true vacuum or hidden behind it).
  float vacuumVisibility(vec3 wp) {
    float r = uBubbleRadius;
    if (r <= 0.0) return 1.0;
    float edge = max(r * 0.004, 1e-7);
    float dNow = length(wp - uBubbleCenter);
    float god = smoothstep(r - edge, r + edge, dNow);
    // Nothing gets out of the bubble, so it is black against what lies behind.
    vec3 rd = wp - cameraPosition;
    float L = length(rd);
    rd /= L;
    vec3 oc = cameraPosition - uBubbleCenter;
    float b = dot(oc, rd);
    float h = b * b - (dot(oc, oc) - r * r);
    if (h > 0.0) {
      float t0 = -b - sqrt(h);
      if (t0 > 0.0 && t0 < L) god = 0.0;
    }
    float seen = smoothstep(r - edge, r + edge, dNow + length(wp));
    return mix(god, seen, uSeen);
  }
`

/** Copy of the engine's deep-field shader, plus the bubble test. */
export function createVacuumFieldMaterial(seed: number, bubble: BubbleUniforms) {
  return new ShaderMaterial({
    uniforms: {
      ...bubble,
      uExpansion: { value: 1 },
      uOpacity: { value: 1 },
      uTint: { value: new Color(1, 1, 1) },
      uSizeScale: { value: 1 },
      uFadeDistance: { value: 1600 },
      uViewportHeight: { value: 1000 },
      uPixelRatio: { value: 1 },
      uAtlas: { value: createGalaxyAtlas(seed) },
    },
    vertexShader: /* glsl */ `
      attribute vec3 offset;
      attribute float gSize;
      attribute float rotation;
      attribute float cell;
      attribute float tilt;
      attribute float brightness;
      uniform float uExpansion;
      uniform float uSizeScale;
      uniform float uFadeDistance;
      uniform float uViewportHeight;
      uniform float uPixelRatio;
      varying vec2 vUv;
      varying float vLight;
      ${BUBBLE_GLSL}
      void main() {
        vec3 center = offset * uExpansion;
        vec3 wp = (modelMatrix * vec4(center, 1.0)).xyz;
        float vis = vacuumVisibility(wp);
        vec4 mv = modelViewMatrix * vec4(center, 1.0);
        float dist = length(mv.xyz);
        float worldSize = gSize * uSizeScale;
        float px = worldSize * projectionMatrix[1][1] * uViewportHeight * 0.5 / max(-mv.z, 1e-4);
        // 1.6 CSS pixels, so phones (dpr 2-3) see the same deep field as desktops.
        float minPx = 1.6 * uPixelRatio;
        float flux = clamp(px / minPx, 0.0, 1.0);
        float scale = max(px, minPx) / max(px, 1e-6);
        vec2 corner = position.xy;
        corner.y *= tilt;
        float c = cos(rotation), s = sin(rotation);
        corner = vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y);
        mv.xy += corner * worldSize * scale;
        gl_Position = projectionMatrix * mv;
        if (mv.z > 0.0 || vis < 0.001) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        float gx = mod(cell, ${ATLAS_GRID}.0);
        float gy = floor(cell / ${ATLAS_GRID}.0);
        vUv = (vec2(gx, ${ATLAS_GRID - 1}.0 - gy) + uv) / ${ATLAS_GRID}.0;
        float fade = 1.0 - smoothstep(uFadeDistance * 0.6, uFadeDistance, dist);
        vLight = brightness * pow(flux, 0.4) * fade * vis;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uAtlas;
      uniform float uOpacity;
      uniform vec3 uTint;
      varying vec2 vUv;
      varying float vLight;
      void main() {
        vec3 col = texture2D(uAtlas, vUv).rgb;
        gl_FragColor = vec4(col * uTint * vLight * uOpacity * 1.6, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: AdditiveBlending,
  })
}

/** Copy of the engine's star shader, plus the bubble test. */
export function createVacuumStarMaterial(bubble: BubbleUniforms, { opacity = 1, minPixels = 1.2 } = {}) {
  return new ShaderMaterial({
    uniforms: {
      ...bubble,
      uOpacity: { value: opacity },
      uSizeScale: { value: 1 },
      uMinPixels: { value: minPixels },
      uViewportHeight: { value: 1000 },
      uPixelRatio: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute float size;
      attribute vec3 color;
      uniform float uSizeScale;
      uniform float uMinPixels;
      uniform float uViewportHeight;
      uniform float uPixelRatio;
      varying vec3 vColor;
      varying float vDim;
      ${BUBBLE_GLSL}
      void main() {
        vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
        float vis = vacuumVisibility(wp);
        vec4 mv = viewMatrix * vec4(wp, 1.0);
        gl_Position = projectionMatrix * mv;
        if (vis < 0.001) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        float px = size * uSizeScale * projectionMatrix[1][1] * uViewportHeight * 0.5 / -mv.z;
        float minPx = uMinPixels * uPixelRatio; // CSS pixels
        vDim = clamp(px / minPx, 0.0, 1.0);
        vDim *= vDim * vis;
        gl_PointSize = max(px, minPx);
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
    depthTest: false,
    blending: AdditiveBlending,
  })
}

/**
 * The wall itself, drawn as a faint thin shell so the eye can find it. A thin
 * emitting shell looks brighter where we see it edge-on (path length ~ 1/cos).
 * What a real Higgs wall would radiate has never been calculated, so this is a
 * visual guide, not a prediction.
 */
export function createWallMaterial(bubble: BubbleUniforms) {
  return new ShaderMaterial({
    uniforms: {
      uSeen: bubble.uSeen,
      uIntensity: { value: 1 },
      uPhase: { value: 0 },
      uEdge: { value: 0.7 },
      uShell: { value: 0.006 },
      uEdgePower: { value: 6 },
      uColor: { value: new Color(0.55, 0.62, 1.0) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vWorld;
      varying vec3 vObject;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vObject = position;
        vNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uSeen;
      uniform float uIntensity;
      uniform float uPhase;
      uniform float uEdge;
      uniform float uShell;
      uniform float uEdgePower;
      uniform vec3 uColor;
      varying vec3 vNormal;
      varying vec3 vWorld;
      varying vec3 vObject;
      float wallHash(vec3 p) {
        p = fract(p * vec3(0.1031, 0.1030, 0.0973));
        p += dot(p, p.yxz + 33.33);
        return fract((p.x + p.y) * p.z);
      }
      float wallNoise(vec3 p) {
        vec3 i = floor(p);
        vec3 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(wallHash(i), wallHash(i + vec3(1, 0, 0)), f.x), mix(wallHash(i + vec3(0, 1, 0)), wallHash(i + vec3(1, 1, 0)), f.x), f.y),
          mix(mix(wallHash(i + vec3(0, 0, 1)), wallHash(i + vec3(1, 0, 1)), f.x), mix(wallHash(i + vec3(0, 1, 1)), wallHash(i + vec3(1, 1, 1)), f.x), f.y),
          f.z);
      }
      void main() {
        vec3 v = normalize(cameraPosition - vWorld);
        float mu = abs(dot(normalize(vNormal), v));
        // Limb-brightened thin shell, plus slow travelling bands so the wall
        // visibly moves. Both are a guide for the eye: the real wall is a
        // field gradient about 10^-34 m thick and gives off no light ahead.
        float shell = min(1.0 / max(mu, 0.008), 125.0);
        float edge = pow(1.0 - mu, uEdgePower);
        // The surface crawls: thin bright seams that slide over it and never
        // repeat, so the wall reads as a moving skin rather than a drawn ring.
        vec3 q = vObject * 8.0 + 0.9 * vec3(wallNoise(vObject * 3.0 + uPhase * 0.05), wallNoise(vObject * 3.0 + 7.0 - uPhase * 0.04), wallNoise(vObject * 3.0 + 13.0));
        float n = wallNoise(q + vec3(0.0, uPhase * 0.06, 0.0)) * 0.6 + wallNoise(q * 2.3 - vec3(uPhase * 0.09, 0.0, 0.0)) * 0.4;
        float seams = pow(clamp(1.0 - abs(n - 0.5) * 4.0, 0.0, 1.0), 3.0);
        float skin = 0.6 + 0.6 * n + 0.5 * seams;
        vec3 col = uColor * (uShell * shell * skin * 1.6 + uEdge * edge * (0.7 + 0.5 * n));
        gl_FragColor = vec4(col * uIntensity * (1.0 - uSeen), 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: AdditiveBlending,
  })
}

/** Full-screen black for the cut to Earth and for the moment the wall arrives. */
export function createOverlayMaterial() {
  return new ShaderMaterial({
    uniforms: { uAlpha: { value: 0 } },
    vertexShader: /* glsl */ `
      void main() { gl_Position = vec4(position.xy * 2.0, 0.0, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      uniform float uAlpha;
      void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, uAlpha); }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
  })
}

/**
 * A soft point marking where the bubble is while it is still far smaller than
 * a pixel (a guide for the eye, like the wall glow).
 */
export function createMarkerMaterial() {
  return new ShaderMaterial({
    uniforms: { uAlpha: { value: 0 }, uSize: { value: 10 }, uColor: { value: new Color(0.55, 0.62, 1.0) }, uPixelRatio: { value: 1 } },
    vertexShader: /* glsl */ `
      uniform float uPixelRatio;
      uniform float uSize;
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = uSize * uPixelRatio;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uAlpha;
      uniform vec3 uColor;
      void main() {
        float r = length(gl_PointCoord * 2.0 - 1.0);
        float g = exp(-r * r * 14.0) + 0.25 * exp(-r * r * 3.0);
        gl_FragColor = vec4(uColor * g * uAlpha, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: AdditiveBlending,
  })
}
