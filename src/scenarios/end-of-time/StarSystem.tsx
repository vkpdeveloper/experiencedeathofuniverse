import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  type Group,
  Matrix4,
  type Mesh,
  Quaternion,
  RingGeometry,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  Vector4,
} from 'three'
import { smoothstep } from '../../engine/mapping'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { getProgress } from '../../engine/timeline'
import { cutUniforms, CUT_GLSL, EDGE_GLSL } from './cut'
import { NOISE_GLSL, RIM_GLSL } from './glsl'
import {
  AU_IN_KPC,
  FREEZE,
  LAST_VIEW,
  planetPeriodYears,
  smear,
  starDirection,
  starLuminosity,
  SYSTEM,
  systemPosition,
  turn,
  viewDirection,
  yearsAt,
  yearsLeft,
  yearsPerSecond,
} from './model'

// A Sun-like star with a giant planet, its rings and moons, seen from the
// planet's own frame (the planet stays put and the star drifts around it, as
// it would for a camera travelling with the planet). Units inside the group
// are AU; the group is scaled to kpc. Sizes and orbits of the planet, rings
// and moons are true to scale relative to each other.
//
// None of this ending's shaders use the logarithmic depth chunks. Log depth
// is log2(1 + w), which is flat for small w, and the camera sits about 3e-6
// kpc from the planet: the whole system would land in two depth steps.
// Plain perspective depth (near plane 1e-6) resolves it easily, and nothing
// farther away writes depth.

const R_P = SYSTEM.radiusAu
const SOLAR_RADIUS_AU = 6.957e8 / 1.495978707e11
const SUN_TEFF = 5772 // K, IAU 2015 nominal
const MAX_MOONS = 5

/**
 * The planet's frame in the galaxy, set so that the last view (the one time
 * stops on) sees the planet leaning across the screen with the camera almost
 * level: the same picture on every visit, whatever the seed chose.
 */
const planetQuaternion = (() => {
  const view = new Vector3(...viewDirection(FREEZE, LAST_VIEW.azimuth, LAST_VIEW.elevation))
  const pole = new Vector3(0, 1, 0)
  const sinE = view.dot(pole)
  // The camera, in the galaxy: a little above level, heading picked by the seed.
  const lift = 0.14
  const back = new Vector3(Math.cos(SYSTEM.heading) * Math.cos(lift), Math.sin(lift), Math.sin(SYSTEM.heading) * Math.cos(lift))
  const right = new Vector3(0, 1, 0).cross(back).normalize()
  const up = back.clone().cross(right)
  const poleWorld = back
    .clone()
    .multiplyScalar(sinE)
    .addScaledVector(up, Math.cos(SYSTEM.lean) * Math.sqrt(1 - sinE * sinE))
    .addScaledVector(right, Math.sin(SYSTEM.lean) * Math.sqrt(1 - sinE * sinE))
  const basis = (a: Vector3, toward: Vector3) => {
    const b = toward.clone().addScaledVector(a, -toward.dot(a)).normalize()
    return new Matrix4().makeBasis(a, b, a.clone().cross(b))
  }
  return new Quaternion().setFromRotationMatrix(basis(poleWorld, back).multiply(basis(pole, view).transpose()))
})()
const planetQuaternionInverse = planetQuaternion.clone().invert()

/** Direction from the planet to a viewpoint (see viewDirection), in the galaxy's frame. */
export const planetView = (p: number, azimuthDeg: number, elevationDeg: number) =>
  new Vector3(...viewDirection(p, azimuthDeg, elevationDeg)).applyQuaternion(planetQuaternion)

export const PLANET_RADIUS_KPC = R_P * AU_IN_KPC

const OBLATE_GLSL = /* glsl */ `
  const vec3 OBLATE = vec3(1.0, ${SYSTEM.oblateness.toFixed(4)}, 1.0);
`

