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
    // Far away the mesh is too coarse to carry folds, and they would not be seen anyway.
    float reach = 1.0 - smoothstep(260.0, 1100.0, length(xz));
    float w = uWrinkle * fbm(xz / uWrinkleScale * 0.011 + uSeedOff);
    return reach * (w + uRipple * rippleField(xz));
  }
`

/** The sheets have no edge: they fade into the distance over about this far. */
const FOG = 700
/** How much brighter a sheet gets when seen edge-on (its light adds up along the line of sight). */
const GRAZE_MAX = 6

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
  uShimmer: { value: number }
  uIgnite: { value: number }
  uRings: { value: number }
  uDrift: { value: number }
}

/**
 * A brane: a cold, silky membrane with a comoving grid, or a glowing sheet of
 * hot plasma. Made to be seen from the gap between the two, running to the
 * horizon in every direction.
 */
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
    uShimmer: { value: 0 },
    uIgnite: { value: 0 },
    uRings: { value: 0 },
    uDrift: { value: 0 },
  }
  const material = new ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      uniform float uY;
      ${NOISE}
      varying vec3 vWorld;
      varying float vSlope;
      void main() {
        vec2 xz = position.xz;
        float h = braneHeight(xz);
        // Finite-difference slope, used to shade the folds.
        float hx = braneHeight(xz + vec2(1.5, 0.0));
        float hz = braneHeight(xz + vec2(0.0, 1.5));
        vSlope = length(vec2(hx - h, hz - h)) / 1.5;
        vWorld = vec3(xz.x, uY + h, xz.y);
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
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
      uniform float uShimmer;
      uniform float uIgnite;
      uniform float uRings;
      uniform float uDrift;
      ${NOISE}
      varying vec3 vWorld;
      varying float vSlope;

      // Anti-aliased grid lines with spacing s; dense far-away lines fade out.
      float grid(vec2 p, float s) {
        vec2 q = p / s;
        vec2 fw = fwidth(q);
        vec2 g = abs(fract(q - 0.5) - 0.5) / max(fw, 1e-5);
        float line = 1.0 - min(min(g.x, g.y), 1.0);
        return line * (1.0 - smoothstep(0.08, 0.35, max(fw.x, fw.y)));
      }

      vec2 hash22(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.xx + p3.yz) * p3.zy);
      }

      // Sound waves in the plasma: a shell spreads from every seed at the speed
      // of sound, so the sheet looks like a pond in rain.
      float soundRings(vec2 xz) {
        vec2 g = xz / uRippleScale * 0.03 + uSeedOff * 2.3;
        vec2 id = floor(g);
        vec2 f = fract(g);
        float radius = 0.06 + 0.8 * uRings;
        float width = 0.05 + 0.07 * uRings;
        float sum = 0.0;
        for (int j = -1; j <= 1; j++) {
          for (int i = -1; i <= 1; i++) {
            vec2 o = vec2(float(i), float(j));
            float x = (length(f - o - hash22(id + o)) - radius) / width;
            sum += hash12(id + o + 19.0) * exp(-x * x);
          }
        }
        return sum;
      }

      // One octave of sparse sparks, with cells about one unit across.
      float sparkLayer(vec2 p) {
        p = mat2(0.8, -0.6, 0.6, 0.8) * p;
        float n = vnoise(p) + 0.5 * vnoise(p * 2.7 + 5.0);
        return smoothstep(0.45, 1.0, n) * (0.4 + 0.6 * smoothstep(0.8, 1.2, n));
      }

      // The ripples have power on every scale (a nearly scale-invariant
      // spectrum), so however close the sheet comes there are always some just
      // big enough to see. Octaves fade in and out to keep them that size on
      // screen: about 'size' across, longer where the sheet is seen edge-on.
      float sparks(vec2 p, float size, vec2 wobble) {
        float level = log2(max(size, 1e-3));
        float lower = floor(level);
        float s = exp2(lower);
        vec2 shift = uSeedOff * 3.1 + wobble;
        return mix(sparkLayer(p / s + shift + lower * 17.3), sparkLayer(p / (2.0 * s) + shift + (lower + 1.0) * 17.3), level - lower);
      }

      // Boiling cells, like the face of the sun: the distance to the nearest
      // of a set of wandering centres.
      float granules(vec2 p, float t) {
        vec2 id = floor(p);
        vec2 f = fract(p);
        float nearest = 9.0;
        for (int j = -1; j <= 1; j++) {
          for (int i = -1; i <= 1; i++) {
            vec2 o = vec2(float(i), float(j));
            vec2 h = hash22(id + o);
            nearest = min(nearest, length(f - o - 0.5 - 0.38 * sin(6.283 * h + t * (0.6 + h.yx))));
          }
        }
        return nearest;
      }

      void main() {
        vec2 xz = vWorld.xz;
        vec3 toCamera = cameraPosition - vWorld;
        float dist = length(toCamera);
        // A thin glowing sheet is brighter the more edge-on it is seen, then
        // it is lost in the distance. Together they draw the horizon: two
        // bands of light with the dark of the gap between them.
        float height = max(abs(toCamera.y), 1e-3);
        float light = min(dist / height, ${GRAZE_MAX.toFixed(1)}) * exp(-dist / ${FOG.toFixed(1)});
        // Fine detail turns to noise when a pixel covers too much of the sheet.
        float footprint = length(fwidth(xz));
        float detail = 1.0 - smoothstep(3.0, 16.0, footprint);
        float near = exp(-dist / 350.0);
        vec3 col = vec3(0.0);

        float coldFade = 1.0 - smoothstep(0.02, 0.2, uGlow);
        if (coldFade > 0.0) {
          // The membrane flows slowly with progress so it is never still. The
          // second pattern slides against the first.
          vec2 q = xz * 0.018 + uSeedOff * 0.3 + uDrift * vec2(0.6, 0.35);
          vec2 warp = vec2(fbm(q * 1.7 + 11.3 - uDrift * 0.2), fbm(q * 1.7 - 7.9 + uDrift * 0.15));
          // Endless zoom: three grid levels a factor 4 apart. Expansion pushes
          // lines outward; finer lines fade in so the grid never runs out.
          float f = fract(uZoom);
          float base = 16.0 * pow(4.0, f);
          float lines = max(max(grid(xz, base * 4.0) * (1.0 - f), grid(xz, base)), grid(xz, base * 0.25) * f * 0.7);

          float silk = 0.7 + 0.6 * fbm(q + 0.4 * warp);
          // Fine bright creases where the membrane folds, like light through
          // rippled glass. They fade as the squeeze irons the folds out.
          float folds = clamp(uWrinkle / 12.0, 0.0, 1.0);
          float veins = pow(clamp(1.0 - abs(fbm(q * 3.3 + 1.1 * warp + 3.0)) * 2.4, 0.0, 1.0), 3.0);
          veins = mix(0.2, veins, detail);

          // The quantum ripples glitter like a sea under the moon. Two patterns
          // trade places while they jitter; the first is the one that freezes
          // in, becomes the fireball's hot spots, and later the new galaxies.
          float glints = 0.0;
          if (uRippleShow > 0.0) {
            vec2 rq = xz / uRippleScale;
            float a = rippleField(xz);
            float b = fbm(rq * 0.07 + uSeedOff * 1.7 + 71.0);
            float swell = clamp(0.75 + 1.0 * (a * cos(uShimmer) + b * sin(uShimmer)), 0.3, 1.5);
            vec2 wobble = 0.35 * vec2(sin(uShimmer * 0.9), cos(uShimmer * 1.3));
            float size = 0.011 * dist * sqrt(dist / height) / uRippleScale;
            glints = uRippleShow * swell * (0.03 * swell + 0.75 * sparks(rq, size, wobble));
          }

          // As the branes speed toward each other their energy grows: the
          // sheets whiten and brighten (a visual cue, not a literal glow).
          vec3 tone = mix(uCold, vec3(0.75, 0.82, 1.0), 0.6 * uCharge);
          float body = 0.032 * silk * (1.0 + 1.6 * uCharge * uCharge * uCharge) + 0.1 * veins * silk * (0.12 + 0.88 * folds) + 0.014 * lines + 0.14 * min(vSlope, 1.0) * near + glints;
          col += tone * body * (1.0 + 0.4 * uCharge) * coldFade;
        }

        // The last instants: the sheets touch at the ripple crests first, and
        // the light spreads from there until it is everywhere.
        if (uIgnite > 0.0) {
          float crest = fbm(xz * 0.7 + uSeedOff * 5.0) * 0.9 + 0.5;
          float lit = smoothstep(1.0 - 1.45 * uIgnite, 1.12 - 1.45 * uIgnite, crest);
          col += vec3(0.8, 0.88, 1.0) * lit * (0.3 + 1.2 * uIgnite);
        }

        if (uGlow > 0.0) {
          // The fireball seethes: boiling cells that grow with space, over the
          // frozen ripple pattern and slower, larger swells.
          vec2 pq = xz / uRippleScale;
          float boil = fbm(pq * 0.04 + uSeedOff + uDrift * vec2(5.0, 3.0));
          // Bending the cells' grid keeps them from looking like tiles.
          vec2 bend = vec2(fbm(pq * 0.11 + 7.0 + uDrift * 2.0), fbm(pq * 0.11 - 3.0 - uDrift * 1.6));
          vec2 gp = pq * 0.42 + uSeedOff + 1.6 * bend;
          float grain = 1.0 - smoothstep(0.4, 2.4, footprint / uRippleScale);
          float fine = 1.0 - smoothstep(0.15, 0.9, footprint / uRippleScale);
          float big = 1.0 - smoothstep(0.1, 0.8, granules(gp, uDrift * 14.0));
          float small = 1.0 - smoothstep(0.1, 0.8, granules(gp * 2.6 + 9.0, uDrift * 23.0));
          float cells = 0.5 + mix(0.24, 0.62 * big, grain) + mix(0.1, 0.26 * small, fine);
          float mottle = max(1.0 + uMottle * rippleField(xz) * 1.8, 0.0);
          float rings = uRings > 0.0 ? soundRings(xz) * smoothstep(0.0, 0.06, uRings) * mix(0.25, 1.0, detail) : 0.0;
          col += uGlowColor * uGlow * 0.14 * mottle * cells * (0.8 + 0.8 * boil) * (1.0 + 1.8 * rings);
        }

        gl_FragColor = vec4(col * light * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    side: DoubleSide,
    blending: AdditiveBlending,
  })
  return { material, uniforms }
}

export type DotUniforms = {
  uY: { value: number }
  uLift: { value: number }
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

/** Galaxies riding on a brane, at comoving positions stretched by expansion. */
export function createDotMaterial(webRadius: number) {
  const uniforms: DotUniforms = {
    uY: { value: 0 },
    uLift: { value: 0.4 },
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
      uniform float uLift;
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
        vec4 mv = viewMatrix * vec4(xz.x, uY + braneHeight(xz) + uLift, xz.y, 1.0);
        gl_Position = projectionMatrix * mv;
        float px = size * projectionMatrix[1][1] * uViewportHeight * 0.5 / max(-mv.z, 1e-4);
        // 1.5 CSS pixels, so galaxies look the same on 1x and 3x screens.
        float minPx = 1.5 * uPixelRatio;
        float flux = clamp(px / minPx, 0.0, 1.0);
        // Capped so a galaxy the camera brushes past stays a point of light.
        gl_PointSize = clamp(px, minPx, 9.0 * uPixelRatio);
        vLight = bright * flux * exp(-length(mv.xyz) / ${FOG.toFixed(1)}) * mix(uBright, uHomeBright, home);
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
    depthTest: false,
    blending: AdditiveBlending,
  })
  return { material, uniforms }
}

/** A flat wash of light over the whole screen: the white-out as the sheets meet. */
export function createFlashMaterial() {
  return new ShaderMaterial({
    uniforms: { uColor: { value: new Color(0, 0, 0) } },
    vertexShader: /* glsl */ `
      void main() {
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      void main() {
        gl_FragColor = vec4(uColor, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: AdditiveBlending,
  })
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
