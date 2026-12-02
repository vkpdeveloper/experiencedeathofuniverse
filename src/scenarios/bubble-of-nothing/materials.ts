import { AdditiveBlending, BackSide, Color, DoubleSide, FrontSide, ShaderMaterial, type Texture, Vector3 } from 'three'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { ATLAS_GRID } from '../../engine/universe/galaxyAtlas'
import { edgeGlsl, type EdgeUniforms } from './edgeGlsl'

// Every material here knows where space ends: content in deleted space or
// behind the hole is not drawn, and a second "mirror" copy of each draws its
// reflection in the edge. Reflections are tinted blue: the edge rushes toward
// whatever it reflects, so the light comes back blueshifted.

const MIRROR_TINT = new Color(0.62, 0.8, 1.3)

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
          float cosI, mag;
          light = mirrorLayerPoint(w, shown, m, cosI, mag);
          shrink = sqrt(max(cosI, 0.03)) * mag;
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
          float cosI, mag;
          light = mirrorLayerPoint(w, shown, m, cosI, mag);
          // Points cannot shrink below a pixel, so a shrunken sky would crowd
          // into the hole. Keep a random share of the images instead: mag^2
          // would keep the mirror's brightness per area true, but then a
          // mirror in a sparse starry sky is almost invisible. 16 mag^2 lets it
          // show while keeping a small, distant hole from filling with light.
          float h = fract(sin(dot(position, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          if (h > 16.0 * mag * mag) light = 0.0;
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
        float squash = 1.0;
        float mag = 1.0;
        vec3 m = vec3(0.0);
        if (uMirror > 0.5) {
          float cosI;
          light = mirrorLayerPoint(center, shown, m, cosI, mag);
          squash = max(cosI, 0.06);
        }
        vec4 mv = viewMatrix * vec4(shown, 1.0);
        float worldSize = gSize * uModelScale * uSizeScale * mag;
        float px = worldSize * projectionMatrix[1][1] * uViewportHeight * 0.5 / max(-mv.z, 1e-9);
        float minPx = 1.6 * uPixelRatio;
        float flux = clamp(px / minPx, 0.0, 1.0);
        float grow = max(px, minPx) / max(px, 1e-9);
        vec2 corner = position.xy;
        corner.y *= tilt;
        float c = cos(rotation), s = sin(rotation);
        corner = vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y);
        if (uMirror > 0.5) {
          // Reflections near the rim are squeezed along the edge's normal into arcs.
          vec2 nv = (viewMatrix * vec4(m, 0.0)).xy;
          float l = length(nv);
          if (l > 1e-4) {
            nv /= l;
            corner += nv * dot(corner, nv) * (squash - 1.0);
          }
        }
        vec2 offs = corner * worldSize * grow;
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
        float small = mix(3.0, 1.0, smoothstep(2.0 * uPixelRatio, 10.0 * uPixelRatio, px));
        vLight = brightness * pow(flux, 0.4) * fade * light * small;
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

/**
 * A sphere (the Sun or Earth) cut where its space has been deleted. At these
 * scales the edge is flat, so its mirror image is an exact plane reflection.
 * `surface` is GLSL defining vec3 surface(n0, n, view, p): n0 is the true
 * normal, n the drawn one (mirrored for the reflection), p the point on the
 * unit sphere.
 */
function createCutSphereMaterial(
  edge: EdgeUniforms,
  mirror: boolean,
  uniforms: Record<string, { value: unknown }>,
  surface: string,
) {
  return new ShaderMaterial({
    uniforms: { ...layerUniforms(edge, mirror), ...uniforms },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      ${edgeGlsl}
      uniform float uMirror;
      varying vec3 vNormalTrue;
      varying vec3 vNormalW;
      varying vec3 vShown;
      varying vec3 vLocal;
      varying float vSd;
      varying vec3 vM;
      void main() {
        vec3 w = (modelMatrix * vec4(position, 1.0)).xyz;
        vec3 nrm = normalize(mat3(modelMatrix) * normal);
        vNormalTrue = nrm;
        vLocal = position;
        vSd = edgeDist(w);
        vec3 m = normalize(w - uBA + uBN * uBW);
        vM = m;
        vec3 shown = w;
        if (uMirror > 0.5) {
          shown = w - 2.0 * vSd * m;
          nrm = nrm - 2.0 * dot(nrm, m) * m;
        }
        vShown = shown;
        vNormalW = nrm;
        gl_Position = projectionMatrix * viewMatrix * vec4(shown, 1.0);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      ${edgeGlsl}
      uniform float uMirror;
      uniform float uOpacity;
      uniform vec3 uTint;
      varying vec3 vNormalTrue;
      varying vec3 vNormalW;
      varying vec3 vShown;
      varying vec3 vLocal;
      varying float vSd;
      varying vec3 vM;
      ${surface}
      void main() {
        #include <logdepthbuf_fragment>
        if (vSd <= 0.0 || edgeDist(cameraPosition) <= 0.0) discard;
        vec3 view = normalize(cameraPosition - vShown);
        vec3 col = surface(normalize(vNormalTrue), normalize(vNormalW), view, vLocal);
        if (uMirror > 0.5) col *= edgeReflectance(abs(dot(view, normalize(vM)))) * uTint;
        gl_FragColor = vec4(col * uOpacity, 1.0);
      }
    `,
    // A reflection reverses the triangle winding.
    side: mirror ? BackSide : FrontSide,
  })
}

/** The Sun: a 5772 K blackbody disk with limb darkening (I/I0 = 1 - u(1 - mu), u ~ 0.6 in visible light). */
export function createSunMaterial(edge: EdgeUniforms, mirror: boolean) {
  const uniforms = {
    uCore: { value: new Color(...blackbodyRgb(5772)) },
    uLimb: { value: new Color(...blackbodyRgb(4600)) },
    uIntensity: { value: 1.5 },
  }
  return createCutSphereMaterial(
    edge,
    mirror,
    uniforms,
    /* glsl */ `
      uniform vec3 uCore;
      uniform vec3 uLimb;
      uniform float uIntensity;
      vec3 surface(vec3 n0, vec3 n, vec3 view, vec3 p) {
        float mu = clamp(dot(n, view), 0.0, 1.0);
        return mix(uLimb, uCore, sqrt(mu)) * (1.0 - 0.6 * (1.0 - mu)) * uIntensity;
      }
    `,
  )
}

/**
 * Earth, lit by the Sun's last light: sunlight left the Sun 8 minutes before
 * the edge, travelling just ahead of it, so Earth stays lit to the end.
 * Oceans, land and cloud are a rough pattern, not a map.
 */
export function createEarthMaterial(edge: EdgeUniforms, mirror: boolean, toSun: Vector3) {
  return createCutSphereMaterial(
    edge,
    mirror,
    { uLight: { value: toSun }, uIntensity: { value: 1.6 } },
    /* glsl */ `
      uniform vec3 uLight;
      uniform float uIntensity;
      vec3 surface(vec3 n0, vec3 n, vec3 view, vec3 p) {
        float mu = clamp(dot(n, view), 0.0, 1.0);
        float sunUp = dot(n0, uLight);
        float landShape = sin(p.x * 3.1 + 1.3) * sin(p.y * 2.7 + 0.4) * sin(p.z * 3.7 + 2.1) + 0.35 * sin(p.x * 7.3 + p.z * 5.1);
        float land = smoothstep(0.12, 0.22, landShape) * (1.0 - smoothstep(0.85, 0.95, abs(p.y)));
        float ice = smoothstep(0.88, 0.94, abs(p.y));
        // Clouds in streaks along latitude, like weather bands.
        float streak = sin(p.y * 13.0 + 2.2 * sin(p.x * 3.0 + p.z * 4.0)) * (0.6 + 0.4 * sin(p.x * 5.0 - p.z * 6.0 + p.y * 3.0));
        float cloud = smoothstep(0.45, 0.85, streak);
        vec3 albedo = mix(vec3(0.02, 0.06, 0.16), vec3(0.17, 0.19, 0.1), land);
        albedo = mix(albedo, vec3(0.8), max(ice, cloud * 0.75));
        vec3 col = albedo * max(sunUp, 0.0) * uIntensity;
        // City lights on the night side (a random speckle on land, not a map).
        vec3 q = floor(p * 120.0);
        float town = step(0.95, fract(sin(dot(q, vec3(12.9898, 78.233, 37.719))) * 43758.5453));
        float night = 1.0 - smoothstep(-0.15, 0.05, sunUp);
        col += vec3(1.0, 0.62, 0.28) * town * land * (1.0 - ice) * (1.0 - cloud * 0.8) * night * 0.6;
        // Thin blue atmosphere, brightest at the lit limb.
        col += vec3(0.22, 0.45, 1.0) * pow(1.0 - mu, 3.0) * smoothstep(-0.25, 0.4, sunUp) * 0.5;
        return col;
      }
    `,
  )
}

/**
 * The edge itself while it is small enough to see whole: no light comes from
 * inside, so all it shows is a mirror image of the slice of space around it
 * (the grid), squeezed toward its rim. Traced per pixel against the grid plane.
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
      uRim: { value: 0 },
      uRimColor: { value: new Color(0.5, 0.68, 1.0) },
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
      uniform vec3 uGridOrigin;
      uniform float uGridScale;
      uniform float uSpacing;
      uniform float uExtent;
      uniform vec3 uColor;
      uniform vec3 uTint;
      uniform float uOpacity;
      uniform float uPixelRatio;
      uniform float uRim;
      uniform vec3 uRimColor;
      varying vec3 vWorld;
      float rimHash(vec3 p) {
        p = fract(p * vec3(0.1031, 0.1030, 0.0973));
        p += dot(p, p.yxz + 33.33);
        return fract((p.x + p.y) * p.z);
      }
      float rimNoise(vec3 p) {
        vec3 i = floor(p);
        vec3 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(rimHash(i), rimHash(i + vec3(1, 0, 0)), f.x), mix(rimHash(i + vec3(0, 1, 0)), rimHash(i + vec3(1, 1, 0)), f.x), f.y),
          mix(mix(rimHash(i + vec3(0, 0, 1)), rimHash(i + vec3(1, 0, 1)), f.x), mix(rimHash(i + vec3(0, 1, 1)), rimHash(i + vec3(1, 1, 1)), f.x), f.y),
          f.z);
      }
      void main() {
        #include <logdepthbuf_fragment>
        if (uBOn < 0.5 || edgeDist(cameraPosition) <= 0.0) discard;
        vec3 m = normalize(vWorld - (uBA - uBN * uBW));
        vec3 d = normalize(vWorld - cameraPosition);
        float cosI = -dot(d, m);
        if (cosI <= 0.0) discard;
        vec3 r = reflect(d, m);
        vec3 col = vec3(0.0);
        float s = abs(r.y) > 1e-6 ? (uGridOrigin.y - vWorld.y) / r.y : -1.0;
        if (s > 0.0 && uOpacity > 0.0) {
          vec2 g = (vWorld.xz + r.xz * s - uGridOrigin.xz) / uGridScale;
          vec2 gs = g / uSpacing;
          vec2 gd = abs(fract(gs - 0.5) - 0.5) / (fwidth(gs) * uPixelRatio);
          float line = 1.0 - min(min(gd.x, gd.y), 1.0);
          float fade = 1.0 - smoothstep(uExtent * 0.35, uExtent, length(g));
          col += uColor * line * fade * 0.32 * uOpacity;
        }
        // Near its rim a convex mirror shows the whole sky behind it squeezed
        // into a thin ring. Points cannot be squeezed that small, so the ring
        // is drawn as a glow of starlight smeared into arcs along the rim (an
        // exaggeration in brightness, true in shape). The rest of the disk
        // shows only the reflected points, drawn by the other layers.
        vec3 around = normalize(m + d * cosI);
        float arcs = rimNoise(around * 7.0 + d * cosI * 55.0) * 0.6 + rimNoise(around * 19.0 + 5.0 + d * cosI * 140.0) * 0.4;
        float warmth = rimNoise(around * 3.0 + 9.0 + d * cosI * 20.0);
        vec3 starlight = mix(uRimColor, vec3(1.0, 0.8, 0.58), 0.75 * warmth);
        col += starlight * uRim * pow(1.0 - cosI, 3.0) * (0.25 + 2.6 * arcs * arcs);
        gl_FragColor = vec4(col * edgeReflectance(cosI) * uTint, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}
