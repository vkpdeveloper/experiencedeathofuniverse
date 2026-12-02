import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  type Group,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  ShaderMaterial,
} from 'three'
import { smoothstep } from '../../engine/mapping'
import { createRng, deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import { cutUniforms, CUT_GLSL } from './cut'
import { NOISE_GLSL, RIM_GLSL } from './glsl'

// Eternal inflation, drawn as a picture rather than to scale: a space that
// never stops inflating, in which bubble universes keep forming. Each bubble
// is a whole universe like ours seen from outside; ours (at the centre, around
// the real galaxy field) is one of them. Units: kpc, centred on our galaxy.

export const FOAM_RADIUS = 4.2e6
export const FOAM_CAMERA: [number, number, number] = [-1.05e6, -3.5e5, 1.15e6]
export const FOAM_TARGET: [number, number, number] = [5e5, 4.5e5, -5e5]
export const OUR_BUBBLE = 3.4e5
/** Interlude window in timeline progress. */
export const FOAM_IN = 0.25
export const FOAM_OUT = 0.5

type Bubble = { center: [number, number, number]; radius: number; birth: number; tint: [number, number, number] }

export function makeBubbles(seed: number) {
  const rng = createRng(deriveSeed(seed, 'end-of-time-foam'))
  const tints: [number, number, number][] = [
    [0.6, 0.72, 1],
    [0.75, 0.82, 1],
    [1, 0.82, 0.62],
    [0.85, 0.86, 0.9],
    [0.68, 0.88, 0.95],
  ]
  const bubbles: Bubble[] = [{ center: [0, 0, 0], radius: OUR_BUBBLE, birth: -1, tint: [1.7, 1.5, 1.25] }]
  let tries = 0
  while (bubbles.length < 70 && tries++ < 5000) {
    const radius = 10 ** rng.range(4.9, 5.9)
    const [dx, dy, dz] = rng.direction()
    const r = FOAM_RADIUS * Math.cbrt(rng.range(0.02, 1))
    const center: [number, number, number] = [dx * r, dy * r * 0.75, dz * r]
    // Bubbles that form later are pushed apart by inflation, so they rarely overlap.
    const nearCamera = Math.hypot(center[0] - FOAM_CAMERA[0], center[1] - FOAM_CAMERA[1], center[2] - FOAM_CAMERA[2]) < radius * 1.6
    if (nearCamera) continue
    const clear = bubbles.every((b) => Math.hypot(b.center[0] - center[0], b.center[1] - center[1], b.center[2] - center[2]) > (b.radius + radius) * 0.92)
    if (!clear) continue
    bubbles.push({ center, radius, birth: rng.range(0.05, 0.46), tint: rng.pick(tints) })
  }
  // A few bubbles inside bubbles: a universe with its own inflating vacuum.
  const parents = bubbles.slice(1).filter((b) => b.radius > 4e5)
  for (const parent of parents.slice(0, 14)) {
    const [dx, dy, dz] = rng.direction()
    const radius = parent.radius * rng.range(0.15, 0.32)
    const off = (parent.radius - radius) * rng.range(0.2, 0.8)
    bubbles.push({
      center: [parent.center[0] + dx * off, parent.center[1] + dy * off, parent.center[2] + dz * off],
      radius,
      birth: Math.min(0.47, parent.birth + rng.range(0.03, 0.12)),
      tint: rng.pick(tints),
    })
  }
  return bubbles
}

const GROW_GLSL = /* glsl */ `
  uniform float uP;
  uniform float uInflate;
  // Bubble walls race outward at nearly light speed, then the bubble is
  // carried along with the inflating space around it.
  float bubbleScale(float birth) {
    float t = clamp((uP - birth) / 0.03, 0.0, 1.0);
    return birth < 0.0 ? 1.0 : (1.0 - pow(1.0 - t, 3.0));
  }
`

function createShellMaterial() {
  return new ShaderMaterial({
    uniforms: { ...cutUniforms, uP: { value: 0 }, uInflate: { value: 1 }, uOpacity: { value: 1 } },
    vertexShader: /* glsl */ `
      ${GROW_GLSL}
      attribute vec3 center;
      attribute float radius;
      attribute float birth;
      attribute vec3 tint;
      varying vec3 vView;
      varying vec3 vNormalView;
      varying vec3 vTint;
      varying float vRadius;
      varying vec3 vLocal;
      varying float vYoung;
      void main() {
        float k = bubbleScale(birth);
        float inflate = birth < 0.0 ? 1.0 : uInflate;
        vLocal = position + center * 1e-5;
        // A newborn bubble is still hot; it dims as its universe expands and cools.
        vYoung = birth < 0.0 ? 0.0 : exp(-max(uP - birth, 0.0) / 0.035);
        vec3 world = center * inflate + position * radius * k * inflate;
        vec4 mv = modelViewMatrix * vec4(world, 1.0);
        vView = mv.xyz;
        vNormalView = normalize(mat3(modelViewMatrix) * position);
        vTint = tint;
        vRadius = radius * k * inflate;
        gl_Position = k <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      ${CUT_GLSL}
      ${RIM_GLSL}
      ${NOISE_GLSL}
      uniform float uOpacity;
      varying vec3 vView;
      varying vec3 vNormalView;
      varying vec3 vTint;
      varying float vRadius;
      varying vec3 vLocal;
      varying float vYoung;
      void main() {
        float side = cutSide(vView);
        if (side > 0.0) discard;
        float facing = abs(dot(normalize(vNormalView), normalize(-vView)));
        float rim = pow(max(1.0 - facing, 0.0), 3.0);
        // Farther bubbles fade into the haze, which gives the foam depth.
        float depth = 1.0 - 0.75 * smoothstep(1.5e6, 7e6, length(vView));
        // Each bubble holds a whole universe: a faint glow that is deepest
        // through the middle, mottled by the web of matter inside it.
        float web = fbm(vLocal * 5.0);
        float threads = pow(clamp(1.0 - abs(web - 0.5) * 3.2, 0.0, 1.0), 2.0);
        float body = facing * (0.02 + 0.07 * threads) * (0.6 + 0.8 * web);
        vec3 col = vTint * (0.006 + 0.2 * rim * (0.55 + 0.9 * web) + body) * depth;
        col += vec3(1.0, 0.9, 0.75) * vYoung * (0.25 * facing + 0.4 * rim) * depth;
        col += vec3(0.7, 0.72, 0.75) * edgeRim(side, vRadius * 0.025) * 0.6;
        gl_FragColor = vec4(col * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
  })
}

/** Points: specks of galaxies inside each bubble, and the inflating space between. */
function createSpeckMaterial() {
  return new ShaderMaterial({
    uniforms: { ...cutUniforms, uP: { value: 0 }, uInflate: { value: 1 }, uOpacity: { value: 1 }, uPixelRatio: { value: 1 } },
    vertexShader: /* glsl */ `
      ${CUT_GLSL}
      ${GROW_GLSL}
      attribute vec3 center;
      attribute vec4 local; // offset inside the bubble (unit ball), bubble radius
      attribute float birth;
      attribute vec3 color;
      uniform float uPixelRatio;
      varying vec3 vColor;
      void main() {
        float k = bubbleScale(birth);
        float inflate = birth < 0.0 ? 1.0 : uInflate;
        vec3 world = center * inflate + local.xyz * local.w * k * inflate;
        vec4 mv = modelViewMatrix * vec4(world, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = 1.6 * uPixelRatio;
        vColor = color;
        if (k <= 0.0 || cutSide(mv.xyz) > 0.0) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          gl_PointSize = 0.0;
        }
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying vec3 vColor;
      void main() {
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0) discard;
        gl_FragColor = vec4(vColor * exp(-r2 * 3.0) * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

function makeSpecks(bubbles: Bubble[], seed: number) {
  const rng = createRng(deriveSeed(seed, 'end-of-time-specks'))
  const perBubble = 46
  const between = 14000
  const count = (bubbles.length - 1) * perBubble + between
  const center = new Float32Array(count * 3)
  const local = new Float32Array(count * 4)
  const birth = new Float32Array(count)
  const color = new Float32Array(count * 3)
  let i = 0
  for (const b of bubbles.slice(1)) {
    for (let j = 0; j < perBubble; j++, i++) {
      const [dx, dy, dz] = rng.direction()
      const r = Math.cbrt(rng.next()) * 0.92
      center.set(b.center, i * 3)
      local.set([dx * r, dy * r, dz * r, b.radius], i * 4)
      birth[i] = b.birth + 0.012
      const f = rng.range(0.25, 0.7)
      color.set([b.tint[0] * f, b.tint[1] * f, b.tint[2] * f], i * 3)
    }
  }
  // The inflating background: faint, everywhere, carried apart by inflation.
  for (let j = 0; j < between; j++, i++) {
    const [dx, dy, dz] = rng.direction()
    const r = FOAM_RADIUS * 1.3 * Math.cbrt(rng.next())
    center.set([dx * r, dy * r * 0.8, dz * r], i * 3)
    local.set([0, 0, 0, 0], i * 4)
    birth[i] = 0 // outside every bubble, so it inflates
    const f = rng.range(0.03, 0.09)
    color.set([f * 1.0, f * 0.9, f * 0.85], i * 3)
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3))
  g.setAttribute('center', new BufferAttribute(center, 3))
  g.setAttribute('local', new BufferAttribute(local, 4))
  g.setAttribute('birth', new BufferAttribute(birth, 1))
  g.setAttribute('color', new BufferAttribute(color, 3))
  return g
}

/** How strongly the multiverse picture shows at progress p. */
export const foamVisibility = (p: number) => smoothstep(FOAM_IN, FOAM_IN + 0.04, p) * (1 - smoothstep(FOAM_OUT - 0.03, FOAM_OUT, p))

export function Multiverse() {
  const group = useRef<Group>(null)
  const assets = useMemo(() => {
    const bubbles = makeBubbles(sessionSeed)
    const base = new IcosahedronGeometry(1, 5)
    const shells = new InstancedBufferGeometry()
    shells.index = base.index
    shells.setAttribute('position', base.getAttribute('position'))
    shells.setAttribute('center', new InstancedBufferAttribute(Float32Array.from(bubbles.flatMap((b) => b.center)), 3))
    shells.setAttribute('radius', new InstancedBufferAttribute(Float32Array.from(bubbles.map((b) => b.radius)), 1))
    shells.setAttribute('birth', new InstancedBufferAttribute(Float32Array.from(bubbles.map((b) => b.birth)), 1))
    shells.setAttribute('tint', new InstancedBufferAttribute(Float32Array.from(bubbles.flatMap((b) => b.tint)), 3))
    shells.instanceCount = bubbles.length
    return {
      base,
      shells,
      specks: makeSpecks(bubbles, sessionSeed),
      shellMaterial: createShellMaterial(),
      speckMaterial: createSpeckMaterial(),
    }
  }, [])

  useEffect(
    () => () => {
      assets.base.dispose()
      assets.shells.dispose()
      assets.specks.dispose()
      assets.shellMaterial.dispose()
      assets.speckMaterial.dispose()
    },
    [assets],
  )

  useFrame((state) => {
    const p = getProgress()
    const camDistance = state.camera.position.length()
    const visible = foamVisibility(p) * smoothstep(2e5, 9e5, camDistance)
    if (group.current) group.current.visible = visible > 0.001
    // Space between bubbles keeps inflating; drawn gently, not to scale.
    const inflate = Math.exp(1.6 * Math.max(0, p - FOAM_IN))
    for (const m of [assets.shellMaterial, assets.speckMaterial]) {
      m.uniforms.uP.value = p
      m.uniforms.uInflate.value = inflate
      m.uniforms.uOpacity.value = visible
    }
    assets.speckMaterial.uniforms.uPixelRatio.value = state.viewport.dpr
  })

  return (
    <group ref={group}>
      <points geometry={assets.specks} material={assets.speckMaterial} frustumCulled={false} />
      <mesh geometry={assets.shells} material={assets.shellMaterial} frustumCulled={false} />
    </group>
  )
}
