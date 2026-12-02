import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, PlaneGeometry, ShaderMaterial, Vector3 } from 'three'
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
      uPixelRatio: { value: 1 },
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
      uniform float uPixelRatio;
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
        // Size limits are in CSS pixels, so phones get the same look.
        float minPx = 1.2 * uPixelRatio;
        vDim = clamp(px / minPx, 0.0, 1.0);
        vDim *= vDim;
        // Seen from inside the disk, neighbouring "stars" (each one stands for
        // thousands) would be huge: cap them and fade the very closest.
        vDim *= smoothstep(uNearFade * 0.35, uNearFade, dist);
        gl_PointSize = clamp(px, minPx, 3.5 * uPixelRatio);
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

/**
 * The unresolved light of the disk: billions of stars too faint to draw one by
 * one. A flat exponential disk with a bulge, brightest along the arms, which
 * turn with the same pattern speed as the young stars drawn on top.
 */
function createGlowMaterial(arms: number, tanPitch: number, armPhase: number) {
  return new ShaderMaterial({
    uniforms: {
      uGyr: { value: 0 },
      uPattern: { value: GALAXY.patternSpeed },
      uArms: { value: arms },
      uTanPitch: { value: tanPitch },
      uArmPhase: { value: armPhase },
      uScale: { value: GALAXY.scaleLength },
      uGlow: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vXz;
      void main() {
        vXz = position.xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uGyr;
      uniform float uPattern;
      uniform float uArms;
      uniform float uTanPitch;
      uniform float uArmPhase;
      uniform float uScale;
      uniform float uGlow;
      varying vec2 vXz;
      void main() {
        float r = length(vXz);
        float theta = atan(vXz.y, vXz.x) + uPattern * uGyr;
        float psi = uArms * (theta - log(max(r, 0.05 * uScale) / uScale) / uTanPitch) - uArmPhase;
        float arm = pow(max(0.5 + 0.5 * cos(psi), 0.0), 3.0) * smoothstep(0.6, 2.5, r);
        float disk = exp(-r / uScale) * (1.0 - smoothstep(14.0, 24.0, r));
        float bulge = exp(-r * r / 0.9);
        vec3 col = vec3(1.0, 0.8, 0.58) * bulge * 1.6
          + disk * (vec3(0.5, 0.58, 0.95) * arm * 0.9 + vec3(0.75, 0.66, 0.56) * 0.3);
        gl_FragColor = vec4(col * uGlow, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

const tmp = new Vector3()

export function Galaxy() {
  const { geometry, material, glowGeometry, glow } = useMemo(() => {
    const rng = createRng(deriveSeed(sessionSeed, 'end-of-time-galaxy'))
    const arms = rng.pick([2, 2, 4])
    const pitch = rng.range(11, 17)
    const cloud = makeSpiralGalaxy({
      seed: deriveSeed(sessionSeed, 'end-of-time-galaxy-stars'),
      stars: 160_000,
      scaleLength: GALAXY.scaleLength,
      arms,
      pitch,
    })
    // Recover where the arms are from the young stars (they trace them), so
    // the glow lines up: circular mean of each star's phase along its arm.
    const tanPitch = Math.tan((pitch * Math.PI) / 180)
    let cx = 0
    let cy = 0
    for (let i = 0; i < cloud.count; i++) {
      if (cloud.kinds[i] !== 1) continue
      const x = cloud.positions[i * 3]
      const z = cloud.positions[i * 3 + 2]
      const r = Math.max(Math.hypot(x, z), 0.05 * GALAXY.scaleLength)
      const psi = arms * (Math.atan2(z, x) - Math.log(r / GALAXY.scaleLength) / tanPitch)
      cx += Math.cos(psi)
      cy += Math.sin(psi)
    }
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
    return {
      geometry: g,
      material: createGalaxyMaterial(),
      glowGeometry: new PlaneGeometry(50, 50).rotateX(-Math.PI / 2),
      glow: createGlowMaterial(arms, tanPitch, Math.atan2(cy, cx)),
    }
  }, [])

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
      glowGeometry.dispose()
      glow.dispose()
    },
    [geometry, material, glowGeometry, glow],
  )

  useFrame((state) => {
    const years = yearsAt(getProgress())
    material.uniforms.uGyr.value = years / 1e9
    // Seen from inside the disk, the band's glow is the sky's job (Sky.tsx): these only add a few stars to it.
    const [x, y, z] = systemPosition(years)
    const inside = 1 - smoothstep(0.05, 3, state.camera.position.distanceTo(tmp.set(x, y, z)))
    material.uniforms.uOpacity.value = lerp(1.3, 0.14, inside)
    glow.uniforms.uGyr.value = years / 1e9
    // From inside, the flat glow would be a hard line across the sky.
    glow.uniforms.uGlow.value = 0.5 * (1 - smoothstep(0.1, 0.8, inside))
    material.uniforms.uViewportHeight.value = state.size.height * state.viewport.dpr
    material.uniforms.uPixelRatio.value = state.viewport.dpr
  })

  return (
    <>
      <mesh geometry={glowGeometry} material={glow} />
      <points geometry={geometry} material={material} frustumCulled={false} />
    </>
  )
}