// The rings, after Saturn's (radii in planet radii): the thin C ring, the
// dense B ring, the Cassini division, the A ring with the Encke gap, and the
// thread of the F ring. Finer structure fades out before it would alias.
const RING_GLSL = /* glsl */ `
  uniform float uRingBrightness;
  float rhash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
  float rnoise(float x) {
    float i = floor(x);
    float f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(rhash(i), rhash(i + 1.0), f);
  }
  float span(float a, float b, float w, float r) {
    return smoothstep(a - w, a + w, r) * (1.0 - smoothstep(b - w, b + w, r));
  }
  // Ringlets and density waves at three scales (0..1), each fading to its
  // average before it would be finer than a pixel. fw is the radius one pixel covers.
  float grooves(float r, float fw) {
    float coarse = 1.0 - clamp(fw * 30.0, 0.0, 1.0);
    float fine = 1.0 - clamp(fw * 110.0, 0.0, 1.0);
    return 0.45 * rnoise(r * 36.0) + mix(0.15, 0.3 * rnoise(r * 150.0), coarse) + mix(0.125, 0.25 * rnoise(r * 560.0), fine);
  }
  // How much the rings block: 0 = clear, 1 = solid.
  float ringDensity(float r, float fw) {
    float n = grooves(r, fw);
    float w = max(0.003, fw);
    float d = 0.0;
    d += (0.05 + 0.11 * rnoise(r * 55.0 + 7.0)) * span(1.24, 1.525, w, r);
    d += (0.6 + 0.4 * n) * span(1.527, 1.95, w, r) * mix(0.7, 1.0, smoothstep(1.53, 1.68, r));
    d += (0.03 + 0.05 * rnoise(r * 90.0)) * span(1.95, 2.025, w, r);
    d += (0.34 + 0.24 * n) * span(2.027, 2.27, w, r);
    d *= 1.0 - 0.95 * span(2.2125, 2.2185, max(0.0012, fw * 0.5), r);
    float f = (r - 2.326) / max(0.004, fw);
    d += 0.22 * exp(-f * f);
    return clamp(d * uRingBrightness, 0.0, 1.0);
  }
`

const sharedPlanetUniforms = {
  ...cutUniforms,
  uLight: { value: new Vector3(1, 0, 0) },
  uOrbitAxis: { value: new Vector3(0, 1, 0) },
  uLightSmear: { value: 0 },
  uFlux: { value: 1 },
  /** Turn of the planet, radians. */
  uSpin: { value: 0 },
  /** 1 while the planet's turning can be followed, 0 once it is a blur. */
  uDetail: { value: 1 },
  /** Camera, in planet radii. */
  uCam: { value: new Vector3() },
  uRimWidth: { value: PLANET_RADIUS_KPC * 0.012 },
}

