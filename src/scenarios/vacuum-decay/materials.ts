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
      /** Extra size for galaxies hundreds of Mpc away, so the far web still reads. */
      uFarBoost: { value: 0 },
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
      uniform float uFarBoost;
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
        float worldSize = gSize * uSizeScale * (1.0 + uFarBoost * smoothstep(20.0, 700.0, dist));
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
 * The wall, drawn so the eye can find it: a black disc with a hair-thin cold
 * rim, and just inside the rim a veil of fine streaks falling inward and
 * reddening as they go, where the swept space has begun to collapse.
 * What a real Higgs wall would radiate has never been calculated, and nothing
 * can be seen ahead of it, so this is a guide for the eye, not a prediction.
 *
 * Everything is a function of the view ray's impact parameter b (its closest
 * approach to the bubble's centre, in radii): 1 at the rim, 0 dead centre.
 * The mesh is a slightly oversized sphere that only supplies the pixels.
 */
export function createWallMaterial(bubble: BubbleUniforms) {
  return new ShaderMaterial({
    uniforms: {
      uSeen: bubble.uSeen,
      uIntensity: { value: 1 },
      uPhase: { value: 0 },
      /** Bubble radius in world units (the mesh is drawn a little larger). */
      uRadius: { value: 1 },
      /** Width of the rim line and of the veil behind it, in radii. */
      uRim: { value: 0.004 },
      uVeil: { value: 0.07 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vView;
      varying vec3 vCentre;
      void main() {
        // View space is camera-relative, so it stays exact at any scale.
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vView = mv.xyz;
        vCentre = modelViewMatrix[3].xyz;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uSeen;
      uniform float uIntensity;
      uniform float uPhase;
      uniform float uRadius;
      uniform float uRim;
      uniform float uVeil;
      varying vec3 vView;
      varying vec3 vCentre;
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
        vec3 rd = normalize(vView);
        vec3 centre = vCentre;
        // A cross product, not r^2 - (r.d)^2: that cancels badly from far away.
        float b = length(cross(centre, rd)) / uRadius;
        float depth = 1.0 - b; // 0 at the rim, growing inward
        // Never thinner than a pixel and a half, or the rim crawls.
        float rimWidth = max(uRim, 1.5 * fwidth(b));
        float rim = depth < 0.0 ? exp(depth / (0.4 * rimWidth)) : exp(-depth / rimWidth);

        // Where around the rim this ray passes, turned back into world axes
        // so the streaks stay put when the camera orbits.
        vec3 around = normalize(dot(centre, rd) * rd - centre) * mat3(viewMatrix);
        // The veil hangs deeper in some places than others, in long tendrils.
        float reach = 0.35 + 1.5 * wallNoise(around * 3.2 + vec3(uPhase * 0.012));
        float fall = depth / (uVeil * reach);
        // Fine across the rim, slow along the fall: streaks, not blotches.
        float coarse = wallNoise(around * 17.0 + vec3(fall * 0.22 - uPhase * 0.035));
        float fine = wallNoise(around * 61.0 - vec3(fall * 0.5 - uPhase * 0.08));
        float streaks = coarse * 0.55 + fine * 0.45;
        streaks *= streaks * streaks * 2.2;
        float veil = step(0.0, depth) * exp(-fall) * (0.1 + 2.0 * streaks);
        // The rim itself wavers slowly along its length.
        float seam = 0.7 + 0.6 * wallNoise(around * 5.0 + vec3(uPhase * 0.03));

        // Cold at the rim; violet, then a dying red, as it falls in.
        vec3 cold = vec3(0.62, 0.76, 1.0);
        vec3 violet = vec3(0.34, 0.2, 0.85);
        vec3 red = vec3(0.5, 0.05, 0.12);
        vec3 fallen = mix(mix(cold, violet, smoothstep(0.0, 0.7, fall)), red, smoothstep(0.6, 2.4, fall));
        vec3 col = cold * rim * seam * 2.2 + fallen * veil * 0.5;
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
