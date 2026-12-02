import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import { CustomBlending, type Mesh, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, Vector3 } from 'three'

/**
 * A ray-traced Schwarzschild black hole, drawn on a camera-facing quad.
 *
 * Every pixel follows its light ray backwards through curved spacetime
 * (units of the Schwarzschild radius rs = 1). For a photon the orbit shape
 * obeys  d²x/dλ² = -3/2 · h² · x / r⁵  (h = |x × v|), which gives the real
 * shadow (radius √27/2 rs), the photon ring, and the far side of the disk
 * lensed up over the hole and down under it.
 *
 * The thin accretion disk starts at the innermost stable orbit (3 rs) and
 * is brightest there. Its light is shifted by orbital Doppler motion
 * (Keplerian orbits: one side comes toward us, brighter and bluer; the
 * other recedes, dimmer and redder) and by gravitational redshift. The
 * colour grading (cream near the hole, silver-blue further out) is
 * artistic, in the style of Interstellar. Rays that escape show a lensed
 * starfield.
 *
 * Output is premultiplied: alpha is how much of the scene behind is blocked
 * (1 in the shadow, partly where the disk is), so the ordinary backdrop
 * shows through everywhere the bending is negligible.
 */
export const vertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec3 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
    #include <logdepthbuf_vertex>
  }
`

export const fragment = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  uniform vec3 uHole;
  uniform float uRs;
  uniform vec3 uN;
  uniform vec3 uT;
  uniform float uTime;
  uniform float uGain;
  uniform float uFlare;
  varying vec3 vWorld;

  const float ISCO = 3.0;
  const float OUTER = 19.0;
  const float R = 40.0;

  float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float noise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }

  // Cream-white near the hole, silver-blue further out, with warm streaks.
  // The Doppler shift g tints it: bluer coming toward us, redder going away.
  vec3 diskColor(float r, float g, float warm) {
    vec3 c = mix(vec3(1.0, 0.86, 0.68), vec3(0.6, 0.73, 1.0), smoothstep(4.5, 12.0, r));
    c = mix(c, vec3(1.0, 0.55, 0.25), warm * 0.55);
    return c * mix(vec3(1.15, 0.9, 0.7), vec3(0.85, 1.0, 1.2), smoothstep(0.75, 1.25, g));
  }

  // Gas carried round at its local orbital rate shears into long, thin
  // streamlines with gaps between them.
  float gas(float r, float phi, out float warm) {
    vec2 a = vec2(cos(phi), sin(phi));
    // Long arcs: low angular frequency, high radial frequency.
    float lanes = noise(vec3(a * 3.5, r * 7.0));
    float thin = noise(vec3(a * 7.0, r * 24.0 + 7.0));
    float wisps = noise(vec3(a * 2.0, r * 1.2 + 30.0));
    warm = smoothstep(0.55, 0.85, noise(vec3(a * 2.5, r * 3.0 + 50.0)));
    return (pow(lanes, 1.8) * 0.9 + pow(thin, 2.5) * 0.7) * (0.25 + 1.0 * wisps);
  }

  vec3 stars(vec3 d) {
    vec3 p = d * 110.0;
    vec3 c = floor(p);
    vec3 f = fract(p) - 0.5;
    float h = hash(c);
    vec3 tint = mix(vec3(1.0, 0.8, 0.6), vec3(0.7, 0.85, 1.0), hash(c + 3.0));
    return tint * step(0.975, h) * exp(-dot(f, f) * 60.0) * (h - 0.97) * 80.0;
  }

  void main() {
    #include <logdepthbuf_fragment>
    vec3 dir = normalize(vWorld - cameraPosition);
    vec3 pos = (cameraPosition - uHole) / uRs;
    vec3 B = cross(uN, uT);

    // Jump to the bounding sphere; outside it light runs nearly straight.
    float b = dot(pos, dir);
    float disc = b * b - (dot(pos, pos) - R * R);
    if (disc < 0.0) discard;
    pos += dir * max(-b - sqrt(disc), 0.0);

    vec3 vel = dir;
    vec3 hv = cross(pos, vel);
    float h2 = dot(hv, hv);
    vec3 col = vec3(0.0);
    float alpha = 0.0;
    bool captured = false;

    for (int i = 0; i < 360; i++) {
      float r = length(pos);
      if (r < 1.0) { captured = true; break; }
      if (r > R + 0.1 && dot(pos, vel) > 0.0) break;
      if (alpha > 0.995) break;
      float dt = clamp(0.06 * r, 0.012, 2.0);
      vec3 prev = pos;
      vel += -1.5 * h2 * pos / pow(r, 5.0) * dt;
      pos += vel * dt;

      float d0 = dot(prev, uN);
      float d1 = dot(pos, uN);
      if (d0 * d1 < 0.0) {
        vec3 hit = mix(prev, pos, d0 / (d0 - d1));
        float rh = length(hit);
        if (rh > ISCO && rh < OUTER) {
          // Keplerian speed seen by a static observer: v = √(M / (r - 2M)), M = 1/2.
          float v = sqrt(0.5 / (rh - 1.0));
          float gamma = inversesqrt(1.0 - v * v);
          vec3 orbit = normalize(cross(uN, hit));
          float toward = dot(orbit, -normalize(vel));
          // Total frequency shift: Doppler and gravitational redshift.
          float g = sqrt(1.0 - 1.0 / rh) / (gamma * (1.0 - v * toward));
          float omega = v / rh * 3.0;
          float phi = atan(dot(hit, B), dot(hit, uT)) - uTime * omega;
          float edge = smoothstep(ISCO, ISCO + 0.25, rh) * (1.0 - smoothstep(OUTER * 0.45, OUTER, rh));
          float warm;
          float density = gas(rh, phi, warm);
          // Relativistic beaming brightens the approaching side (~g³; kept a
          // little gentler so the receding side still reads).
          float bright = (pow(ISCO / rh, 2.0) * 2.5 + 0.12) * pow(g, 2.5);
          vec3 emit = diskColor(rh, g, warm) * density * bright * uGain;
          float a = edge * clamp(density * 1.5, 0.0, 0.9);
          col += (1.0 - alpha) * emit * edge;
          alpha += (1.0 - alpha) * a;
        }
      }
    }

    if (captured) {
      alpha = 1.0;
    } else {
      // Where light was bent noticeably, replace the backdrop with the
      // lensed sky.
      float bend = 1.0 - dot(normalize(vel), dir);
      float w = smoothstep(0.002, 0.04, bend);
      col += (1.0 - alpha) * w * stars(normalize(vel));
      alpha += (1.0 - alpha) * w;
    }
    gl_FragColor = vec4(col * (1.0 + uFlare * 1.5), alpha);
  }
`

