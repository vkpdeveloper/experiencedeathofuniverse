import { photosphere } from '../../engine/universe/photosphere'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, type Group, type Mesh, PlaneGeometry, ShaderMaterial, SphereGeometry } from 'three'
import { smoothstep } from '../../engine/mapping'
import { Prominences } from './Prominences'
import { SUN } from '../cosmos'
import { noiseTexture } from '../../engine/universe/noise'

/** The Sun's surface: boiling grains of hot gas, a few dark spots, and an edge that dims to orange. */
function createSurfaceMaterial() {
  return new ShaderMaterial({
    uniforms: { uNoise: { value: noiseTexture() }, uTime: { value: 0 } },
    vertexShader: /* glsl */ `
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
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      uniform float uTime;
      varying vec3 vObj;
      varying vec3 vNormal;
      varying vec3 vView;
      ${photosphere}
      void main() {
        #include <logdepthbuf_fragment>
        vec3 n = normalize(vObj);
        float mu = max(dot(normalize(vNormal), normalize(vView)), 0.0);
        float heat;
        float light = convectionLight(n, uTime, heat);
        float limb = .27 + .73 * pow(mu, .55);
        vec3 col = mix(vec3(1., .106, .008), vec3(1., .55, .15), heat * limb);
        gl_FragColor = vec4(col * light * limb * 1.28, 1.);
      }
    `,
    // Drawn with the see-through things so it can cover the sky's stars.
    transparent: true,
  })
}

/** The corona: thin million-degree gas streaming out along the Sun's magnetic field. */
function createCoronaMaterial() {
  return new ShaderMaterial({
    uniforms: { uNoise: { value: noiseTexture() }, uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vP;
      void main() {
        vP = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uNoise;
      uniform float uTime;
      varying vec2 vP;
      void main() {
        float r = length(vP);
        float turn = atan(vP.y, vP.x) / 6.2832;
        float rays = texture2D(uNoise, vec2(turn * 4.0, r * 0.04 + uTime * 0.002)).r;
        float fine = texture2D(uNoise, vec2(turn * 15.0, r * 0.07 - uTime * 0.003)).g;
        float strands = texture2D(uNoise, vec2(turn*72. + fine, r*1.2 - uTime*.018)).b;
        float fall = pow(1.0 / max(r, 1.0), 5.4);
        float corona = fall * (0.03 + 1.5 * rays * rays * fine + 1.4 * pow(strands, 2.) * exp(-24.*abs(r-1.)));
        corona *= smoothstep(0.97, 1.02, r) * (1.0 - smoothstep(3.6, 5.0, r));
        gl_FragColor = vec4(mix(vec3(1.0, 0.23, 0.05), vec3(1.0, 0.38, 0.08), fall) * corona, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: AdditiveBlending,
  })
}

/** From far away the Sun is a point: this is the glow that keeps it a star in the sky. */
function createGlareMaterial() {
  return new ShaderMaterial({
    uniforms: { uOpacity: { value: 0 } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 vP;
      void main() {
        vP = position.xy * 2.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      uniform float uOpacity;
      varying vec2 vP;
      void main() {
        #include <logdepthbuf_fragment>
        float r = length(vP);
        float glow = 5.0 * exp(-r * r * 500.0) + 0.5 * exp(-r * 11.0);
        gl_FragColor = vec4(vec3(1.0, 0.92, 0.78) * glow * (1.0 - smoothstep(0.6, 1.0, r)) * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

const BALL = new SphereGeometry(1, 160, 96)
const CORONA = new PlaneGeometry(10, 10)
const GLARE = new PlaneGeometry(1, 1)
/** The glare's width on screen, in CSS pixels. */
const GLARE_PIXELS = 170

export function Sun() {
  const ball = useRef<Group>(null)
  const corona = useRef<Mesh>(null)
  const glare = useRef<Mesh>(null)
  const surface = useMemo(() => createSurfaceMaterial(), [])
  const coronaMaterial = useMemo(() => createCoronaMaterial(), [])
  const glareMaterial = useMemo(() => createGlareMaterial(), [])
  useEffect(
    () => () => {
      surface.dispose()
      coronaMaterial.dispose()
      glareMaterial.dispose()
    },
    [surface, coronaMaterial, glareMaterial],
  )

  useFrame(({ camera, clock, size }, dt) => {
    surface.uniforms.uTime.value = clock.elapsedTime
    coronaMaterial.uniforms.uTime.value = clock.elapsedTime
    if (ball.current) ball.current.rotation.y += 0.008 * Math.min(dt, 0.1)
    if (corona.current) {
      corona.current.quaternion.copy(camera.quaternion)
      const ratio = Math.min(.95, SUN.size / camera.position.distanceTo(SUN.at))
      corona.current.scale.setScalar(1 / Math.sqrt(1 - ratio * ratio))
    }
    // Scene units per pixel at the Sun, and so how many pixels its radius covers.
    const perPixel = (2 * camera.position.distanceTo(SUN.at)) / (camera.projectionMatrix.elements[5] * size.height)
    const pixels = SUN.size / perPixel
    glareMaterial.uniforms.uOpacity.value = smoothstep(-2.5, -0.5, Math.log10(pixels)) * (1 - smoothstep(12, 70, pixels))
    if (glare.current) {
      glare.current.quaternion.copy(camera.quaternion)
      glare.current.scale.setScalar((GLARE_PIXELS * perPixel) / SUN.size)
    }
  })

  return (
    <>
      <group ref={ball}>
        <mesh geometry={BALL} material={surface} />
        <Prominences />
      </group>
      <mesh ref={corona} geometry={CORONA} material={coronaMaterial} renderOrder={1} />
      <mesh ref={glare} geometry={GLARE} material={glareMaterial} renderOrder={2} frustumCulled={false} />
    </>
  )
}
