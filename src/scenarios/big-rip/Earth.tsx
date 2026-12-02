import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type Group,
  type Mesh,
  type Texture,
} from 'three'
import { blackbodyRgb, relativeLuminance } from '../../engine/physics/blackbody'
import { au, earthRadius } from '../../engine/physics/constants'
import { createRng, deriveSeed } from '../../engine/random'
import { frame, OCEAN_RELEASE, placeGroup, viewBand } from './frame'
import { STREAK_FRAGMENT, STREAK_VERTEX, tearUniforms, TEAR_GLSL } from './glsl'
import { orbitPosition } from './motion'
import { earthIntactRadius, earthTemperature, earthUnbindLog10, MOON, onePlusZ, unbindAt } from './physics'

// The Earth (units: Earth radii). It is held together by its own gravity,
// and gravity is weakest, relative to the rip, where the enclosed mean density
// is lowest: at the surface. So the planet peels from the outside in, starting
// ~24 minutes before the end (CKW: ~30 min), exposing the hot mantle and core,
// which glow at their real temperatures until ~16 minutes before the end.

const SIDEREAL_DAY = 86_164
const spinAt = (logDt: number) => {
  const turns = 10 ** logDt / SIDEREAL_DAY
  return -2 * Math.PI * (turns - Math.floor(turns))
}

/** Decades of time left over which the crust comes off, patch by patch. */
const PEEL = 0.08

const NOISE_GLSL = /* glsl */ `
  #define PEEL ${PEEL.toFixed(4)}
  float hash3(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float noise3(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }
  float fbm(vec3 p) {
    float a = 0.5;
    float s = 0.0;
    for (int i = 0; i < 6; i++) {
      s += a * noise3(p);
      p = p * 2.03 + 0.17;
      a *= 0.5;
    }
    return s;
  }
  uniform vec3 uSeedOffset;
  // Linear albedo of the surface at body-frame direction n.
  vec3 earthAlbedo(vec3 n, out float ocean) {
    vec3 q = n * 1.6 + uSeedOffset;
    float h = fbm(q + 0.35 * vec3(fbm(q * 1.3), fbm(q * 1.3 + 4.1), 0.0));
    float land = smoothstep(0.545, 0.56, h);
    float lat = abs(n.y);
    vec3 sea = mix(vec3(0.004, 0.018, 0.06), vec3(0.01, 0.05, 0.1), smoothstep(0.49, 0.545, h));
    float dry = smoothstep(0.12, 0.3, lat) * (1.0 - smoothstep(0.42, 0.55, lat));
    vec3 green = vec3(0.035, 0.07, 0.025);
    vec3 desert = vec3(0.3, 0.2, 0.11);
    vec3 ground = mix(green, desert, dry * smoothstep(0.4, 0.62, fbm(n * 4.0 + 3.0)));
    ground = mix(ground, vec3(0.1, 0.09, 0.075), smoothstep(0.58, 0.72, lat));
    vec3 col = mix(sea, ground, land);
    float ice = smoothstep(0.8, 0.86, lat + 0.6 * (fbm(n * 4.0 + uSeedOffset) - 0.5) + 0.06 * fbm(n * 9.0));
    col = mix(col, vec3(0.7, 0.75, 0.8), ice);
    ocean = (1.0 - land) * (1.0 - ice);
    float cloud = smoothstep(0.52, 0.78, fbm(n * vec3(2.4, 4.5, 2.4) + uSeedOffset.zxy + 7.0));
    return mix(col, vec3(0.78), cloud * 0.9);
  }
  // 0..1 order in which patches of crust come off (an illustration: the
  // surface lets go over PEEL decades of time left instead of all at once).
  float crustPlate(vec3 n) {
    return clamp((fbm(n * 2.2 + uSeedOffset * 0.37) - 0.3) / 0.4, 0.0, 1.0);
  }
`

const LIGHT_GLSL = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uFillDir;
  uniform vec3 uFillColor;
  vec3 lightAt(vec3 n) {
    return uSunColor * max(dot(n, uSunDir), 0.0) + uFillColor * (0.25 + 0.75 * max(dot(n, uFillDir), 0.0));
  }
