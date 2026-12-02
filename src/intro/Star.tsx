import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, type Mesh, ShaderMaterial, Vector3 } from 'three'

/** How the star should look right now. The scene writes it every frame. */
export type StarLook = {
  /** Where she looks, in radians: across and up. 0 is straight at the viewer. */
  gazeX: number
  gazeY: number
  /** Eyelids: 1 open, 0 shut. */
  open: number
  /** 0..1: her eyes curve into a smile. */
  smile: number
  /** 0..1: the flash of light as she says a line. */
  speak: number
  /** 0..1: her light reddens and dims as she nears the horizon. */
  redshift: number
  /** Direction of the hole (world space), scaled by how far it draws her out. */
  tide: Vector3
}

const noiseGlsl = /* glsl */ `
  float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float noise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
`

const bodyVertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  uniform vec3 uTide;
  varying vec3 vObj;
  varying vec3 vFace;
  void main() {
    vObj = position;
    // A star this close to a black hole is drawn out into a teardrop that
    // points at the hole (it fills its Roche lobe and spills over the tip).
    float pull = length(uTide);
    vec3 toward = uTide / max(pull, 1e-5);
    float facing = dot(normal, toward);
    vec3 p = position + toward * pull * pow(max(facing, 0.0), 7.0);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    // Her face always points at the viewer: express the normal in a frame
    // whose z axis runs from her centre to the camera.
    vec3 n = normalize(normalMatrix * normal);
    vec3 front = normalize(-(modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz);
    vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), front));
    vFace = vec3(dot(n, right), dot(n, cross(front, right)), dot(n, front));
    gl_Position = projectionMatrix * mv;
    #include <logdepthbuf_vertex>
  }
`

const bodyFragment = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  uniform float uTime;
  uniform vec2 uGaze;
  uniform float uOpen;
  uniform float uSmile;
  uniform float uSpeak;
  uniform float uRedshift;
  varying vec3 vObj;
  varying vec3 vFace;
  ${noiseGlsl}

  const vec2 EYE = vec2(0.105, 0.17);

  // x: how much of this pixel is eye, y: how much is the glint in it.
  vec2 eye(vec2 d) {
    float lid = max(uOpen, 0.1);
    float e = length(d / vec2(EYE.x, EYE.y * lid));
    // A smile lifts the lower lid into an arch.
    float lower = -EYE.y * lid + uSmile * EYE.y * 1.3 * (1.0 - 0.7 * d.x * d.x / (EYE.x * EYE.x));
    float inside = (1.0 - smoothstep(0.9, 1.05, e)) * smoothstep(lower - 0.012, lower + 0.012, d.y);
    float glint = 1.0 - smoothstep(0.026, 0.036, length(d - vec2(0.032, 0.07 * lid)));
    glint += 0.7 * (1.0 - smoothstep(0.008, 0.016, length(d + vec2(0.036, 0.06 * lid))));
    return vec2(inside, inside * glint * smoothstep(0.3, 0.6, uOpen) * (1.0 - uSmile));
  }

  void main() {
    #include <logdepthbuf_fragment>
    vec3 n = normalize(vFace);
    float mu = max(n.z, 0.0);

    // The surface boils: bright cells of rising plasma, darker lanes between.
    // She is a red dwarf, the kind of star that will burn longest, so she is
    // a deep orange. She turns slowly.
    float spin = uTime * 0.05;
    vec3 q = vec3(vObj.x * cos(spin) - vObj.z * sin(spin), vObj.y, vObj.x * sin(spin) + vObj.z * cos(spin)) * 4.2;
    q += 0.6 * vec3(noise(q + uTime * 0.13), noise(q + 7.0 - uTime * 0.11), noise(q + 13.0 + uTime * 0.09));
    float cells = noise(q * 1.7 + uTime * 0.16) * 0.6 + noise(q * 4.3 - uTime * 0.24) * 0.4;
    vec3 col = mix(vec3(0.62, 0.11, 0.012), vec3(1.15, 0.5, 0.1), smoothstep(0.3, 0.7, cells));
    col += vec3(0.5, 0.36, 0.16) * smoothstep(0.66, 0.9, cells);
    // Limb darkening: the edge is dimmer and redder, as on the real Sun.
    col *= (0.22 + 0.78 * pow(mu, 0.8)) * (0.85 + 0.5 * uSpeak);
    col = mix(col, col * vec3(1.0, 0.42, 0.16), pow(1.0 - mu, 2.0));

    // Her eyes are two sunspots. Turning her gaze slides them over the sphere.
    vec3 g = n;
    g = vec3(g.x * cos(uGaze.x) - g.z * sin(uGaze.x), g.y, g.x * sin(uGaze.x) + g.z * cos(uGaze.x));
    g = vec3(g.x, g.y * cos(uGaze.y) - g.z * sin(uGaze.y), g.y * sin(uGaze.y) + g.z * cos(uGaze.y));
    vec2 f = g.xy - vec2(0.0, 0.08);
    vec2 spot = eye(vec2(abs(f.x) - 0.3, f.y)) * step(0.0, g.z);
    col = mix(col, vec3(0.03, 0.006, 0.002), spot.x);
    col += vec3(2.4, 2.1, 1.7) * spot.y;

    gl_FragColor = vec4(col * mix(vec3(1.0), vec3(0.5, 0.1, 0.03), uRedshift), 1.0);
  }
`

const coronaVertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec2 vAt;
  void main() {
    vAt = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    #include <logdepthbuf_vertex>
  }
`

const coronaFragment = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  uniform float uTime;
  uniform float uSpeak;
  uniform float uRedshift;
  varying vec2 vAt;
  ${noiseGlsl}
  void main() {
    #include <logdepthbuf_fragment>
    float r = max(length(vAt), 1.0);
    vec2 a = vAt / length(vAt);
    // A tight halo on the limb, and fine faint streamers that slowly shift.
    float halo = exp(-(r - 1.0) * 7.0) * 0.5 + exp(-(r - 1.0) * 1.6) * 0.07;
    float rays = noise(vec3(a * 3.2, uTime * 0.1)) * 0.5 + noise(vec3(a * 10.0, 4.0 - uTime * 0.16)) * 0.5;
    float streamers = pow(rays, 3.0) * exp(-(r - 1.0) * 2.6) * 0.55;
    float glow = (halo + streamers) * (1.0 + uSpeak * 1.5);
    vec3 color = mix(vec3(1.0, 0.36, 0.08), vec3(0.4, 0.06, 0.02), uRedshift);
    gl_FragColor = vec4(color * glow * (1.0 - smoothstep(3.0, 4.0, r)), 1.0);
  }
`

/**
 * The last star in the universe: a small orange star with a boiling surface
 * and a thin corona. Her eyes are two sunspots that blink, smile and look
 * around; she has no mouth, and flashes brighter when she says a line.
 * Radius 1, centred on the origin.
 */
export function Star({ look }: { look: StarLook }) {
  const corona = useRef<Mesh>(null)
  const now = useRef({ gazeX: 0, gazeY: 0, open: 0, smile: 0 }).current
  const mats = useMemo(
    () => ({
      body: new ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uTide: { value: look.tide },
          uGaze: { value: [0, 0] },
          uOpen: { value: 0 },
          uSmile: { value: 0 },
          uSpeak: { value: 0 },
          uRedshift: { value: 0 },
        },
        vertexShader: bodyVertex,
        fragmentShader: bodyFragment,
      }),
      corona: new ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uSpeak: { value: 0 }, uRedshift: { value: 0 } },
        vertexShader: coronaVertex,
        fragmentShader: coronaFragment,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    }),
    [look],
  )
  useEffect(
    () => () => {
      mats.body.dispose()
      mats.corona.dispose()
    },
    [mats],
  )

  useFrame((state, dt) => {
    const t = state.clock.elapsedTime
    // She blinks every few seconds, sometimes twice.
    const cycle = t % 4.3
    const blinking = cycle < 0.12 || (t % 12.9 > 8.6 && cycle > 0.3 && cycle < 0.42)
    const ease = Math.min(1, dt * 9)
    // She also follows the pointer a little.
    now.gazeX += (look.gazeX + state.pointer.x * 0.16 - now.gazeX) * ease
    now.gazeY += (look.gazeY + state.pointer.y * 0.1 - now.gazeY) * ease
    now.smile += (look.smile - now.smile) * ease
    now.open += ((blinking ? 0 : look.open) - now.open) * Math.min(1, dt * (blinking ? 30 : 14))

    const u = mats.body.uniforms
    u.uTime.value = t
    u.uGaze.value = [now.gazeX, now.gazeY]
    u.uOpen.value = now.open
    u.uSmile.value = now.smile
    u.uSpeak.value = look.speak
    u.uRedshift.value = look.redshift
    mats.corona.uniforms.uTime.value = t
    mats.corona.uniforms.uSpeak.value = look.speak
    mats.corona.uniforms.uRedshift.value = look.redshift
    corona.current?.quaternion.copy(state.camera.quaternion)
  })

  return (
    <>
      <mesh ref={corona} material={mats.corona}>
        <planeGeometry args={[8, 8]} />
      </mesh>
      <mesh material={mats.body}>
        <sphereGeometry args={[1, 96, 64]} />
      </mesh>
    </>
  )
}
