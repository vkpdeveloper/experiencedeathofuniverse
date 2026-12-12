import { noiseTexture } from '../../engine/universe/noise'
import { photosphere } from '../../engine/universe/photosphere'
import { AdditiveBlending, BackSide, Color, DoubleSide, FrontSide, ShaderMaterial, type Texture, Vector3 } from 'three'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { ATLAS_GRID } from '../../engine/universe/galaxyAtlas'
import { edgeGlsl, type EdgeUniforms } from './edgeGlsl'

// Every material here knows where space ends: content in deleted space or
// behind the hole is not drawn, and a second "mirror" copy of each draws its
// reflection in the edge. Reflections are tinted blue-white: the edge rushes
// toward whatever it reflects, so the light comes back blueshifted, and a
// blackbody shifted far enough always looks this colour.

const MIRROR_TINT = new Color(0.7, 0.85, 1.25)

const layerUniforms = (edge: EdgeUniforms, mirror: boolean) => ({
  ...edge,
  uRatio: { value: 1 },
  uMirror: { value: mirror ? 1 : 0 },
  uOpacity: { value: 1 },
  uViewportHeight: { value: 1000 },
  uModelScale: { value: 1 },
  // Device pixels per CSS pixel: point and line sizes are set in CSS pixels.
  uPixelRatio: { value: 1 },
  uTint: { value: mirror ? MIRROR_TINT.clone() : new Color(1, 1, 1) },
})

const hide = /* glsl */ `gl_Position = vec4(2.0, 2.0, 2.0, 1.0);`

