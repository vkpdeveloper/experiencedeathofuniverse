import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, type Mesh, PlaneGeometry, ShaderMaterial, SphereGeometry, SRGBColorSpace, TextureLoader } from 'three'
import dayUrl from '../../scenarios/bubble-of-nothing/earth-day.jpg'
import nightUrl from '../../scenarios/bubble-of-nothing/earth-night.jpg'
import { EARTH, sunlight } from '../cosmos'
import { noiseTexture } from '../../engine/universe/noise'

const LIGHT = sunlight(EARTH)

function createSurfaceMaterial() {
  const loader = new TextureLoader()
  const day = loader.load(dayUrl)
  day.colorSpace = SRGBColorSpace
  const night = loader.load(nightUrl)
  for (const map of [day, night]) map.anisotropy = 8
  return new ShaderMaterial({
    uniforms: {
      uDay: { value: day },
      uNight: { value: night },
      uNoise: { value: noiseTexture() },
      uLight: { value: LIGHT },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vWorld;
      void main() {
        vUv = uv;
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        vNormal = mat3(modelMatrix) * normal;
        gl_Position = projectionMatrix * viewMatrix * world;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      uniform sampler2D uDay;
      uniform sampler2D uNight;
      uniform sampler2D uNoise;
      uniform vec3 uLight;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vWorld;
      void main() {
        #include <logdepthbuf_fragment>
        vec3 n = normalize(vNormal);
        vec3 v = normalize(cameraPosition - vWorld);
        float lit = dot(n, -uLight);
        float day = smoothstep(-0.1, 0.2, lit);
        vec3 ground = texture2D(uDay, vUv).rgb;
        float sea = smoothstep(0.1, 0.03, ground.r) * step(ground.r, ground.b);

        // Weather: wide swirls broken into smaller puffs, drifting east.
        vec2 q = vUv * vec2(2.0, 1.0) + vec2(uTime * 0.0005, 0.0);
        vec2 bend = texture2D(uNoise, q * 2.0).rb - 0.5;
        float puffs = texture2D(uNoise, q * 5.0 + bend * 0.4).g;
        float wisps = texture2D(uNoise, q * 13.0 + bend.yx * 0.25).a;
        float cloud = smoothstep(0.52, 0.82, bend.x * 0.5 + puffs * 0.45 + wisps * 0.3 + 0.17);
        vec3 col = mix(ground, vec3(0.95), cloud * 0.85) * (0.2 + 0.95 * max(lit, 0.0)) * day;
        // The Sun glints off the sea.
        col += vec3(1.0, 0.9, 0.75) * pow(max(dot(reflect(uLight, n), v), 0.0), 60.0) * sea * (1.0 - cloud) * 0.8 * day;
        // Sunset reddens the clouds along the edge of night.
        col = mix(col, col * vec3(1.3, 0.75, 0.5), smoothstep(0.3, 0.0, lit) * day);
        // City lights.
        float lights = texture2D(uNight, vUv).r;
        col += vec3(1.0, 0.72, 0.4) * lights * lights * 1.8 * (1.0 - day) * (1.0 - 0.6 * cloud);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    // Drawn with the see-through things so it can cover the sky's stars.
    transparent: true,
  })
}

/** The air: a thin blue line around the planet, seen edge-on, turning orange where day ends. */
function createAirMaterial() {
  return new ShaderMaterial({
    uniforms: { uLight: { value: LIGHT }, uLimb: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec2 vP;
      varying vec3 vOut;
      void main() {
        vP = position.xy;
        vOut = mat3(modelMatrix) * position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uLight;
      uniform float uLimb;
      varying vec2 vP;
      varying vec3 vOut;
      void main() {
        float r = length(vP) / uLimb;
        float lit = dot(normalize(vOut), -uLight);
        float glow = r > 1.0
          ? 0.9 * exp(-(r - 1.0) / 0.014) + 0.22 * exp(-(r - 1.0) / 0.07)
          : 0.55 * exp(-(1.0 - r) / 0.012) + 0.12 * exp(-(1.0 - r) / 0.12);
        vec3 col = mix(vec3(1.0, 0.42, 0.16), vec3(0.3, 0.58, 1.0), smoothstep(-0.2, 0.25, lit));
        gl_FragColor = vec4(col * glow * smoothstep(-0.3, 0.3, lit), 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: AdditiveBlending,
  })
}

const BALL = new SphereGeometry(1, 96, 48)
const AIR = new PlaneGeometry(2.8, 2.8)

export function Earth() {
  const ball = useRef<Mesh>(null)
  const halo = useRef<Mesh>(null)
  const surface = useMemo(() => createSurfaceMaterial(), [])
  const air = useMemo(() => createAirMaterial(), [])
  useEffect(
    () => () => {
      surface.uniforms.uDay.value.dispose()
      surface.uniforms.uNight.value.dispose()
      surface.dispose()
      air.dispose()
    },
    [surface, air],
  )
  useFrame(({ camera, clock }, dt) => {
    surface.uniforms.uTime.value = clock.elapsedTime
    if (ball.current) ball.current.rotation.y += 0.006 * Math.min(dt, 0.1)
    // The ball's edge as seen from the camera lies a little outside its true radius.
    const away = camera.position.distanceTo(EARTH.at) / EARTH.size
    air.uniforms.uLimb.value = 1 / Math.sqrt(Math.max(1 - 1 / (away * away), 0.05))
    halo.current?.lookAt(camera.position)
  })
  return (
    <>
      <group rotation={[0, 0, 0.41]}>
        <mesh ref={ball} geometry={BALL} material={surface} />
      </group>
      <mesh ref={halo} geometry={AIR} material={air} renderOrder={1} />
    </>
  )
}