`

const surfaceVertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec3 vBody;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    vBody = position;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vec4 world = modelMatrix * vec4(position, 1.0);
    vView = normalize(cameraPosition - world.xyz);
    gl_Position = projectionMatrix * viewMatrix * world;
    #include <logdepthbuf_vertex>
  }
`

const surfaceFragment = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  ${NOISE_GLSL}
  ${LIGHT_GLSL}
  uniform float uIntact;
  uniform float uPeel;
  uniform vec3 uGlow;
  uniform float uOpacity;
  varying vec3 vBody;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    #include <logdepthbuf_fragment>
    vec3 n = normalize(vNormal);
    vec3 b = normalize(vBody);
    float ocean;
    vec3 albedo = earthAlbedo(b, ocean);
    vec3 light = lightAt(n);
    vec3 col = albedo * light;
    // Sun glint on water and a thin blue limb of air.
    vec3 h = normalize(uSunDir + vView);
    col += ocean * uSunColor * pow(max(dot(n, h), 0.0), 60.0) * 0.6;
    float rim = pow(1.0 - clamp(dot(n, vView), 0.0, 1.0), 3.0);
    col += vec3(0.18, 0.35, 0.9) * rim * (dot(light, vec3(0.33)) * 1.4 + 0.02);

    // Exposed interior once the outer layers have gone: hot rock glows at its
    // own temperature, mottled by convection cells.
    float cell = fbm(b * 7.0 + uSeedOffset) * 0.7 + fbm(b * 23.0) * 0.3;
    vec3 hot = uGlow * (0.45 + 1.1 * cell * cell);
    float ahead = uPeel - crustPlate(b);
    float exposed = smoothstep(-0.05, 0.05, ahead);
    // An illustration, not from the paper: before a patch lifts, the crust
    // over it cracks and the hot rock below shows through, widening until
    // the patch goes. The torn edge of the crust glows the same way.
    float open = smoothstep(-5.0, 0.0, ahead);
    float wide = 1.0 - abs(2.0 * fbm(b * 5.0 + uSeedOffset.yzx) - 1.0);
    float fine = 1.0 - abs(2.0 * fbm(b * 17.0 + uSeedOffset.zxy) - 1.0);
    float crack = smoothstep(1.0 - 0.06 * open, 1.0, wide) + 0.7 * open * smoothstep(1.0 - 0.05 * open, 1.0, fine);
    float edge = exp(-abs(ahead) / 0.04);
    col += uGlow * (5.0 * crack * open + 3.0 * edge) * (1.0 - exposed);
    col = mix(col, hot + albedo * light * 0.2, exposed);
    gl_FragColor = vec4(col * uOpacity, 1.0);
  }
`

const debrisVertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  ${TEAR_GLSL}
  ${STREAK_VERTEX}
  ${NOISE_GLSL}
  ${LIGHT_GLSL}
  attribute vec3 color;   // glow of hot interior rock (linear, may exceed 1)
  attribute float surface; // 1 for crust and ocean pieces
  attribute float release;
  attribute float size;
  uniform float uSizeScale;
  varying vec3 vColor;

  vec3 pieceAt(float logDt, float release) {
    float k = stretchOf(release - logDt);
    // Pieces keep the Earth's spin phase from the moment they let go.
    float spin = -TAU * fract(pow(10.0, max(logDt, release)) / ${SIDEREAL_DAY}.0);
    float c = cos(spin), s = sin(spin);
    vec3 p = vec3(position.x * c + position.z * s, position.y, -position.x * s + position.z * c);
    return p * k;
  }

  void main() {
    // Crust pieces leave with their patch of the surface (see crustPlate).
    float rel = length(position) > 0.985 ? release + PEEL * (0.5 - crustPlate(normalize(position))) : release;
    float s = rel - uLogDt;
    vec3 now = pieceAt(uLogDt, rel);
    vec4 mv = modelViewMatrix * vec4(now, 1.0);
    gl_Position = projectionMatrix * mv;
    vec4 clipBefore = projectionMatrix * modelViewMatrix * vec4(pieceAt(uLogDt + uLookback, rel), 1.0);
    float px = size * uSizeScale * length(modelMatrix[0].xyz) * projectionMatrix[1][1] * uResolution.y * 0.5 / max(-mv.z, 1e-6);
    float minPx = 1.3 * uPixelRatio;
    float dim = clamp(px / minPx, 0.0, 1.0);
    float spread = setStreak(gl_Position, clipBefore, max(px, minPx));
    #include <logdepthbuf_vertex>

    vec3 col = color;
    if (surface > 0.5) {
      float ocean;
      vec3 n = normalize(now);
      col = earthAlbedo(normalize(position), ocean) * lightAt(n) + color;
    }
    // Hidden until released; glowing rock cools as the pieces spread out.
    float shown = smoothstep(-0.02, 0.01, s);
    float k = stretchOf(s);
    vColor = col * shown * dim * spread / (1.0 + 0.35 * (k - 1.0));
  }
`

