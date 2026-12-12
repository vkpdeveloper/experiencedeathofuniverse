import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { DoubleSide, Quaternion, RingGeometry, ShaderMaterial, SphereGeometry, Vector3 } from 'three'
import { GIANT, sunlight } from '../cosmos'
import { noiseTexture } from '../../engine/universe/noise'

const RING_INNER = 1.25
const RING_OUTER = 2.35

/** How much ring there is at a distance from the planet's centre: bands, fine ringlets and one wide gap. */
const ringGlsl = /* glsl */ `
  uniform sampler2D uNoise;
  float ringDensity(float r) {
    float t = (r - ${RING_INNER.toFixed(2)}) / ${(RING_OUTER - RING_INNER).toFixed(2)};
    if (t < 0.0 || t > 1.0) return 0.0;
    float d = 0.3 + 0.7 * texture2D(uNoise, vec2(t * 1.3, 0.37)).r;
    d *= 0.45 + 0.55 * texture2D(uNoise, vec2(t * 9.0, 0.71)).g;
    d *= 0.7 + 0.3 * texture2D(uNoise, vec2(t * 31.0, 0.13)).a;
    d = min(d * 1.6, 1.0);
    d *= smoothstep(0.0, 0.03, t) * (1.0 - smoothstep(0.97, 1.0, t));
    d *= 1.0 - 0.95 * (smoothstep(0.6, 0.612, t) - smoothstep(0.66, 0.672, t));
    return d * mix(0.3, 1.0, smoothstep(0.05, 0.3, t));
  }
`

const vertexShader = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec3 vObj;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    vObj = position;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalMatrix * normal;
    vView = -mv.xyz;
    gl_Position = projectionMatrix * mv;
    #include <logdepthbuf_vertex>
  }
`

// Both shaders work in the planet's own space (rings in the xz plane),
// with `uLight` the direction sunlight travels there.

function createPlanetMaterial(light: Vector3) {
  return new ShaderMaterial({
    uniforms: { uNoise: { value: noiseTexture() }, uLight: { value: light }, uTime: { value: 0 } },
    vertexShader,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      ${ringGlsl}
      uniform vec3 uLight;
      uniform float uTime;
      varying vec3 vObj;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        #include <logdepthbuf_fragment>
        vec3 n = normalize(vObj);
        float turn = atan(n.z, n.x) / 6.2832 + uTime * 0.0012;
        float wide = texture2D(uNoise, vec2(turn * 2.0, n.y * 1.2)).r - 0.5;
        float fine = texture2D(uNoise, vec2(turn * 7.0 + wide * 0.15, n.y * 6.0)).g - 0.5;
        // Bands of cloud run along the lines of latitude, ruffled where they meet.
        float y = n.y + 0.03 * wide + 0.012 * fine;
        float bands = 0.5 + 0.5 * sin(y * 19.0 + 2.6 * sin(y * 5.3));
        vec3 col = mix(vec3(0.66, 0.5, 0.33), vec3(0.94, 0.85, 0.66), smoothstep(0.2, 0.8, bands));
        col = mix(col, vec3(0.8, 0.74, 0.62), 0.55 * smoothstep(0.55, 0.95, abs(n.y)));
        col *= 0.92 + 0.3 * fine;

        float lit = dot(n, -uLight);
        float day = smoothstep(-0.06, 0.3, lit) * (0.3 + 0.7 * max(lit, 0.0));
        // The rings cast their shadow on the clouds.
        float t = n.y / uLight.y;
        if (t > 0.0) day *= 1.0 - 0.85 * ringDensity(length((n - uLight * t).xz));
        float mu = max(dot(normalize(vNormal), normalize(vView)), 0.0);
        gl_FragColor = vec4(col * day * (0.5 + 0.5 * sqrt(mu)) * 1.25, 1.0);
      }
    `,
    // Drawn with the see-through things so it can cover the sky's stars.
    transparent: true,
  })
}

function createRingMaterial(light: Vector3) {
  return new ShaderMaterial({
    uniforms: { uNoise: { value: noiseTexture() }, uLight: { value: light } },
    vertexShader,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      ${ringGlsl}
      uniform vec3 uLight;
      varying vec3 vObj;
      void main() {
        #include <logdepthbuf_fragment>
        float r = length(vObj.xz);
        float d = ringDensity(r);
        // In the planet's shadow: the line from here to the Sun passes through the planet.
        float toward = dot(vObj, -uLight);
        float miss = dot(vObj, vObj) - toward * toward;
        float sun = toward > 0.0 ? 1.0 : smoothstep(0.96, 1.02, miss);
        vec3 col = mix(vec3(0.5, 0.4, 0.3), vec3(0.8, 0.73, 0.62), d) * (0.04 + 0.96 * sun);
        gl_FragColor = vec4(col, d * 0.95);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  })
}

const BALL = new SphereGeometry(1, 96, 48)
const RINGS = new RingGeometry(RING_INNER, RING_OUTER, 160, 1).rotateX(-Math.PI / 2)
/** The planet leans over, so its rings open toward the Sun and the camera. */
const LEAN = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.26)

export function Giant() {
  const { planet, rings } = useMemo(() => {
    const light = sunlight(GIANT).applyQuaternion(LEAN.clone().invert())
    return { planet: createPlanetMaterial(light), rings: createRingMaterial(light) }
  }, [])
  useEffect(
    () => () => {
      planet.dispose()
      rings.dispose()
    },
    [planet, rings],
  )
  useFrame(({ clock }) => {
    planet.uniforms.uTime.value = clock.elapsedTime
  })
  return (
    <group quaternion={LEAN}>
      {/* A fast spin flattens a gas giant at its poles. */}
      <mesh geometry={BALL} material={planet} scale={[1, 0.93, 1]} />
      <mesh geometry={RINGS} material={rings} renderOrder={1} />
    </group>
  )
}
