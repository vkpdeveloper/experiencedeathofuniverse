import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, ShaderMaterial, Vector3 } from 'three'
import { lerp, smoothstep } from '../../engine/mapping'
import { deriveSeed, createRng } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import { makeSpiralGalaxy } from '../../engine/universe/makeGalaxy'
import { cutUniforms, CUT_GLSL } from './cut'
import { GALAXY, systemPosition, yearsAt } from './model'

// The home galaxy (units: kpc). Old disk stars orbit on a flat rotation curve,
// so the inner disk laps the outer disk; the arms are density waves that turn
// rigidly at the pattern speed, which keeps them from winding up. Rotation is
// computed in the shader from the elapsed time, so it freezes with time.

function createGalaxyMaterial() {
  return new ShaderMaterial({
    uniforms: {
      ...cutUniforms,
      uGyr: { value: 0 },
      uVc: { value: GALAXY.vCircular },
      uRTurn: { value: GALAXY.rTurn },
      uPattern: { value: GALAXY.patternSpeed },
      uViewportHeight: { value: 1000 },
      uOpacity: { value: 1 },
      uNearFade: { value: 0.03 },
    },
    vertexShader: /* glsl */ `
      ${CUT_GLSL}
      attribute float size;
      attribute float kind;
      attribute vec3 color;
      uniform float uGyr;
      uniform float uVc;
      uniform float uRTurn;
      uniform float uPattern;
      uniform float uViewportHeight;
      uniform float uNearFade;
      varying vec3 vColor;
      varying float vDim;
      void main() {
        float r = length(position.xz);
        // Young stars and HII regions live in the arms, which move with the pattern.
        float omega = kind > 0.5 ? uPattern : uVc / max(r, uRTurn);
        float a = omega * uGyr;
        float c = cos(a), s = sin(a);
        vec3 p = vec3(c * position.x + s * position.z, position.y, c * position.z - s * position.x);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float dist = length(mv.xyz);
        float px = size * projectionMatrix[1][1] * uViewportHeight * 0.5 / max(-mv.z, 1e-9);
        vDim = clamp(px / 1.2, 0.0, 1.0);
        vDim *= vDim;
        // Seen from inside the disk, neighbouring "stars" (each one stands for
        // thousands) would be huge: cap them and fade the very closest.
        vDim *= smoothstep(uNearFade * 0.35, uNearFade, dist);
        gl_PointSize = clamp(px, 1.2, 3.5);
        vColor = color;
        if (cutSide(mv.xyz) > 0.0) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          gl_PointSize = 0.0;
        }
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying vec3 vColor;
      varying float vDim;
      void main() {
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0) discard;
        float core = exp(-r2 * 7.0);
        float halo = 0.12 * exp(-r2 * 2.0);
        gl_FragColor = vec4(vColor * (core + halo) * vDim * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

const tmp = new Vector3()

export function Galaxy() {
  const { geometry, material } = useMemo(() => {
    const rng = createRng(deriveSeed(sessionSeed, 'end-of-time-galaxy'))
    const cloud = makeSpiralGalaxy({
      seed: deriveSeed(sessionSeed, 'end-of-time-galaxy-stars'),
      stars: 160_000,
      scaleLength: GALAXY.scaleLength,
      arms: rng.pick([2, 2, 4]),
      pitch: rng.range(11, 17),
    })
    // Old disk stars outside the solid-body core are spread evenly in angle: the
    // real old disk is nearly smooth, and a smooth disk stays smooth under
    // differential rotation instead of winding into rings over 17 laps.
    const pos = cloud.positions
    for (let i = 0; i < cloud.count; i++) {
      if (cloud.kinds[i] !== 0) continue
      const x = pos[i * 3]
      const z = pos[i * 3 + 2]
      const r = Math.hypot(x, z)
      if (r < GALAXY.rTurn * 1.5) continue
      const a = rng.range(0, Math.PI * 2)
      pos[i * 3] = Math.cos(a) * r
      pos[i * 3 + 2] = Math.sin(a) * r
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(pos, 3))
    g.setAttribute('color', new BufferAttribute(cloud.colors, 3))
    g.setAttribute('size', new BufferAttribute(cloud.sizes, 1))
    g.setAttribute('kind', new BufferAttribute(Float32Array.from(cloud.kinds), 1))
    return { geometry: g, material: createGalaxyMaterial() }
  }, [])

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useFrame((state) => {
    const years = yearsAt(getProgress())
    material.uniforms.uGyr.value = years / 1e9
    // Seen from inside the disk the band is a sky full of stars; keep it gentle.
    const [x, y, z] = systemPosition(years)
    const inside = 1 - smoothstep(0.05, 3, state.camera.position.distanceTo(tmp.set(x, y, z)))
    material.uniforms.uOpacity.value = lerp(1.3, 0.45, inside)
    material.uniforms.uViewportHeight.value = state.size.height * state.viewport.dpr
  })

  return <points geometry={geometry} material={material} frustumCulled={false} />
}