const debrisFragment = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  ${STREAK_FRAGMENT}
  uniform float uOpacity;
  varying vec3 vColor;
  void main() {
    #include <logdepthbuf_fragment>
    float shape = streakShape();
    if (shape <= 0.0) discard;
    gl_FragColor = vec4(vColor * shape * uOpacity, 1.0);
  }
`

const moonFragment = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  ${NOISE_GLSL}
  ${LIGHT_GLSL}
  uniform float uOpacity;
  varying vec3 vBody;
  varying vec3 vNormal;
  void main() {
    #include <logdepthbuf_fragment>
    vec3 b = normalize(vBody);
    float maria = smoothstep(0.5, 0.6, fbm(b * 2.2 + 11.0));
    float albedo = mix(0.24, 0.12, maria) * (0.85 + 0.3 * fbm(b * 14.0));
    gl_FragColor = vec4(vec3(albedo) * lightAt(normalize(vNormal)) * uOpacity, 1.0);
  }
`

/** Glow colour of rock at temperature T: blackbody colour, brightness compressed for display. */
function glowOf(tKelvin: number): [number, number, number] {
  if (tKelvin < 900) return [0, 0, 0]
  const rgb = blackbodyRgb(tKelvin)
  const level = 1.6 * relativeLuminance(tKelvin, 6000) ** 0.33
  return [rgb[0] * level, rgb[1] * level, rgb[2] * level]
}

const PIECES = 80_000

function makeDebris(seed: number) {
  const rng = createRng(deriveSeed(seed, 'big-rip-earth'))
  const position = new Float32Array(PIECES * 3)
  const color = new Float32Array(PIECES * 3)
  const surface = new Float32Array(PIECES)
  const release = new Float32Array(PIECES)
  const size = new Float32Array(PIECES)
  for (let i = 0; i < PIECES; i++) {
    // A third of the pieces in the outer 1.5% (crust and ocean), the rest
    // filling the volume, weighted per piece so brightness stays fair.
    const crust = i < PIECES / 3
    const r = crust ? 1 - 0.015 * rng.next() : Math.cbrt(rng.next()) * 0.985
    const [dx, dy, dz] = rng.direction()
    position.set([dx * r, dy * r, dz * r], i * 3)
    surface[i] = r > 0.995 ? 1 : 0
    release[i] = earthUnbindLog10(r)
    const glow = glowOf(earthTemperature(r))
    const weight = crust ? 0.7 : 1
    color.set(glow.map((c) => c * weight), i * 3)
    size[i] = (crust ? 0.006 : 0.011) * Math.exp(rng.normal() * 0.35)
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(position, 3))
  g.setAttribute('color', new BufferAttribute(color, 3))
  g.setAttribute('surface', new BufferAttribute(surface, 1))
  g.setAttribute('release', new BufferAttribute(release, 1))
  g.setAttribute('size', new BufferAttribute(size, 1))
  return g
}

const MOON_RELEASE = Math.log10(unbindAt(MOON.period))
const MOON_ORBIT = (MOON.a * au) / earthRadius // 60.3 Earth radii
const tmp = new Vector3()
const fillDir = new Vector3(-0.55, 0.35, 0.75).normalize()