function createPlanetMaterial() {
  const c = SYSTEM.palette
  return new ShaderMaterial({
    uniforms: {
      ...sharedPlanetUniforms,
      uRingBrightness: { value: SYSTEM.ringBrightness },
      uC0: { value: new Vector3(...c[0]) },
      uC1: { value: new Vector3(...c[1]) },
      uC2: { value: new Vector3(...c[2]) },
      uC3: { value: new Vector3(...c[3]) },
      /** Moons: position in planet radii, radius. */
      uMoons: { value: Array.from({ length: MAX_MOONS }, () => new Vector4(0, 0, 0, 0)) },
      /** Counts up through lightning frames; whole numbers pick which storms flash. */
      uFlash: { value: 0 },
      uStorms: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vView;
      varying vec3 vNormalView;
      void main() {
        vN = normalize(position);
        vNormalView = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vView = mv.xyz;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      ${CUT_GLSL}
      ${EDGE_GLSL}
      ${NOISE_GLSL}
      ${RIM_GLSL}
      ${RING_GLSL}
      ${OBLATE_GLSL}
      uniform vec3 uLight;
      uniform vec3 uOrbitAxis;
      uniform float uLightSmear;
      uniform float uFlux;
      uniform float uRimWidth;
      uniform float uSpin;
      uniform float uDetail;
      uniform vec3 uC0, uC1, uC2, uC3;
      uniform vec4 uMoons[${MAX_MOONS}];
      uniform float uFlash;
      uniform float uStorms;
      varying vec3 vN;
      varying vec3 vView;
      varying vec3 vNormalView;

      // Belts and zones: wide and narrow bands of uneven width.
      float belts(float lat) {
        return 0.5 * rnoise(lat * 4.6 + 11.0) + 0.32 * rnoise(lat * 11.5 + 23.0) + 0.18 * rnoise(lat * 27.0 + 37.0);
      }
      // A long-lived oval storm: 0 outside, 1 at its eye, with the clouds wound around it.
      float oval(vec3 q, vec3 at, float size, out vec2 swirl) {
        vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), at));
        vec3 north = cross(at, east);
        vec3 d = q - at;
        vec2 uv = vec2(dot(d, east) / (size * 1.75), dot(d, north) / size);
        float e = dot(uv, uv);
        float a = 3.2 * (1.0 - smoothstep(0.0, 1.6, e));
        swirl = mat2(cos(a), -sin(a), sin(a), cos(a)) * uv;
        return 1.0 - smoothstep(0.55, 1.0, e);
      }

      void main() {
        float side = cutSide(vView);
        if (side > 0.0) discard;
        if (!gl_FrontFacing) {
          gl_FragColor = vec4(EDGE_COLOR, 1.0);
          return;
        }
        vec3 n = normalize(vN);
        vec3 P = n * OBLATE;
        vec3 N = normalize(n / OBLATE);
        float cs = cos(uSpin), sn = sin(uSpin);
        vec3 q = vec3(cs * n.x - sn * n.z, n.y, sn * n.x + cs * n.z);

        // Clouds: bands whose edges curl into each other, streaked along the wind.
        float curl = (fbm(q * vec3(2.4, 7.0, 2.4) + 3.0) - 0.5) * uDetail;
        float lat = n.y + curl * 0.085;
        float b = belts(lat + 0.012 * sin(lat * 60.0 + curl * 9.0) * uDetail);
        vec3 albedo = mix(uC1, uC0, smoothstep(0.3, 0.52, b));
        albedo = mix(albedo, uC2, smoothstep(0.56, 0.78, b) * 0.8);
        albedo = mix(albedo, uC3, smoothstep(0.6, 0.97, abs(n.y)) * 0.8);
        float streaks = mix(0.5, fbm(q * vec3(4.5, 38.0, 4.5) + curl * 3.0), uDetail);
        albedo *= 0.74 + 0.52 * streaks;
        if (uDetail > 0.0) {
          vec2 sw;
          float o = oval(q, vec3(0.62, -0.36, 0.697), 0.15, sw);
          albedo = mix(albedo, mix(uC1, vec3(0.62, 0.3, 0.2), 0.55) * (0.7 + 0.6 * fbm(vec3(sw * 3.0, 1.0))), o * uDetail * 0.85);
          o = oval(q, vec3(-0.71, 0.5, -0.5), 0.07, sw);
          albedo = mix(albedo, uC2 * (0.85 + 0.4 * fbm(vec3(sw * 3.0, 5.0))), o * uDetail * 0.8);
          o = oval(q, vec3(-0.2, -0.6, -0.775), 0.055, sw);
          albedo = mix(albedo, uC2 * (0.85 + 0.4 * fbm(vec3(sw * 3.0, 9.0))), o * uDetail * 0.8);
        }
        albedo = mix(vec3(dot(albedo, vec3(0.3, 0.55, 0.15))), albedo, 1.25);

        // Starlight. A deep atmosphere has no hard edge between day and
        // night: light leaks a little way past it, reddened.
        float ndl = dot(N, uLight);
        float direct = max(ndl + 0.05, 0.0) / 1.05 * smoothstep(-0.05, 0.12, ndl);
        vec3 h = P - (P.y / uLight.y) * uLight;
        float hr = length(h.xz);
        float shade = 1.0;
        // The rings' shadow falls on the half of the planet away from the star's side of them.
        if (P.y * uLight.y < 0.0) shade = 1.0 - 0.92 * ringDensity(hr, fwidth(hr));
        // Moons' shadows.
        for (int i = 0; i < ${MAX_MOONS}; i++) {
          vec3 m = uMoons[i].xyz - P;
          float along = dot(m, uLight);
          float d = length(m - along * uLight);
          shade *= 1.0 - 0.94 * step(0.0, along) * (1.0 - smoothstep(uMoons[i].w * 0.7, uMoons[i].w * 1.4, d));
        }
        // Smeared: the star has circled many times during this frame.
        float along = dot(N, uOrbitAxis);
        float around = sqrt(max(1.0 - along * along, 0.0)) / 3.14159;
        float light = mix(direct * shade, around, uLightSmear);
        float mu = max(dot(normalize(vNormalView), normalize(-vView)), 0.0);
        light *= 0.42 + 0.58 * sqrt(mu);
        vec3 tint = mix(vec3(1.0, 0.58, 0.34), vec3(1.0), max(smoothstep(-0.02, 0.22, ndl), uLightSmear));
        vec3 col = albedo * tint * light * uFlux;
        // Haze along the sunlit limb.
        col += vec3(0.6, 0.7, 0.9) * 0.1 * pow(1.0 - mu, 3.0) * light * uFlux;

        float night = (1.0 - smoothstep(-0.12, 0.03, ndl)) * (1.0 - uLightSmear);
        // The night side is lit by the rings: brightly by their sunlit face, faintly through them.
        float facing = N.y * sign(uLight.y);
        float ringshine = mix(0.01, 0.075, smoothstep(-0.15, 0.4, facing)) * sqrt(abs(uLight.y)) * (1.0 - abs(N.y) * 0.5);
        col += albedo * vec3(1.0, 0.92, 0.8) * ringshine * night * uFlux * uRingBrightness;

        // Lightning: storm cells in a few bands of latitude, each flash one frame of the film long.
        if (night * uStorms > 0.0) {
          vec2 g = vec2(atan(q.z, q.x), asin(clamp(q.y, -1.0, 1.0))) * 14.0;
          vec2 cell = floor(g);
          vec2 f = fract(g) - 0.5 - (vec2(hash3(vec3(cell, 1.7)), hash3(vec3(cell, 5.3))) - 0.5) * 0.5;
          float alley = smoothstep(0.5, 0.7, rnoise(q.y * 8.0 + 4.0));
          float on = step(0.982, hash3(vec3(cell, floor(uFlash)))) + step(0.988, hash3(vec3(cell + 31.0, floor(uFlash * 0.37))));
          float d2 = dot(f, f);
          // The bolt itself, and the cloud deck lit from inside around it.
          float flash = (exp(-d2 * 150.0) * 9.0 + exp(-d2 * 24.0) * 0.45) * min(on, 1.0) * alley;
          col += vec3(0.62, 0.76, 1.0) * flash * night * uStorms * (0.3 + 0.7 * mu);
        }

        col = mix(col, vec3(0.5), edgeRim(side, uRimWidth));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: DoubleSide,
  })
}