/**
 * `shadow` is the radius of the black disc in world units. `normal` is
 * the disk's axis and `axis` any direction in its plane.
 */
export function BlackHole({
  at,
  shadow,
  normal,
  axis,
  flare,
}: {
  at: Vector3
  shadow: number
  normal: Vector3
  axis: Vector3
  flare: { value: number }
}) {
  const quad = useRef<Mesh>(null)
  const rs = shadow / (Math.sqrt(27) / 2)
  const material = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: {
          uHole: { value: at },
          uRs: { value: rs },
          uN: { value: normal },
          uT: { value: axis },
          uTime: { value: 0 },
          uGain: { value: 2.4 },
          uFlare: flare,
        },
        vertexShader: vertex,
        fragmentShader: fragment,
        transparent: true,
        depthWrite: false,
        blending: CustomBlending,
        blendSrc: OneFactor,
        blendDst: OneMinusSrcAlphaFactor,
      }),
    [at, rs, normal, axis, flare],
  )
  useFrame((state) => {
    material.uniforms.uTime.value = state.clock.elapsedTime
    // The image depends only on view direction, so the quad can sit in
    // front of the hole: anything falling past the horizon goes behind the
    // shadow and disappears.
    const q = quad.current
    if (!q) return
    q.position.copy(state.camera.position).sub(at).setLength(shadow).add(at)
    q.lookAt(state.camera.position)
  })
  const size = rs * 56
  return (
    <mesh ref={quad} position={at} material={material} renderOrder={-1}>
      <planeGeometry args={[size, size]} />
    </mesh>
  )
}