export function Earth({ seed, redshift }: { seed: number; redshift: Texture }) {
  const group = useRef<Group>(null)
  const earth = useRef<Mesh>(null)
  const moon = useRef<Mesh>(null)
  const sphere = useMemo(() => new SphereGeometry(1, 160, 120), [])
  const debris = useMemo(() => makeDebris(seed), [seed])

  const materials = useMemo(() => {
    const rng = createRng(deriveSeed(seed, 'big-rip-earth-look'))
    const seedOffset = new Vector3(rng.range(-50, 50), rng.range(-50, 50), rng.range(-50, 50))
    const light = () => ({
      uSunDir: { value: new Vector3(1, 0, 0) },
      uSunColor: { value: new Color(0, 0, 0) },
      uFillDir: { value: fillDir },
      uFillColor: { value: new Color(0.1, 0.12, 0.16) },
      uSeedOffset: { value: seedOffset },
      uOpacity: { value: 1 },
    })
    const surface = new ShaderMaterial({
      uniforms: { ...light(), uIntact: { value: 1 }, uPeel: { value: 0 }, uGlow: { value: new Color() } },
      vertexShader: surfaceVertex,
      fragmentShader: surfaceFragment,
    })
    const pieces = new ShaderMaterial({
      uniforms: { ...tearUniforms(redshift), ...light(), uSizeScale: { value: 1 } },
      vertexShader: debrisVertex,
      fragmentShader: debrisFragment,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    })
    const moonMaterial = new ShaderMaterial({
      uniforms: light(),
      vertexShader: surfaceVertex,
      fragmentShader: moonFragment,
    })
    return { surface, pieces, moon: moonMaterial }
  }, [seed, redshift])

  useEffect(
    () => () => {
      sphere.dispose()
      debris.dispose()
      for (const m of Object.values(materials)) m.dispose()
    },
    [sphere, debris, materials],
  )

  useFrame(() => {
    const g = group.current
    if (!g || !earth.current || !moon.current) return
    const fade = viewBand(-3, 12.5, 1)
    g.visible = fade > 0 && frame.p > 0.5 && frame.p < 0.83
    if (!g.visible) return
    placeGroup(g, 2, earthRadius, [materials.pieces])

    // Sunlight: 1/d² from a Sun receding past the horizon, redshifted.
    const toSun = tmp.copy(frame.offsets[2]).negate()
    const d = toSun.length()
    const z1 = onePlusZ(d, frame.cosmos.horizon)
    const inside = d < frame.cosmos.horizon * 0.999
    const sunT = 5772 / z1
    const level = inside ? Math.min(1, (au / d) ** 2) ** 0.2 * relativeLuminance(sunT, 5772) ** 0.55 : 0
    const sunRgb = blackbodyRgb(sunT)
    toSun.normalize()
    for (const m of Object.values(materials)) {
      const u = m.uniforms
      u.uSunDir.value.copy(toSun)
      u.uSunColor.value.setRGB(sunRgb[0] * level * 1.6, sunRgb[1] * level * 1.6, sunRgb[2] * level * 1.6)
      u.uOpacity.value = fade
    }

    const intact = earthIntactRadius(frame.logDt)
    earth.current.visible = intact > 0.002
    earth.current.scale.setScalar(Math.max(intact, 0.002))
    earth.current.rotation.y = spinAt(frame.logDt)
    // Bare patches show the rock just under the crust (the outer 1.5%).
    const glow = glowOf(earthTemperature(Math.min(intact, 0.985)))
    materials.surface.uniforms.uIntact.value = intact
    materials.surface.uniforms.uPeel.value = (OCEAN_RELEASE + PEEL / 2 - frame.logDt) / PEEL
    materials.surface.uniforms.uGlow.value.setRGB(glow[0], glow[1], glow[2])
    materials.surface.uniforms.uOpacity.value = fade

    orbitPosition(MOON_ORBIT, 2.6, MOON.period, MOON_RELEASE, frame.logDt, moon.current.position)
  })

  return (
    <group ref={group}>
      <mesh ref={earth} geometry={sphere} material={materials.surface} />
      <points geometry={debris} material={materials.pieces} frustumCulled={false} />
      <mesh ref={moon} geometry={sphere} material={materials.moon} scale={0.2727} />
    </group>
  )
}
