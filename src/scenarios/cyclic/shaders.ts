import { AdditiveBlending, Color, DoubleSide, ShaderMaterial, Vector2 } from 'three'

// Shared height field for a brane (one 3D universe drawn as a 2D sheet).
// Coordinates are display units in the sheet's plane (x, z); y is the hidden
// fifth dimension. Large wrinkles stand for curvature and lumps; fine ripples
// are the quantum jitters frozen in just before the collision.
const NOISE = /* glsl */ `
  uniform float uWrinkle;
  uniform float uWrinkleScale;
  uniform float uRipple;
  uniform float uRippleScale;
  uniform vec2 uSeedOff;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash12(i);
    float b = hash12(i + vec2(1.0, 0.0));
    float c = hash12(i + vec2(0.0, 1.0));
    float d = hash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 2.0 - 1.0;
  }
  float fbm(vec2 p) {
    float s = 0.0;
    float a = 0.55;
    for (int i = 0; i < 4; i++) {
      s += a * vnoise(p);
      p = p * 2.03 + vec2(17.1, 9.2);
      a *= 0.5;
    }
    return s;
  }
  float rippleField(vec2 xz) {
    return fbm(xz / uRippleScale * 0.07 + uSeedOff * 1.7 + 40.0);
  }
  float braneHeight(vec2 xz) {
    float w = uWrinkle * fbm(xz / uWrinkleScale * 0.011 + uSeedOff);
    return w + uRipple * rippleField(xz);
  }
`

/** Edge of the visible sheet: fades out so space reads as unbounded. */
const SHEET_FADE: [number, number] = [70, 235]

export type BraneUniforms = {
  uY: { value: number }
  uZoom: { value: number }
  uWrinkle: { value: number }
  uWrinkleScale: { value: number }
  uRipple: { value: number }
  uRippleScale: { value: number }
  uSeedOff: { value: Vector2 }
  uOpacity: { value: number }
  uCold: { value: Color }
  uGlow: { value: number }
  uGlowColor: { value: Color }
  uMottle: { value: number }
  uCharge: { value: number }
  uRippleShow: { value: number }
  uDrift: { value: number }
}