/** The thin glowing line of air past the planet's edge. It also softens the edge. */
function createAirMaterial() {
  return new ShaderMaterial({
    uniforms: { ...sharedPlanetUniforms },
    vertexShader: /* glsl */ `
      varying vec3 vP;
      varying vec3 vView;
      void main() {
        vP = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vView = mv.xyz;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      ${CUT_GLSL}
      ${OBLATE_GLSL}
      uniform vec3 uLight;
      uniform vec3 uCam;
      uniform float uLightSmear;
      uniform float uFlux;
      varying vec3 vP;
      varying vec3 vView;
      void main() {
        if (cutSide(vView) > 0.0) discard;
        // In the space where the planet is a unit sphere: how far the line of sight passes from it.
        vec3 cam = uCam / OBLATE;
        vec3 ray = normalize(vP - cam);
        vec3 nearest = cam - dot(cam, ray) * ray;
        float miss = length(nearest);
        // Sharper than a pixel would alias; no thinner than that.
        float height = max(0.0035, fwidth(miss) * 1.2);
        float glow = exp(-max(miss - 1.0, 0.0) / height) * step(1.0, miss);
        float ndl = dot(normalize(nearest * OBLATE), uLight);
        float lit = mix(smoothstep(-0.2, 0.3, ndl), 0.4, uLightSmear);
        vec3 tint = mix(vec3(1.0, 0.45, 0.2), vec3(0.8, 0.88, 1.0), smoothstep(-0.1, 0.5, ndl + uLightSmear));
        gl_FragColor = vec4(tint * glow * lit * uFlux * 0.55, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: BackSide,
    blending: AdditiveBlending,
  })
}

function createRingMaterial() {
  return new ShaderMaterial({
    uniforms: {
      ...sharedPlanetUniforms,
      uRingBrightness: { value: SYSTEM.ringBrightness },
    },
    vertexShader: /* glsl */ `
      varying vec3 vP;
      varying vec3 vView;
      void main() {
        vP = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vView = mv.xyz;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      ${CUT_GLSL}
      ${RIM_GLSL}
      ${RING_GLSL}
      ${OBLATE_GLSL}
      uniform vec3 uLight;
      uniform vec3 uCam;
      uniform float uLightSmear;
      uniform float uFlux;
      uniform float uRimWidth;
      uniform float uSpin;
      uniform float uDetail;
      varying vec3 vP;
      varying vec3 vView;
      void main() {
        float side = cutSide(vView);
        if (side > 0.0) discard;
        float r = length(vP.xz);
        float fw = fwidth(r);
        float dens = ringDensity(r, fw);
        if (dens < 0.003) discard;

        // Ice, cleanest in the B ring, darker and dustier in the C ring and the gaps.
        vec3 ice = mix(vec3(0.5, 0.44, 0.38), vec3(0.95, 0.85, 0.7), smoothstep(1.5, 1.58, r));
        ice = mix(ice, vec3(0.6, 0.55, 0.5), span(1.95, 2.026, 0.004, r));
        ice = mix(ice, vec3(0.84, 0.79, 0.72), smoothstep(2.02, 2.04, r));
        // Dense rings all reflect alike, so what shows there is how clean each ringlet's ice is.
        ice *= 0.62 + 0.62 * grooves(r * 1.7 + 3.0, fw * 1.7);
        float dust = clamp(1.0 - dens * 2.5, 0.0, 1.0);

        vec3 V = normalize(uCam - vP);
        float mu = max(abs(V.y), 0.04);
        float mu0 = max(abs(uLight.y), 0.04);
        // A sheet of scatterers: light reflected off the sunlit face, or
        // filtering through to the other, brightest where the ring is thin.
        float tau = dens * 2.4;
        float path = tau * (1.0 / mu0 + 1.0 / mu);
        float reflected = mu0 / (mu0 + mu) * (1.0 - exp(-path));
        float through = mu0 / (mu0 + mu) * path * exp(-0.5 * path) * 0.8;
        bool sunlitFace = uLight.y * V.y > 0.0;
        float sheet = sunlitFace ? reflected : through;
        // Boulders shine back toward the star; dust throws light forward.
        float toward = dot(V, uLight);
        float phase = 0.78 + 0.3 * toward + 2.2 * dust * pow(max(-toward, 0.0), 6.0);
        float lit = mix(sheet * phase * 1.5, 0.3 * (1.0 - exp(-tau * 3.0)), uLightSmear);

        // The planet's shadow, with a sunset-red edge from light bent through its air.
        float along = dot(vP, uLight);
        float miss = length((vP - along * uLight) / OBLATE);
        float shadow = along < 0.0 ? smoothstep(0.985, 1.02, miss) : 1.0;
        vec3 dusk = along < 0.0 ? mix(vec3(1.0, 0.45, 0.22), vec3(1.0), smoothstep(1.0, 1.03, miss)) : vec3(1.0);
        // Smeared, the shadow has swept all the way round and is nowhere.
        vec3 reaching = mix(dusk * shadow, vec3(1.0), uLightSmear);

        // Spokes: dark smudges that ride around the B ring with the planet's magnetic field.
        float cs = cos(uSpin), sn = sin(uSpin);
        float a = atan(sn * vP.x + cs * vP.z, cs * vP.x - sn * vP.z);
        float spoke = pow(rnoise(a * 9.0 + (r - 1.7) * 3.0 + 40.0), 4.0) * rnoise(r * 13.0 + a * 3.0) * span(1.6, 1.9, 0.05, r) * uDetail;
        lit *= 1.0 - 0.3 * spoke;

        vec3 col = ice * (lit * reaching + 0.004) * uFlux;
        float alpha = clamp(1.0 - exp(-tau / mu), 0.0, 0.97);
        float rim = edgeRim(side, uRimWidth);
        col = mix(col, vec3(0.5), rim);
        alpha = max(alpha, rim * 0.8);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  })
}

function createMoonMaterial(color: readonly [number, number, number], seed: number) {
  return new ShaderMaterial({
    uniforms: {
      ...sharedPlanetUniforms,
      uColor: { value: new Vector3(...color) },
      uEclipse: { value: 1 },
      uSeed: { value: seed },
      uRimWidth: { value: PLANET_RADIUS_KPC * 0.003 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vView;
      void main() {
        vN = normalize(position);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vView = mv.xyz;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      ${CUT_GLSL}
      ${EDGE_GLSL}
      ${NOISE_GLSL}
      ${RIM_GLSL}
      uniform vec3 uLight;
      uniform float uFlux;
      uniform float uRimWidth;
      uniform vec3 uColor;
      uniform float uEclipse;
      uniform float uSeed;
      varying vec3 vN;
      varying vec3 vView;
      void main() {
        float side = cutSide(vView);
        if (side > 0.0) discard;
        if (!gl_FrontFacing) {
          gl_FragColor = vec4(EDGE_COLOR, 1.0);
          return;
        }
        vec3 n = normalize(vN);
        vec3 albedo = uColor * (0.7 + 0.6 * fbm(n * 5.0 + uSeed));
        float light = max(dot(n, uLight), 0.0) * uEclipse;
        vec3 col = albedo * light * uFlux * 1.2;
        col = mix(col, vec3(0.5), edgeRim(side, uRimWidth));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: DoubleSide,
  })
}

/** The star as a glowing point: a true-size disk plus the glare around it. */
function createStarMaterial() {
  const [r, g, b] = blackbodyRgb(SUN_TEFF)
  return new ShaderMaterial({
    uniforms: {
      ...cutUniforms,
      uColor: { value: new Vector3(r, g, b) },
      uRadius: { value: SOLAR_RADIUS_AU * AU_IN_KPC },
      uIntensity: { value: 1 },
      uViewportHeight: { value: 1000 },
      uPixelRatio: { value: 1 },
    },
    vertexShader: /* glsl */ `
      ${CUT_GLSL}
      uniform float uRadius;
      uniform float uViewportHeight;
      uniform float uPixelRatio;
      varying float vPx;
      varying float vSize;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        // Everything below is in CSS pixels, so the glare looks the same on any screen.
        vPx = uRadius * projectionMatrix[1][1] * uViewportHeight * 0.5 / max(-mv.z, 1e-12) / uPixelRatio;
        vSize = clamp(vPx * 40.0, 90.0, 500.0);
        gl_PointSize = vSize * uPixelRatio;
        if (cutSide(mv.xyz) > 0.0 || mv.z > 0.0) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          gl_PointSize = 0.0;
        }
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uIntensity;
      varying float vPx;
      varying float vSize;
      void main() {
        float r = length(gl_PointCoord - 0.5) * vSize;
        float radius = max(vPx, 0.8);
        // Keep the disk's total light constant when it is smaller than a pixel.
        float disk = (1.0 - smoothstep(radius - 0.6, radius + 0.6, r)) * min(1.0, vPx * vPx / 0.64 + 0.15);
        float glare = 0.5 * exp(-r / (radius * 1.6 + 1.5)) + 0.05 * exp(-r / (radius * 7.0 + 10.0));
        float fade = 1.0 - smoothstep(0.4, 0.5, length(gl_PointCoord - 0.5));
        gl_FragColor = vec4(uColor * uIntensity * (disk * 6.0 + glare) * fade, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

/** Thin additive loop, used for long-exposure orbit trails. */
function createTrailMaterial(color: [number, number, number]) {
  return new ShaderMaterial({
    uniforms: { ...cutUniforms, uColor: { value: new Vector3(...color) }, uOpacity: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec3 vView;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vView = mv.xyz;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      ${CUT_GLSL}
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec3 vView;
      void main() {
        if (cutSide(vView) > 0.0) discard;
        gl_FragColor = vec4(uColor * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

function circleGeometry(segments = 256) {
  const positions = new Float32Array(segments * 3)
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2
    positions.set([Math.cos(a), 0, Math.sin(a)], i * 3)
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(positions, 3))
  return g
}

/** Lightning frames per hour of the planet's time: about nine a second at the film's slowest. */
const FLASHES_PER_HOUR = 9
const HOURS_PER_YEAR = 365.25 * 24

const tmpStar = new Vector3()
const tmpCam = new Vector3()

export function StarSystem() {
  const system = useRef<Group>(null)
  const moonMeshes = useRef<(Mesh | null)[]>([])
  const assets = useMemo(() => {
    const sphere = new SphereGeometry(1, 128, 96)
    const moonSphere = new SphereGeometry(1, 48, 32)
    const ring = new RingGeometry(1.22, 2.36, 384, 4).rotateX(-Math.PI / 2)
    const circle = circleGeometry()
    const star = new BufferGeometry()
    star.setAttribute('position', new BufferAttribute(new Float32Array(3), 3))
    const starRgb = blackbodyRgb(SUN_TEFF)
    return {
      sphere,
      moonSphere,
      ring,
      circle,
      star,
      planet: createPlanetMaterial(),
      air: createAirMaterial(),
      ringMaterial: createRingMaterial(),
      starMaterial: createStarMaterial(),
      starTrail: createTrailMaterial([starRgb[0] * 2, starRgb[1] * 2, starRgb[2] * 2]),
      moons: SYSTEM.moons.map((m, i) => ({
        material: createMoonMaterial(m.color, i * 7.31),
        trail: createTrailMaterial([0.5, 0.48, 0.44]),
      })),
    }
  }, [])

  useEffect(
    () => () => {
      for (const g of [assets.sphere, assets.moonSphere, assets.ring, assets.circle, assets.star]) g.dispose()
      for (const m of [assets.planet, assets.air, assets.ringMaterial, assets.starMaterial, assets.starTrail]) m.dispose()
      for (const m of assets.moons) {
        m.material.dispose()
        m.trail.dispose()
      }
    },
    [assets],
  )

  useFrame((state) => {
    const group = system.current
    if (!group) return
    const p = getProgress()
    const years = yearsAt(p)
    const [x, y, z] = systemPosition(years)
    group.position.set(x, y, z)
    // Skip all of this when the camera is far away (it would be sub-pixel).
    group.visible = state.camera.position.distanceTo(group.position) < 0.2
    if (!group.visible) return

    const luminosity = starLuminosity(years)
    const light = tmpStar.set(...starDirection(p))
    assets.star.attributes.position.setXYZ(0, light.x * SYSTEM.orbitAu, light.y * SYSTEM.orbitAu, light.z * SYSTEM.orbitAu)
    assets.star.attributes.position.needsUpdate = true
    assets.starMaterial.uniforms.uRadius.value = SOLAR_RADIUS_AU * Math.sqrt(luminosity) * AU_IN_KPC
    assets.starMaterial.uniforms.uIntensity.value = 2.2 * luminosity
    assets.starMaterial.uniforms.uViewportHeight.value = state.size.height * state.viewport.dpr
    assets.starMaterial.uniforms.uPixelRatio.value = state.viewport.dpr

    const orbitSmear = smear(p, planetPeriodYears)
    assets.starTrail.uniforms.uOpacity.value = orbitSmear * 0.5
    assets.starMaterial.uniforms.uIntensity.value *= 1 - orbitSmear

    const u = sharedPlanetUniforms
    u.uLight.value.copy(light)
    u.uOrbitAxis.value.set(0, Math.cos(SYSTEM.obliquity), Math.sin(SYSTEM.obliquity))
    u.uLightSmear.value = orbitSmear
    u.uFlux.value = 0.62 * luminosity
    u.uSpin.value = 2 * Math.PI * turn(p, SYSTEM.dayYears)
    u.uDetail.value = 1 - smear(p, SYSTEM.dayYears)
    u.uCam.value
      .copy(state.camera.position)
      .sub(group.position)
      .applyQuaternion(planetQuaternionInverse)
      .divideScalar(PLANET_RADIUS_KPC)

    // Lightning keeps time from the end, so the flashes alight at the last
    // instant are a frame of their own, and stay lit.
    const hoursPerSecond = yearsPerSecond(p) * HOURS_PER_YEAR
    assets.planet.uniforms.uFlash.value = -yearsLeft(p) * HOURS_PER_YEAR * FLASHES_PER_HOUR
    // Past a few days a second the storms are a blur too faint to see.
    assets.planet.uniforms.uStorms.value = p >= FREEZE ? 1 : 1 - smoothstep(24, 240, hoursPerSecond)

    const shadows: Vector4[] = assets.planet.uniforms.uMoons.value
    SYSTEM.moons.forEach((moon, i) => {
      const mesh = moonMeshes.current[i]
      if (!mesh) return
      const a = 2 * Math.PI * turn(p, moon.periodYears, moon.phase)
      const mx = Math.cos(a) * moon.distance
      const mz = -Math.sin(a) * moon.distance
      mesh.position.set(mx * R_P, 0, mz * R_P)
      // True moons are a pixel or two across from here; keep them at least
      // ~2.5 px in radius so their motion (and its stopping) can be seen.
      const distance = state.camera.position.distanceTo(mesh.getWorldPosition(tmpCam))
      const minRadius = (distance * 2.5 * 2) / (state.camera.projectionMatrix.elements[5] * state.size.height)
      mesh.scale.setScalar(Math.max(moon.radius * R_P, minRadius / AU_IN_KPC))
      const s = smear(p, moon.periodYears)
      mesh.visible = s < 0.5
      assets.moons[i].trail.uniforms.uOpacity.value = s * 0.09
      // A moon circling many times a frame casts no shadow to speak of.
      shadows[i].set(mx, 0, mz, s > 0 ? 0 : moon.radius)
      // In the planet's shadow? (ray from the moon toward the star hits the planet)
      const b = mx * light.x + mz * light.z
      const miss = Math.sqrt(Math.max(moon.distance ** 2 - b * b, 0))
      assets.moons[i].material.uniforms.uEclipse.value = b < 0 ? Math.min(1, Math.max(0, (miss - 0.97) / 0.06)) : 1
    })
  })

  const oblate: [number, number, number] = [R_P, R_P * SYSTEM.oblateness, R_P]
  return (
    <group ref={system} quaternion={planetQuaternion} scale={AU_IN_KPC}>
      <points geometry={assets.star} material={assets.starMaterial} frustumCulled={false} />
      <lineLoop
        geometry={assets.circle}
        material={assets.starTrail}
        rotation={[SYSTEM.obliquity, 0, 0]}
        scale={SYSTEM.orbitAu}
        frustumCulled={false}
      />
      <mesh geometry={assets.sphere} material={assets.planet} scale={oblate} />
      <mesh geometry={assets.sphere} material={assets.air} scale={oblate.map((r) => r * 1.03) as typeof oblate} renderOrder={2} />
      <mesh geometry={assets.ring} material={assets.ringMaterial} scale={R_P} renderOrder={1} />
      {SYSTEM.moons.map((moon, i) => (
        <group key={i}>
          <mesh
            ref={(m) => {
              moonMeshes.current[i] = m
            }}
            geometry={assets.moonSphere}
            material={assets.moons[i].material}
            scale={moon.radius * R_P}
          />
          <lineLoop geometry={assets.circle} material={assets.moons[i].trail} scale={moon.distance * R_P} renderOrder={2} />
        </group>
      ))}
    </group>
  )
}
