import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, type Mesh, PlaneGeometry, ShaderMaterial, SphereGeometry } from 'three'
import { smoothstep } from '../../engine/mapping'
import { SUN } from '../cosmos'
import { noiseTexture } from '../noise'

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
      uniform sampler2D uNoise;
      uniform float uTime;
      varying vec3 vObj;
      varying vec3 vNormal;
      varying vec3 vView;
      // The flat noise wrapped onto the ball from three sides and blended.
      vec4 wrap(vec3 n, float scale, float drift) {
        vec3 w = pow(abs(n), vec3(4.0));
        w /= w.x + w.y + w.z;
        return texture2D(uNoise, n.yz * scale + drift) * w.x
             + texture2D(uNoise, n.zx * scale + drift * 1.3) * w.y
             + texture2D(uNoise, n.xy * scale - drift) * w.z;
      }
      void main() {
        #include <logdepthbuf_fragment>
        vec3 n = normalize(vObj);
        float mu = max(dot(normalize(vNormal), normalize(vView)), 0.0);
        vec4 wide = wrap(n, 0.35, uTime * 0.0015);
        vec4 cells = wrap(n, 2.6, uTime * 0.004);
        vec4 other = wrap(n, 2.6, 0.37 - uTime * 0.004);
        float grain = mix(cells.r, other.g, 0.5) * 2.0 - 0.5;
        float spots = smoothstep(0.33, 0.22, wide.b);
        float flare = smoothstep(0.58, 0.85, wide.a);
        // The edge shows higher, cooler layers, so it is dimmer and redder.
        float limb = 0.3 + 0.7 * pow(mu, 0.5);
        vec3 col = mix(vec3(0.95, 0.2, 0.02), vec3(1.0, 0.62, 0.2), limb);
        col *= limb * (0.55 + 0.75 * grain) * (1.0 - 0.8 * spots) * (1.0 + 0.9 * flare * grain);
        gl_FragColor = vec4(col * 1.25, 1.0);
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
        float fall = pow(1.0 / max(r, 1.0), 3.4);
        float corona = fall * (0.12 + 1.1 * rays * rays + 0.4 * fine * rays);
        corona *= smoothstep(0.97, 1.02, r) * (1.0 - smoothstep(3.6, 5.0, r));
        gl_FragColor = vec4(mix(vec3(1.0, 0.55, 0.22), vec3(1.0, 0.86, 0.66), fall) * corona, 1.0);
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

const BALL = new SphereGeometry(1, 64, 32)
const CORONA = new PlaneGeometry(10, 10)
const GLARE = new PlaneGeometry(1, 1)
/** The glare's width on screen, in CSS pixels. */
const GLARE_PIXELS = 170

export function Sun() {
  const ball = useRef<Mesh>(null)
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
    corona.current?.quaternion.copy(camera.quaternion)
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
      <mesh ref={ball} geometry={BALL} material={surface} />
      <mesh ref={corona} geometry={CORONA} material={coronaMaterial} renderOrder={1} />
      <mesh ref={glare} geometry={GLARE} material={glareMaterial} renderOrder={2} frustumCulled={false} />
    </>
  )
}
