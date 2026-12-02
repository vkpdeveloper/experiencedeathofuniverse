import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { Color, DoubleSide, ShaderMaterial, SphereGeometry, Vector3, Vector4, type Mesh } from 'three'
import { lastSpotDir, MAX_RINGS, MAX_SPOTS, ringFamilies, skySpots } from './catalog'
import { frame } from './director'

// The sky at infinity: first the faint glow of an empty, light-only universe,
// then the same glow re-measured until it is the next aeon's Big Bang, then
// that aeon's own background light cooling to an orange glow, with our black
// holes printed on it as warm spots (Hawking points) and rings. At the end the
// new aeon reaches its own "today", and its 2.7 K sky is shown the way Planck
// maps ours: in false colour, red warm and blue cool.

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
  return new ShaderMaterial({
    uniforms: {
      uColor: { value: new Color() },
      uWarm: { value: new Color() },
      uCool: { value: new Color() },
      uIntensity: { value: 0 },
      uMottle: { value: 0 },
      uTurbulence: { value: 0 },
      uImprint: { value: 0 },
      uTime: { value: 0 },
      uZoom: { value: 2.4 },
      uDrift: { value: 0 },
      uMicro: { value: 0 },
      uMagnify: { value: 1 },
      uFocus: { value: new Vector3(...lastSpotDir) },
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
      uniform float uTurbulence;
      uniform float uImprint;
      uniform float uTime;
      uniform float uZoom;
      uniform float uDrift;
      uniform float uMicro;
      uniform float uMagnify;
      uniform vec3 uFocus;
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
        // Degree-scale lumps, like the real background glow. The pattern drifts
        // slowly with progress, as the sphere we see it on moves outward.
        vec3 dd = d + uDrift * vec3(0.9, 0.3, 0.6);
        float fine = snoise(dd * 7.0) * 0.45 + snoise(dd * 19.0 - uDrift) * 0.33 + snoise(dd * 48.0) * 0.22;
        // The opaque young fireball boils (decorative clock-time motion). Its
        // texture swells toward the crossover and shrinks as the new aeon grows.
        vec3 q = d * uZoom + vec3(0.0, uTime * 0.025, 0.0);
        float warp = snoise(q * 1.8 - uTime * 0.02);
        float boil = (1.0 - 2.0 * abs(snoise(q + 0.7 * warp))) * 0.6 + (1.0 - 2.0 * abs(snoise(d * uZoom * 2.5 + uTime * 0.03))) * 0.4;
        float plasma = clamp(0.5 + 0.5 * boil, 0.0, 1.0);
        float n = mix(fine, boil, uTurbulence);

        float spot = 0.0;
        for (int i = 0; i < ${MAX_SPOTS}; i++) {
          if (i >= uSpotCount) break;
          float c = dot(d, uSpots[i].xyz);
          float r = uSpots[i].w;
          spot += uSpotStrength[i] * smoothstep(cos(r), cos(r * 0.35), c);
        }
        float ring = 0.0;
        for (int i = 0; i < ${MAX_RINGS}; i++) {
          if (i >= uRingCount) break;
          float a = acos(clamp(dot(d, uRings[i].xyz), -1.0, 1.0));
          float t = (a - uRings[i].w) / 0.0028;
          ring += exp(-t * t);
        }

        // Hotter patches are brighter and whiter, colder ones dimmer and redder.
        float m = mix(max(0.0, 1.0 + uMottle * fine), 0.3 + 1.55 * pow(plasma, 2.4), uTurbulence);
        vec3 base = n > 0.0 ? mix(uColor, uWarm, n * 0.6) : mix(uColor, uCool, min(1.0, -n * 0.9));
        base = mix(base, mix(uCool, uColor, smoothstep(0.2, 0.75, plasma)), uTurbulence);
        float warm = clamp(spot * uImprint, 0.0, 1.0);
        vec3 col = mix(base * m, uWarm * (1.0 + 0.6 * uMottle + 0.25), warm) + uWarm * ring * uImprint * 0.2;
        float t = 0.5 + 0.42 * fine + 0.38 * spot * uImprint + 0.12 * ring * uImprint;
        gl_FragColor = vec4(mix(col * uIntensity, planck(t) * 0.36, uMicro), 1.0);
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
    u.uTurbulence.value = frame.turbulence
    u.uImprint.value = frame.imprint
    u.uTime.value = state.clock.elapsedTime
    u.uZoom.value = frame.zoom
    u.uDrift.value = frame.drift
    u.uMicro.value = frame.micro
    u.uMagnify.value = frame.magnify
    if (mesh.current) mesh.current.visible = frame.skyIntensity > 1e-4 || frame.micro > 0
  })

  return <mesh ref={mesh} geometry={geometry} material={material} frustumCulled={false} renderOrder={-1000} />
}