/** Stars of our galaxy: soft points with blackbody colours. */
export function createGalaxyStarMaterial(edge: EdgeUniforms, mirror: boolean) {
  return new ShaderMaterial({
    uniforms: { ...layerUniforms(edge, mirror), uSizeScale: { value: 1 }, uMinPixels: { value: 1.2 } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      ${edgeGlsl}
      attribute float size;
      attribute vec3 color;
      uniform float uMirror;
      uniform float uSizeScale;
      uniform float uModelScale;
      uniform float uMinPixels;
      uniform float uViewportHeight;
      uniform float uPixelRatio;
      uniform vec3 uTint;
      varying vec3 vColor;
      varying float vDim;
      void main() {
        vec3 w = (modelMatrix * vec4(position, 1.0)).xyz;
        vec3 shown = w;
        float light;
        float shrink = 1.0;
        if (uMirror > 0.5) {
          vec3 m;
          float cosI;
          vec2 mag;
          light = mirrorLayerPoint(w, shown, m, cosI, mag);
          shrink = sqrt(mag.x * mag.y);
        } else {
          light = seeLayerPoint(w);
        }
        vec4 mv = viewMatrix * vec4(shown, 1.0);
        gl_Position = projectionMatrix * mv;
        float px = size * uModelScale * uSizeScale * shrink * projectionMatrix[1][1] * uViewportHeight * 0.5 / max(-mv.z, 1e-9);
        float minPx = uMinPixels * uPixelRatio;
        vDim = clamp(px / minPx, 0.0, 1.0);
        vDim *= vDim;
        gl_PointSize = clamp(px, minPx, 48.0 * uPixelRatio);
        vColor = color * light * uTint;
        if (light <= 0.0 || mv.z > 0.0) { ${hide} gl_PointSize = 0.0; }
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      uniform float uOpacity;
      varying vec3 vColor;
      varying float vDim;
      void main() {
        #include <logdepthbuf_fragment>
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
    blending: AdditiveBlending,
  })
}

/** Stars at infinity seen from inside our galaxy. Positions are unit directions. */
export function createSkyMaterial(edge: EdgeUniforms, mirror: boolean) {
  return new ShaderMaterial({
    uniforms: layerUniforms(edge, mirror),
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      ${edgeGlsl}
      attribute vec3 color;
      attribute float size;
      uniform float uMirror;
      uniform float uPixelRatio;
      uniform vec3 uTint;
      varying vec3 vColor;
      void main() {
        // Directions only: put every star 10^6 units out, around the camera.
        vec3 w = cameraPosition * uRatio + normalize(mat3(modelMatrix) * position) * 1e6;
        vec3 shown = w;
        float light;
        if (uMirror > 0.5) {
          vec3 m;
          float cosI;
          vec2 mag;
          light = mirrorLayerPoint(w, shown, m, cosI, mag);
          // Points cannot shrink below a pixel, so a shrunken sky would crowd
          // into the hole. Keep a random share of the images instead: the
          // image's area would keep the mirror's brightness true, but then a
          // mirror in a sparse starry sky is almost invisible. 16 times that
          // lets it show while keeping a small, distant hole from filling
          // with light.
          float h = fract(sin(dot(position, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          if (h > 16.0 * mag.x * mag.y) light = 0.0;
        } else {
          light = seeLayerPoint(w);
        }
        gl_Position = projectionMatrix * viewMatrix * vec4(shown, 1.0);
        gl_PointSize = size * uPixelRatio;
        vColor = color * light * uTint;
        if (light <= 0.0) { ${hide} gl_PointSize = 0.0; }
        #include <logdepthbuf_vertex>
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
        gl_FragColor = vec4(vColor * exp(-r2 * 5.0) * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

/**
 * Distant galaxies as sprites on the cosmic web (a copy of the engine's deep
 * field shader, extended with the edge). Units are comoving Mpc; the group's
 * scale carries the expansion.
 */
export function createDeepFieldMaterial(edge: EdgeUniforms, atlas: Texture, mirror: boolean) {
  return new ShaderMaterial({
    uniforms: {
      ...layerUniforms(edge, mirror),
      uAtlas: { value: atlas },
      uSizeScale: { value: 1 },
      uWebRadius: { value: 300 },
      uHideNear: { value: 0.5 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      ${edgeGlsl}
      attribute vec3 offset;
      attribute float gSize;
      attribute float rotation;
      attribute float cell;
      attribute float tilt;
      attribute float brightness;
      uniform float uMirror;
      uniform float uSizeScale;
      uniform float uModelScale;
      uniform float uViewportHeight;
      uniform float uWebRadius;
      uniform float uHideNear;
      uniform float uPixelRatio;
      varying vec2 vUv;
      varying float vLight;
      varying vec3 vWorld;
      void main() {
        vec3 center = (modelMatrix * vec4(offset, 1.0)).xyz;
        vec3 shown = center;
        float light = 1.0;
        vec2 mag = vec2(1.0);
        vec3 m = vec3(0.0);
        if (uMirror > 0.5) {
          float cosI;
          light = mirrorLayerPoint(center, shown, m, cosI, mag);
        }
        vec4 mv = viewMatrix * vec4(shown, 1.0);
        float worldSize = gSize * uModelScale * uSizeScale;
        // Size on screen along the edge's normal (x) and around its rim (y).
        // Neither is drawn thinner than a pixel or two; the light is dimmed
        // instead, though by less than the true amount so the image still shows.
        vec2 px = worldSize * mag * projectionMatrix[1][1] * uViewportHeight * 0.5 / max(-mv.z, 1e-9);
        vec2 minPx = (uMirror > 0.5 ? vec2(1.2, 1.6) : vec2(1.6)) * uPixelRatio;
        vec2 fluxes = clamp(px / minPx, 0.0, 1.0);
        float flux = fluxes.x * fluxes.y;
        vec2 size = worldSize * mag * max(px, minPx) / max(px, vec2(1e-9));
        vec2 corner = position.xy;
        corner.y *= tilt;
        float c = cos(rotation), s = sin(rotation);
        corner = vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y);
        vec2 offs = corner * size.x;
        if (uMirror > 0.5) {
          // Reflections near the rim: squeezed along the edge's normal, less
          // so around the rim, which draws each galaxy out into a short arc.
          vec2 nv = (viewMatrix * vec4(m, 0.0)).xy;
          float l = length(nv);
          nv = l > 1e-4 ? nv / l : vec2(1.0, 0.0);
          vec2 tv = vec2(-nv.y, nv.x);
          offs = nv * dot(corner, nv) * size.x + tv * dot(corner, tv) * size.y;
        }
        mv.xy += offs;
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vWorld = shown + right * offs.x + up * offs.y;
        gl_Position = projectionMatrix * mv;
        if (mv.z > 0.0 || light <= 0.0) { ${hide} }
        float gx = mod(cell, ${ATLAS_GRID}.0);
        float gy = floor(cell / ${ATLAS_GRID}.0);
        vUv = (vec2(gx, ${ATLAS_GRID - 1}.0 - gy) + uv) / ${ATLAS_GRID}.0;
        float r = length(offset);
        float fade = (1.0 - smoothstep(uWebRadius * 0.75, uWebRadius, r)) * smoothstep(uHideNear, uHideNear * 2.0, r);
        // A sprite only a few pixels across samples its texture off-centre and
        // comes out darker than the galaxy's real total light; make up for it.
        float small = mix(3.0, 1.0, smoothstep(2.0 * uPixelRatio, 10.0 * uPixelRatio, sqrt(px.x * px.y)));
        vLight = brightness * pow(flux, 0.2) * fade * light * small;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      ${edgeGlsl}
      uniform sampler2D uAtlas;
      uniform float uOpacity;
      uniform float uMirror;
      uniform vec3 uTint;
      varying vec2 vUv;
      varying float vLight;
      varying vec3 vWorld;
      void main() {
        #include <logdepthbuf_fragment>
        // Cut each galaxy pixel by pixel where the edge has deleted its space.
        if (uMirror < 0.5 && seeLayerPoint(vWorld) < 0.5) discard;
        vec3 col = texture2D(uAtlas, vUv).rgb;
        // 4x the engine backdrop's gain: unresolved galaxies cover a pixel or two,
        // and here they are the main thing on screen.
        gl_FragColor = vec4(col * uTint * vLight * uOpacity * 6.4, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

/**
 * The hidden circle at each point of space, drawn as a small hoop standing on
 * the point. Its size follows Witten's geometry: on the slice at time t the
 * circle's circumference is 2 pi R sqrt(1 - R^2 / r^2), with r^2 = x^2 - W^2 + R^2,
 * shrinking to zero exactly on the edge (dossier §2).
 */
export function createRingMaterial(edge: EdgeUniforms) {
  return new ShaderMaterial({
    uniforms: {
      ...layerUniforms(edge, false),
      uWR: { value: 1 },
      uK: { value: 0 },
      uRingR: { value: 0.12 },
      uExtent: { value: 7 },
      uTime: { value: 0 },
      uColor: { value: new Color(0.5, 0.72, 1.0) },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      ${edgeGlsl}
      attribute vec3 iPos;
      uniform float uWR;
      uniform float uK;
      uniform float uRingR;
      uniform float uExtent;
      uniform float uTime;
      varying float vLight;
      void main() {
        float s = dot(iPos, iPos) - uWR * uWR + 1.0;
        float slice = s > 1.0 ? sqrt(1.0 - 1.0 / s) : 0.0;
        float f = mix(1.0, slice, uK);
        // At this scale the circle's size jitters with quantum fluctuations.
        // Drawn as a slow turn, a small breathing and a shimmer: illustrative,
        // not a computed spectrum.
        float h = fract(sin(dot(iPos.xz, vec2(12.9898, 78.233))) * 43758.5453);
        f *= 1.0 + 0.07 * sin(uTime * (0.9 + 0.6 * h) + h * 40.0);
        float turn = h * 6.2832 + 0.7 * sin(uTime * 0.35 + h * 17.0);
        float ct = cos(turn), st = sin(turn);
        vec3 hoop = vec3(position.x * ct + position.z * st, position.y, -position.x * st + position.z * ct);
        vec3 local = iPos + vec3(0.0, f * uRingR, 0.0) + hoop * f * uRingR;
        vec3 w = (modelMatrix * vec4(local, 1.0)).xyz;
        float light = f > 0.003 ? seeLayerPoint(w) : 0.0;
        vLight = light * (1.0 - smoothstep(uExtent * 0.35, uExtent, length(iPos)));
        vLight *= 0.7 + 0.3 * sin(uTime * 2.3 + h * 60.0);
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
        if (vLight <= 0.0) { ${hide} }
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vLight;
      void main() {
        #include <logdepthbuf_fragment>
        gl_FragColor = vec4(uColor * vLight * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

/** A faint grid for a flat slice of ordinary space through the starting point. */
export function createGridMaterial(edge: EdgeUniforms) {
  return new ShaderMaterial({
    uniforms: {
      ...layerUniforms(edge, false),
      uSpacing: { value: 0.3 },
      uExtent: { value: 7 },
      uColor: { value: new Color(0.42, 0.58, 0.95) },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vLocal;
      varying vec3 vWorld;
      void main() {
        vLocal = position;
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      ${edgeGlsl}
      uniform float uSpacing;
      uniform float uExtent;
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uPixelRatio;
      varying vec3 vLocal;
      varying vec3 vWorld;
      void main() {
        #include <logdepthbuf_fragment>
        if (seeLayerPoint(vWorld) < 0.5) discard;
        vec2 g = vLocal.xy / uSpacing;
        vec2 gd = abs(fract(g - 0.5) - 0.5) / (fwidth(g) * uPixelRatio);
        float line = 1.0 - min(min(gd.x, gd.y), 1.0);
        float fade = 1.0 - smoothstep(uExtent * 0.35, uExtent, length(vLocal.xy));
        gl_FragColor = vec4(uColor * line * fade * uOpacity * 0.32, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
  })
}

const noiseGlsl = /* glsl */ `
  float hash3(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float vnoise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }
  float fbm(vec3 p) {
    float sum = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 5; i++) {
      sum += amp * vnoise(p);
      p = p * 2.03 + 11.7;
      amp *= 0.5;
    }
    return sum;
  }
`

type Uniforms = Record<string, { value: unknown }>

/**
 * A sphere (the Sun or Earth) cut where its space has been deleted. `surface`
 * is GLSL defining `vec3 surface(vec3 n, vec3 view, vec3 p, vec2 uv)`: the
 * colour of the true surface with normal n, seen from direction view. The
 * mirror copy draws the reflection in the edge (flat at this scale).
 */
function createCutSphereMaterial(edge: EdgeUniforms, mirror: boolean, uniforms: Uniforms, surface: string, glow = false) {
  return new ShaderMaterial({
    uniforms: { ...layerUniforms(edge, mirror), uMirrorFloor: { value: 0 }, ...uniforms },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      ${edgeGlsl}
      uniform float uMirror;
      varying vec3 vNormal;
      varying vec3 vShown;
      varying vec3 vLocal;
      varying vec2 vUv;
      varying float vSd;
      varying vec3 vM;
      void main() {
        vec3 w = (modelMatrix * vec4(position, 1.0)).xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        vLocal = position;
        vUv = uv;
        vSd = edgeDist(w);
        vM = normalize(w - uBA + uBN * uBW);
        vShown = uMirror > 0.5 ? w - 2.0 * vSd * vM : w;
        gl_Position = projectionMatrix * viewMatrix * vec4(vShown, 1.0);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      ${edgeGlsl}
      ${noiseGlsl}
      uniform float uMirror;
      uniform float uMirrorFloor;
      uniform float uOpacity;
      uniform vec3 uTint;
      varying vec3 vNormal;
      varying vec3 vShown;
      varying vec3 vLocal;
      varying vec2 vUv;
      varying float vSd;
      varying vec3 vM;
      ${surface}
      void main() {
        #include <logdepthbuf_fragment>
        if (vSd <= 0.0 || edgeDist(cameraPosition) <= 0.0) discard;
        vec3 view = normalize(cameraPosition - vShown);
        vec3 m = normalize(vM);
        // The light that reaches the camera off the mirror left the surface
        // in the mirrored direction.
        vec3 leaving = uMirror > 0.5 ? reflect(view, m) : view;
        vec3 col = surface(normalize(vNormal), leaving, vLocal, vUv);
        if (uMirror > 0.5) col *= max(edgeReflectance(abs(dot(view, m))), uMirrorFloor) * uTint;
        gl_FragColor = vec4(col * uOpacity, 1.0);
      }
    `,
    // A reflection reverses the triangle winding.
    side: mirror ? BackSide : FrontSide,
    ...(glow ? { transparent: true, depthWrite: false, blending: AdditiveBlending } : {}),
  })
}

/**
 * The Sun in white light: a 5772 K disk, darker and redder toward the limb
 * (I/I0 = 1 - u (1 - mu), with u about 0.47 in red, 0.60 in green and 0.75 in
 * blue), sunspots in two belts either side of the equator, and a faint mottle.
 * It is far brighter than the screen can show, so even the weak reflection in
 * the edge glares (uMirrorFloor).
 */
export function createSunMaterial(edge: EdgeUniforms, mirror: boolean) {
  const material = createCutSphereMaterial(
    edge,
    mirror,
    { uNoise: { value: noiseTexture() }, uCore: { value: new Color(...blackbodyRgb(5772)) }, uIntensity: { value: 1.55 } },
    /* glsl */ `
      ${photosphere}
      uniform vec3 uCore;
      uniform float uIntensity;
      // Darkness of the nearest sunspot: 0 outside, up to 1 in its dark centre.
      float spots(vec3 p) {
        vec3 g = p * 5.0;
        vec3 base = floor(g - 0.5);
        float dark = 0.0;
        for (int i = 0; i < 8; i++) {
          vec3 cell = base + vec3(float(i & 1), float((i >> 1) & 1), float(i >> 2));
          float h = hash3(cell);
          vec3 at = normalize(cell + 0.5 + 0.6 * (vec3(hash3(cell + 3.1), hash3(cell + 7.3), hash3(cell + 5.7)) - 0.5));
          float belt = smoothstep(0.08, 0.16, abs(at.y)) * (1.0 - smoothstep(0.38, 0.5, abs(at.y)));
          if (h > 0.2 * belt) continue;
          float radius = 0.012 + 0.03 * hash3(cell + 1.9);
          float d = length(p - at) / radius;
          // Ragged outline, dark centre (umbra) inside a lighter ring (penumbra).
          d *= 0.85 + 0.3 * vnoise(p * 90.0);
          dark = max(dark, 0.55 * (1.0 - smoothstep(0.75, 1.0, d)) + 0.4 * (1.0 - smoothstep(0.3, 0.45, d)));
        }
        return dark;
      }
      vec3 surface(vec3 n, vec3 view, vec3 p, vec2 uv) {
        float mu = clamp(dot(n, view), 0.0, 1.0);
        vec3 col = uCore * (1.0 - vec3(0.47, 0.6, 0.75) * (1.0 - mu));
        float heat;
        col *= .36 + .55 * convectionLight(normalize(p), 0., heat);
        col *= 1.0 - spots(p) * vec3(0.9, 0.93, 0.96);
        return col * uIntensity;
      }
    `,
  )
  material.uniforms.uMirrorFloor.value = 0.55
  return material
}

const earthLight = /* glsl */ `
  uniform vec3 uLight;
  // Daylight at a point with the Sun at sine-height sunUp: a soft terminator.
  float daylight(float sunUp) {
    return smoothstep(-0.06, 0.22, sunUp);
  }
`

/**
 * Earth, lit by the Sun's last light: sunlight left the Sun 8 minutes before
 * the edge, travelling just ahead of it, so Earth stays lit to the end. Land,
 * sea and ice are NASA's Blue Marble and the city lights NASA's night lights
 * (see the Scene for sources); the clouds are a made-up pattern, not weather.
 */
export function createEarthMaterial(edge: EdgeUniforms, mirror: boolean, toSun: Vector3, day: Texture, night: Texture) {
  const material = createCutSphereMaterial(
    edge,
    mirror,
    { uLight: { value: toSun }, uDay: { value: day }, uNight: { value: night }, uIntensity: { value: 2.0 } },
    /* glsl */ `
      ${earthLight}
      uniform sampler2D uDay;
      uniform sampler2D uNight;
      uniform float uIntensity;
      vec3 surface(vec3 n, vec3 view, vec3 p, vec2 uv) {
        float mu = clamp(dot(n, view), 0.0, 1.0);
        float sunUp = dot(n, uLight);
        float lit = daylight(sunUp);
        vec3 ground = texture2D(uDay, uv).rgb;
        float bright = dot(ground, vec3(0.3, 0.5, 0.2));
        float water = smoothstep(1.2, 1.8, ground.b / max(ground.r, 0.003)) * (1.0 - smoothstep(0.12, 0.25, bright));

        // Clouds: swirled bands, thicker in some latitudes than others.
        vec3 warp = vec3(fbm(p * 2.3 + 4.0), fbm(p * 2.3 + 17.0), fbm(p * 2.3 + 31.0)) - 0.47;
        float bands = 0.12 * cos(p.y * 9.0);
        float cloud = 0.9 * smoothstep(0.47, 0.7, fbm(p * vec3(4.5, 8.0, 4.5) + warp * 2.6) + bands);

        // Sunlight reddens as it grazes through the air at the terminator.
        vec3 sunCol = mix(vec3(1.0, 0.5, 0.25), vec3(1.0), smoothstep(-0.02, 0.3, sunUp));
        vec3 col = mix(ground * 1.25, vec3(0.9), cloud) * sunCol * lit * max(sunUp, 0.06);

        // The Sun's glint on the sea.
        vec3 halfway = normalize(uLight + view);
        float glint = pow(max(dot(n, halfway), 0.0), 90.0);
        col += vec3(1.0, 0.93, 0.8) * glint * water * (1.0 - cloud) * lit * 1.6;

        // Air scatters blue light toward the viewer, most along the limb.
        col += vec3(0.16, 0.36, 1.0) * (0.05 + 0.6 * pow(1.0 - mu, 3.0)) * lit;

        // Cities on the night side, dimmed under cloud.
        float lights = texture2D(uNight, uv).r;
        col += vec3(1.0, 0.68, 0.36) * lights * lights * (1.0 - lit) * (1.0 - 0.75 * cloud) * 0.9 / uIntensity;
        return col * uIntensity;
      }
    `,
  )
  material.uniforms.uMirrorFloor.value = 0.45
  return material
}

/** Earth's air seen edge-on: a thin blue line around the lit limb. Drawn on a slightly larger sphere. */
export function createAirMaterial(edge: EdgeUniforms, mirror: boolean, toSun: Vector3) {
  const material = createCutSphereMaterial(
    edge,
    mirror,
    { uLight: { value: toSun } },
    /* glsl */ `
      ${earthLight}
      vec3 surface(vec3 n, vec3 view, vec3 p, vec2 uv) {
        // A sight line that just clears the ground meets this sphere at mu = 0.2.
        float mu = dot(n, view);
        float rim = smoothstep(0.0, 0.2, mu) * (1.0 - smoothstep(0.2, 0.5, mu));
        return vec3(0.2, 0.45, 1.0) * rim * daylight(dot(n, uLight) + 0.1) * 0.9;
      }
    `,
    true,
  )
  material.uniforms.uMirrorFloor.value = 0.45
  return material
}

/**
 * The edge itself while it is small enough to see whole. No light comes from
 * inside, so all it shows is a mirror image of what surrounds it: the grid
 * while that is drawn, and the sky. Light that only just grazes the edge
 * comes from almost straight behind it, so whatever the rim is passing has a
 * twin just inside the rim, squeezed thin and drawn out along it. That is
 * far thinner than a pixel; it is drawn here as a broken hairline of dashes
 * in the colours of stars and galaxies, a pixel or two wide (true in shape,
 * exaggerated in width and brightness). It glitters as the rim sweeps the
 * sky. The sphere is traced per pixel so its outline is exact.
 */
export function createEdgeSurfaceMaterial(edge: EdgeUniforms) {
  return new ShaderMaterial({
    uniforms: {
      ...layerUniforms(edge, true),
      uGridOrigin: { value: new Vector3() },
      uGridScale: { value: 1 },
      uSpacing: { value: 0.3 },
      uExtent: { value: 7 },
      uColor: { value: new Color(0.42, 0.58, 0.95) },
      uGrid: { value: 0 },
      // The hole's radius on screen, in device pixels.
      uRimPixels: { value: 100 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vWorld;
      void main() {
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      ${edgeGlsl}
      ${noiseGlsl}
      uniform vec3 uGridOrigin;
      uniform float uGridScale;
      uniform float uSpacing;
      uniform float uExtent;
      uniform vec3 uColor;
      uniform vec3 uTint;
      uniform float uGrid;
      uniform float uRimPixels;
      uniform float uPixelRatio;
      varying vec3 vWorld;
      // Scattered soft dots at lookup position g: few bright, most faint.
      vec3 dots(vec3 g) {
        vec3 base = floor(g - 0.5);
        vec3 sum = vec3(0.0);
        for (int i = 0; i < 8; i++) {
          vec3 cell = base + vec3(float(i & 1), float((i >> 1) & 1), float(i >> 2));
          vec3 at = cell + 0.5 + 0.7 * (vec3(hash3(cell + 3.1), hash3(cell + 7.3), hash3(cell + 5.7)) - 0.5);
          vec3 off = g - at;
          float warmth = hash3(cell + 9.4);
          vec3 tone = mix(vec3(0.62, 0.76, 1.0), vec3(1.0, 0.72, 0.46), warmth * warmth);
          sum += tone * (0.05 + pow(hash3(cell), 5.0)) * exp(-dot(off, off) * 22.0);
        }
        return sum;
      }
      void main() {
        #include <logdepthbuf_fragment>
        if (uBOn < 0.5 || edgeDist(cameraPosition) <= 0.0) discard;
        vec3 d = normalize(vWorld - cameraPosition);
        float hit = edgeHit(cameraPosition, d);
        if (hit < 0.0) discard;
        vec3 q = cameraPosition + d * hit;
        vec3 m = normalize(q - uBA + uBN * uBW);
        float cosI = max(-dot(d, m), 0.0);
        vec3 r = reflect(d, m);
        vec3 col = vec3(0.0);
        float s = abs(r.y) > 1e-6 ? (uGridOrigin.y - q.y) / r.y : -1.0;
        if (s > 0.0 && uGrid > 0.0) {
          vec2 g = (q.xz + r.xz * s - uGridOrigin.xz) / uGridScale;
          vec2 gs = g / uSpacing;
          vec2 gd = abs(fract(gs - 0.5) - 0.5) / (fwidth(gs) * uPixelRatio);
          float line = 1.0 - min(min(gd.x, gd.y), 1.0);
          float fade = 1.0 - smoothstep(uExtent * 0.35, uExtent, length(g));
          col += uColor * line * fade * 0.32 * uGrid;
        }
        col *= edgeReflectance(cosI);
        // Pixels in from the rim (CSS pixels). The pattern is fixed to the sky
        // behind, so dashes come and go as the rim passes over it.
        float x = 0.5 * uRimPixels * cosI * cosI / uPixelRatio;
        float band = smoothstep(0.0, 0.8, x) * exp(-x / 1.3);
        if (band > 0.003) {
          vec3 sky = 0.7 * dots(d * 34.0 + m * x * 0.16) + 0.6 * dots(d * 95.0 + 5.0 + m * x * 0.16);
          col += sky * band * 26.0;
        }
        gl_FragColor = vec4(col * uTint, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}
