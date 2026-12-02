import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { Color, DoubleSide, ShaderMaterial, SphereGeometry, Vector3, Vector4, type Mesh } from 'three'
import { heroDir, lastSpotDir, MAX_RINGS, MAX_SPOTS, ringFamilies, skySpots } from './catalog'
import { frame } from './director'

// The sky at infinity: first the faint glow of an empty, light-only universe,
// then the same glow re-measured until it is the next aeon's Big Bang, then
// that aeon's own background light cooling to an orange glow, with our black
// holes printed on it as warm spots (Hawking points) and rings. At the end the
// new aeon reaches its own "today", and its 2.7 K sky is shown the way Planck
// maps ours: in false colour, red warm and blue cool.
//
// While only light is left the glow has no scale. It is drawn as the same
// pattern at every magnification, on a stereographic (angle-preserving) map of
// the sky around the hero rings, so it can shrink toward that point forever
// while the rings, which are angles, never change size.

const rings = ringFamilies.flatMap((f) => f.radii.map((r) => ({ dir: f.dir, radius: r }))).slice(0, MAX_RINGS)

// Ashima Arts / Stefan Gustavson 3D simplex noise (MIT).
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
`

/** Layers of the scale-free glow: each is the layer before at twice the detail. */
const LAYERS = 6

/** Two unit vectors square to `n` and to each other. */
function tangents(n: Vector3) {
  const e1 = new Vector3(0, 1, 0).cross(n)
  if (e1.lengthSq() < 1e-4) e1.set(1, 0, 0).cross(n)
  e1.normalize()
  return [e1, new Vector3().crossVectors(n, e1)]
}

function createMaterial() {
  const spots = Array.from({ length: MAX_SPOTS }, (_, i) => {
    const s = skySpots[i]
    return s ? new Vector4(...s.dir, s.radius) : new Vector4(0, 0, 1, 0)
  })
  const spotStrength = Array.from({ length: MAX_SPOTS }, (_, i) => skySpots[i]?.strength ?? 0)
  const ringUniform = Array.from({ length: MAX_RINGS }, (_, i) => {
    const r = rings[i]
    return r ? new Vector4(...r.dir, r.radius) : new Vector4(0, 0, 1, 0)
  })
  const axis = new Vector3(...heroDir)
  const [e1, e2] = tangents(axis)
  return new ShaderMaterial({
    uniforms: {
      uColor: { value: new Color() },
      uWarm: { value: new Color() },
      uCool: { value: new Color() },
      uIntensity: { value: 0 },
      uMottle: { value: 0 },
      uFlow: { value: 0 },
      uOctaves: { value: 0 },
      uVeins: { value: 0 },
      uWhiteRadius: { value: 0 },
      uWhiteLevel: { value: 0 },
      uImprint: { value: 0 },
      uTime: { value: 0 },
      uDrift: { value: 0 },
      uMicro: { value: 0 },
      uMagnify: { value: 1 },
      uFocus: { value: new Vector3(...lastSpotDir) },
      uAxis: { value: axis },
      uE1: { value: e1 },
      uE2: { value: e2 },
      uSpots: { value: spots },
      uSpotStrength: { value: spotStrength },
      uSpotCount: { value: skySpots.length },
      uRings: { value: ringUniform },
      uRingCount: { value: rings.length },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        // Direction only: the sky never gets closer, whatever the zoom.
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${NOISE}
      uniform vec3 uColor;
      uniform vec3 uWarm;
      uniform vec3 uCool;
      uniform float uIntensity;
      uniform float uMottle;
      uniform float uFlow;
      uniform float uOctaves;
      uniform float uVeins;
      uniform float uWhiteRadius;
      uniform float uWhiteLevel;
      uniform float uImprint;
      uniform float uTime;
      uniform float uDrift;
      uniform float uMicro;
      uniform float uMagnify;
      uniform vec3 uFocus;
      uniform vec3 uAxis;
      uniform vec3 uE1;
      uniform vec3 uE2;
      uniform vec4 uSpots[${MAX_SPOTS}];
      uniform float uSpotStrength[${MAX_SPOTS}];
      uniform int uSpotCount;
      uniform vec4 uRings[${MAX_RINGS}];
      uniform int uRingCount;
      varying vec3 vDir;
      // Planck's map colours: cold dark blue through cream to warm red.
      vec3 planck(float t) {
        t = clamp(t, 0.0, 1.0);
        vec3 c = mix(vec3(0.0, 0.03, 0.3), vec3(0.08, 0.42, 0.95), smoothstep(0.0, 0.3, t));
        c = mix(c, vec3(0.95, 0.9, 0.78), smoothstep(0.3, 0.52, t));
        c = mix(c, vec3(1.0, 0.5, 0.08), smoothstep(0.52, 0.75, t));
        return mix(c, vec3(0.7, 0.04, 0.02), smoothstep(0.75, 1.0, t));
      }
      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
      }
      void main() {
        vec3 d = normalize(vDir);
        // Final push-in: magnify the sky around the last Hawking point.
        float c0 = clamp(dot(d, uFocus), -1.0, 1.0);
        vec3 side = d - uFocus * c0;
        float sl = length(side);
        if (uMagnify > 1.0 && sl > 1e-5) {
          float th = acos(c0) / uMagnify;
          d = uFocus * cos(th) + side / sl * sin(th);
        }

        vec3 col = vec3(0.0);
        float fine = 0.0;
        float spot = 0.0;
        float ring = 0.0;

        // Stereographic map around the vanishing point (|u| ~ angle from it).
        float ca = dot(d, uAxis);
        vec2 u = 2.0 * vec2(dot(d, uE1), dot(d, uE2)) / max(1.0 + ca, 0.08);
        float ur = length(u);

        if (uFlow < 1.0 || uMicro > 0.0) {
          // Degree-scale lumps, like the real background glow. The pattern drifts
          // slowly with progress, as the sphere we see it on moves outward.
          vec3 dd = d + uDrift * vec3(0.9, 0.3, 0.6);
          fine = snoise(dd * 7.0) * 0.45 + snoise(dd * 19.0 - uDrift) * 0.33 + snoise(dd * 48.0) * 0.22;
        }
        if (uImprint > 0.0) {
          for (int i = 0; i < ${MAX_SPOTS}; i++) {
            if (i >= uSpotCount) break;
            float c = dot(d, uSpots[i].xyz);
            float r = uSpots[i].w;
            spot += uSpotStrength[i] * smoothstep(cos(r), cos(r * 0.35), c);
          }
          for (int i = 0; i < ${MAX_RINGS}; i++) {
            if (i >= uRingCount) break;
            float a = acos(clamp(dot(d, uRings[i].xyz), -1.0, 1.0));
            float t = (a - uRings[i].w) / 0.007;
            ring += exp(-t * t);
          }
          ring = min(ring, 1.0) * uImprint;
          spot *= uImprint;
        }
        // The claimed rings are circles where the sky's lumps are unusually
        // even (Gurzadyan & Penrose), so each is drawn as a band of calm.
        float lumps = fine * (1.0 - 0.8 * ring);

        if (uFlow > 0.0) {
          // The same pattern at every magnification: layer k is layer k-1 at
          // twice the detail, and each fades in at one end of the range and
          // out at the other, so shrinking by any amount changes nothing.
          float cloud = 0.0;
          float ridge = 0.0;
          float total = 0.0;
          float carry = 0.0;
          for (int k = 0; k < ${LAYERS}; k++) {
            float x = float(k) + uOctaves;
            float s = mod(x, ${LAYERS}.0);
            float w = 0.5 - 0.5 * cos(6.2831853 * s / ${LAYERS}.0);
            // Each layer bends the next, which is what draws the long veins.
            vec3 q = vec3(u * 0.55 * exp2(s) + 0.45 * carry, float(k) * 7.31 + floor(x / ${LAYERS}.0) * 3.17 + uTime * 0.02);
            float n = snoise(q);
            cloud += w * n;
            ridge += w * (1.0 - abs(n));
            total += w;
            carry = w * n;
          }
          cloud = clamp(0.5 + 1.1 * cloud / total, 0.0, 1.0);
          ridge = smoothstep(0.55, 0.92, ridge / total);
          float vein = ridge * ridge * (0.35 + 0.65 * cloud);
          // Behind the viewer the map stretches without limit: leave it plain.
          float plain = smoothstep(-0.45, -0.8, ca);
          cloud = mix(cloud, 0.5, plain);
          vein *= 1.0 - plain;
          vec3 glow = mix(uCool, uColor, smoothstep(0.15, 0.8, cloud));
          glow = mix(glow, uWarm, vein * uVeins);
          float lum = 0.3 + 0.85 * cloud * cloud + 2.6 * vein * uVeins;
          col = glow * lum * uFlow;
        }
        if (uFlow < 1.0) {
          // A clear sky: hotter patches brighter and whiter, colder dimmer and redder.
          float m = max(0.0, 1.0 + uMottle * lumps);
          vec3 base = lumps > 0.0 ? mix(uColor, uWarm, lumps * 0.6) : mix(uColor, uCool, min(1.0, -lumps * 0.9));
          float warm = clamp(spot, 0.0, 1.0);
          vec3 clear = mix(base * m, uWarm * (1.25 + 0.6 * uMottle), warm) + uWarm * ring * 0.1;
          col += clear * (1.0 - uFlow);
        }
        col *= uIntensity;

        // The white light of the crossover, swelling from the vanishing point.
        if (uWhiteLevel > 0.0) {
          float body = 1.0 - smoothstep(uWhiteRadius * 0.45, uWhiteRadius, ur);
          float halo = 0.5 * exp(-ur / (uWhiteRadius * 2.5));
          col = mix(col, vec3(1.7), clamp(body + halo, 0.0, 1.0) * uWhiteLevel);
        }

        if (uMicro > 0.0) {
          float t = 0.5 + 0.42 * lumps + 0.38 * spot + 0.03 * ring;
          col = mix(col, planck(t) * 0.36, uMicro);
        }
        // Film grain: breaks up the banding a dim, smooth glow shows on 8-bit screens.
        float grain = hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5;
        gl_FragColor = vec4(max(col * (1.0 + 0.07 * grain) + 0.0015 * grain, 0.0), 1.0);
      }
    `,
    depthWrite: false,
    depthTest: false,
    side: DoubleSide,
  })
}

export function Sky() {
  const geometry = useMemo(() => new SphereGeometry(10, 128, 64), [])
  const material = useMemo(() => createMaterial(), [])
  const mesh = useRef<Mesh>(null)
  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useFrame((state) => {
    const u = material.uniforms
    u.uColor.value.copy(frame.skyColor)
    u.uWarm.value.copy(frame.skyWarm)
    u.uCool.value.copy(frame.skyCool)
    u.uIntensity.value = frame.skyIntensity
    u.uMottle.value = frame.mottle
    u.uFlow.value = frame.flow
    u.uOctaves.value = frame.octaves
    u.uVeins.value = frame.veins
    u.uWhiteRadius.value = frame.whiteRadius
    u.uWhiteLevel.value = frame.whiteLevel
    u.uImprint.value = frame.imprint
    u.uTime.value = state.clock.elapsedTime
    u.uDrift.value = frame.drift
    u.uMicro.value = frame.micro
    u.uMagnify.value = frame.magnify
    if (mesh.current) mesh.current.visible = frame.skyIntensity > 1e-4 || frame.micro > 0 || frame.whiteLevel > 0
  })

  return <mesh ref={mesh} geometry={geometry} material={material} frustumCulled={false} renderOrder={-1000} />
}