/** A brane: a cold sheet with a comoving grid, or a glowing sheet of hot plasma. */
export function createBraneMaterial(cold: Color) {
  const uniforms: BraneUniforms = {
    uY: { value: 0 },
    uZoom: { value: 0 },
    uWrinkle: { value: 0 },
    uWrinkleScale: { value: 1 },
    uRipple: { value: 0 },
    uRippleScale: { value: 1 },
    uSeedOff: { value: new Vector2() },
    uOpacity: { value: 1 },
    uCold: { value: cold },
    uGlow: { value: 0 },
    uGlowColor: { value: new Color(1, 1, 1) },
    uMottle: { value: 0.4 },
    uCharge: { value: 0 },
    uRippleShow: { value: 0 },
    uDrift: { value: 0 },
  }
  const material = new ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      uniform float uY;
      ${NOISE}
      varying vec2 vXz;
      varying float vSlope;
      varying float vFacing;
      void main() {
        vec2 xz = position.xz;
        float h = braneHeight(xz);
        // Finite-difference slope, used to shade the folds.
        float hx = braneHeight(xz + vec2(1.5, 0.0));
        float hz = braneHeight(xz + vec2(0.0, 1.5));
        vSlope = length(vec2(hx - h, hz - h)) / 1.5;
        vec3 normal = normalize(vec3(h - hx, 1.5, h - hz));
        vec3 world = vec3(xz.x, uY + h, xz.y);
        vFacing = abs(dot(normal, normalize(cameraPosition - world)));
        vXz = xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uZoom;
      uniform float uOpacity;
      uniform vec3 uCold;
      uniform float uGlow;
      uniform vec3 uGlowColor;
      uniform float uMottle;
      uniform float uCharge;
      uniform float uRippleShow;
      uniform float uDrift;
      ${NOISE}
      varying vec2 vXz;
      varying float vSlope;
      varying float vFacing;

      // Anti-aliased grid lines with spacing s; dense far-away lines fade out.
      float grid(vec2 p, float s) {
        vec2 q = p / s;
        vec2 fw = fwidth(q);
        vec2 g = abs(fract(q - 0.5) - 0.5) / max(fw, 1e-5);
        float line = 1.0 - min(min(g.x, g.y), 1.0);
        return line * (1.0 - smoothstep(0.08, 0.35, max(fw.x, fw.y)));
      }

      void main() {
        float r = length(vXz);
        float edge = 1.0 - smoothstep(${SHEET_FADE[0].toFixed(1)}, ${SHEET_FADE[1].toFixed(1)}, r);

        // Endless zoom: three grid levels a factor 4 apart. Expansion pushes
        // lines outward; finer lines fade in so the grid never runs out.
        float f = fract(uZoom);
        float base = 16.0 * pow(4.0, f);
        float lines = max(max(grid(vXz, base * 4.0) * (1.0 - f), grid(vXz, base)), grid(vXz, base * 0.25) * f * 0.7);
        // Lines seen at a grazing angle alias into bright dashes; let them go.
        lines *= smoothstep(0.1, 0.4, vFacing);

        // A faint, silky membrane: soft large-scale brightness variations plus
        // the comoving grid that shows space stretching and shrinking.
        // The silk drifts slowly with progress so the membrane is never still.
        vec2 q = vXz * 0.018 + uSeedOff * 0.3 + uDrift * vec2(0.6, 0.35);
        // The second pattern slides against the first, so the membrane seems to flow.
        vec2 warp = vec2(fbm(q * 1.7 + 11.3 - uDrift * 0.2), fbm(q * 1.7 - 7.9 + uDrift * 0.15));
        float silk = 0.7 + 0.6 * fbm(q + 0.4 * warp);
        // Fine bright creases where the membrane folds, like light through rippled
        // glass. They fade as the squeeze irons the folds out.
        float veins = pow(clamp(1.0 - abs(fbm(q * 3.3 + 1.1 * warp + 3.0)) * 2.4, 0.0, 1.0), 3.0);
        float coldFade = 1.0 - smoothstep(0.02, 0.2, uGlow);
        float centre = 1.0 + 0.8 * exp(-r * r / 9000.0);
        float slope = 0.22 * min(vSlope, 1.0) * smoothstep(0.05, 0.3, vFacing);
        // Where a fold is seen edge-on, the ray crosses several layers of the
        // additive sheet; dim those so crests do not flare.
        float grazing = mix(0.25, 1.0, smoothstep(0.0, 0.3, vFacing));
        // The frozen ripples show as a bright mottle: the same pattern becomes
        // the hot spots after the collision, and then the new galaxies.
        float seeds = uRippleShow * 0.16 * max(rippleField(vXz) * 2.2, 0.0);
        // As the branes speed toward each other their energy grows: the
        // sheets whiten (a visual cue, not a literal glow). Once they overlap
        // each one dims so the pair stays readable rather than a white wall.
        vec3 tone = mix(uCold, vec3(0.75, 0.82, 1.0), 0.5 * uCharge);
        vec3 cold = tone * (0.08 * silk * centre + 0.2 * veins * silk * centre * (0.2 + 0.8 * clamp(uWrinkle / 12.0, 0.0, 1.0)) + 0.05 * lines + slope + seeds) * (1.0 - 0.35 * uCharge) * coldFade * grazing;

        // The fireball seethes: bright cells that churn over the frozen ripple pattern.
        float boil = fbm(vXz * 0.05 + uSeedOff + uDrift * vec2(9.0, 6.0) + 0.6 * warp);
        float cells = pow(clamp(1.0 - abs(boil) * 2.0, 0.0, 1.0), 2.0);
        float mottle = 1.0 + uMottle * rippleField(vXz) * 1.8;
        vec3 hot = uGlowColor * uGlow * 0.3 * max(mottle, 0.0) * (0.7 + 0.75 * cells + 0.35 * boil);

        gl_FragColor = vec4((cold + hot) * edge * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
  })
  return { material, uniforms }
}

export type DotUniforms = {
  uY: { value: number }
  uScale: { value: number }
  uShift: { value: Vector2 }
  uBright: { value: number }
  uHomeBright: { value: number }
  uTint: { value: Color }
  uViewportHeight: { value: number }
  uPixelRatio: { value: number }
  uWrinkle: { value: number }
  uWrinkleScale: { value: number }
  uRipple: { value: number }
  uRippleScale: { value: number }
  uSeedOff: { value: Vector2 }
  uOpacity: { value: number }
}

/** Galaxies riding on our brane, at comoving positions stretched by expansion. */
export function createDotMaterial(webRadius: number) {
  const uniforms: DotUniforms = {
    uY: { value: 0 },
    uScale: { value: 1 },
    uShift: { value: new Vector2() },
    uBright: { value: 1 },
    uHomeBright: { value: 1 },
    uTint: { value: new Color(1, 1, 1) },
    uViewportHeight: { value: 1000 },
    uPixelRatio: { value: 1 },
    uWrinkle: { value: 0 },
    uWrinkleScale: { value: 1 },
    uRipple: { value: 0 },
    uRippleScale: { value: 1 },
    uSeedOff: { value: new Vector2() },
    uOpacity: { value: 1 },
  }
  const material = new ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec2 comoving;
      attribute float size;
      attribute float bright;
      attribute float home;
      uniform float uY;
      uniform float uScale;
      uniform vec2 uShift;
      uniform float uBright;
      uniform float uHomeBright;
      uniform float uViewportHeight;
      uniform float uPixelRatio;
      ${NOISE}
      varying float vLight;
      void main() {
        // Each cycle gets a fresh arrangement: wrap the web around a torus.
        float R = ${webRadius.toFixed(1)};
        vec2 c = home > 0.5 ? vec2(0.0) : mod(comoving + uShift + R, 2.0 * R) - R;
        vec2 xz = c * uScale;
        vec4 mv = modelViewMatrix * vec4(xz.x, uY + braneHeight(xz) + 0.4, xz.y, 1.0);
        gl_Position = projectionMatrix * mv;
        float px = size * projectionMatrix[1][1] * uViewportHeight * 0.5 / max(-mv.z, 1e-4);
        // 1.5 CSS pixels, so galaxies look the same on 1x and 3x screens.
        float minPx = 1.5 * uPixelRatio;
        float flux = clamp(px / minPx, 0.0, 1.0);
        gl_PointSize = max(px, minPx);
        float edge = 1.0 - smoothstep(${SHEET_FADE[0].toFixed(1)}, ${SHEET_FADE[1].toFixed(1)}, length(xz));
        vLight = bright * flux * edge * mix(uBright, uHomeBright, home);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTint;
      uniform float uOpacity;
      varying float vLight;
      void main() {
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0) discard;
        float core = exp(-r2 * 6.0) + 0.15 * exp(-r2 * 1.5);
        gl_FragColor = vec4(uTint * core * vLight * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
  return { material, uniforms }
}

/**
 * The engine's soft star shader with a colour multiplier, so a galaxy's light
 * can redden as its stars age or brighten as new ones form.
 */
export function createTintedStarMaterial() {
  return new ShaderMaterial({
    uniforms: {
      uOpacity: { value: 1 },
      uSizeScale: { value: 1 },
      uMinPixels: { value: 1.2 },
      uViewportHeight: { value: 1000 },
      uPixelRatio: { value: 1 },
      uTint: { value: new Color(1, 1, 1) },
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
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float px = size * uSizeScale * projectionMatrix[1][1] * uViewportHeight * 0.5 / -mv.z;
        float minPx = uMinPixels * uPixelRatio;
        vDim = clamp(px / minPx, 0.0, 1.0);
        vDim *= vDim;
        gl_PointSize = max(px, minPx);
        vColor = color;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      uniform vec3 uTint;
      varying vec3 vColor;
      varying float vDim;
      void main() {
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0) discard;
        float core = exp(-r2 * 7.0);
        float halo = 0.12 * exp(-r2 * 2.0);
        gl_FragColor = vec4(vColor * uTint * (core + halo) * vDim * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}
