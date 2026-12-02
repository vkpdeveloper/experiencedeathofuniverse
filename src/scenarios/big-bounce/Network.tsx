import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  type Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  ShaderMaterial,
  Vector3,
} from 'three'
import { createRng, deriveSeed } from '../../engine/random'
import { getProgress } from '../../engine/timeline'
import { getLook } from './look'

const NODES = 1500
const RADIUS = 3

/**
 * Quantum geometry as loop quantum gravity pictures it: a spin network.
 * Nodes are indivisible chunks of volume, links are quanta of area labelled by
 * spins j = 1/2, 1, 3/2, ... (area ∝ sqrt(j(j+1)), the smallest being the area
 * gap). Each node joins its four nearest neighbours, like the tetrahedral
 * (4-valent) nodes used in the theory.
 */
function makeSpinNetwork(seed: number) {
  const rng = createRng(deriveSeed(seed, 'spin-network'))
  const nodes: [number, number, number][] = []
  const minGap = 0.6 * RADIUS * Math.cbrt(1 / NODES)
  let tries = 0
  while (nodes.length < NODES && tries < NODES * 40) {
    tries++
    const [dx, dy, dz] = rng.direction()
    const r = RADIUS * Math.cbrt(rng.next())
    const p: [number, number, number] = [dx * r, dy * r, dz * r]
    if (nodes.some((q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2 < minGap * minGap)) continue
    nodes.push(p)
  }

  const seen = new Set<number>()
  const links: [number, number][] = []
  const nearIndex = [0, 0, 0, 0]
  const nearDist = [0, 0, 0, 0]
  nodes.forEach((a, i) => {
    nearDist.fill(Infinity)
    nodes.forEach((b, j) => {
      if (j === i) return
      const d = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2
      // Insertion into the sorted list of the four nearest.
      for (let n = 0; n < 4; n++) {
        if (d >= nearDist[n]) continue
        for (let m = 3; m > n; m--) {
          nearDist[m] = nearDist[m - 1]
          nearIndex[m] = nearIndex[m - 1]
        }
        nearDist[n] = d
        nearIndex[n] = j
        break
      }
    })
    for (let n = 0; n < 4; n++) {
      const j = nearIndex[n]
      const key = Math.min(i, j) * NODES + Math.max(i, j)
      if (seen.has(key)) continue
      seen.add(key)
      links.push([i, j])
    }
  })

  const starts = new Float32Array(links.length * 3)
  const ends = new Float32Array(links.length * 3)
  const spins = new Float32Array(links.length)
  const phases = new Float32Array(links.length)
  links.forEach(([from, to], n) => {
    starts.set(nodes[from], n * 3)
    ends.set(nodes[to], n * 3)
    // Small spins are most common; area grows as sqrt(j(j+1)).
    const twiceJ = 1 + Math.floor(rng.next() ** 2.2 * 6)
    const spin = twiceJ / 2
    spins[n] = Math.sqrt(spin * (spin + 1)) / Math.sqrt(0.75)
    phases[n] = rng.range(0, Math.PI * 2)
  })

  const positions = new Float32Array(nodes.length * 3)
  const volumes = new Float32Array(nodes.length)
  nodes.forEach((p, i) => {
    positions.set(p, i * 3)
    volumes[i] = 0.6 + rng.next() ** 2 * 1.4
  })
  return { starts, ends, spins, phases, linkCount: links.length, positions, volumes }
}

export function Network({ seed }: { seed: number }) {
  const group = useRef<Group>(null)
  const net = useMemo(() => makeSpinNetwork(seed), [seed])

  const linkGeometry = useMemo(() => {
    const g = new InstancedBufferGeometry()
    // A ribbon quad: x runs along the link (0..1), y across it (-1..1).
    g.setAttribute('position', new BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3))
    g.setIndex([0, 1, 2, 0, 2, 3])
    g.setAttribute('aStart', new InstancedBufferAttribute(net.starts, 3))
    g.setAttribute('aEnd', new InstancedBufferAttribute(net.ends, 3))
    g.setAttribute('aSpin', new InstancedBufferAttribute(net.spins, 1))
    g.setAttribute('aPhase', new InstancedBufferAttribute(net.phases, 1))
    g.instanceCount = net.linkCount
    return g
  }, [net])

  const nodeGeometry = useMemo(() => {
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(net.positions, 3))
    g.setAttribute('volume', new BufferAttribute(net.volumes, 1))
    return g
  }, [net])

  const uniforms = useMemo(
    () => ({
      uScale: { value: 1 },
      uOpacity: { value: 0 },
      uFlare: { value: 0 },
      uTime: { value: 0 },
      uColor: { value: new Vector3(1, 1, 1) },
      uViewport: { value: [1000, 1000] },
      uPixelRatio: { value: 1 },
    }),
    [],
  )

  const linkMaterial = useMemo(
    () =>
      new ShaderMaterial({
        uniforms,
        vertexShader: /* glsl */ `
          attribute vec3 aStart;
          attribute vec3 aEnd;
          attribute float aSpin;
          attribute float aPhase;
          uniform float uScale;
          uniform float uFlare;
          uniform float uTime;
          uniform vec2 uViewport;
          uniform float uPixelRatio;
          varying float vAcross;
          varying float vLight;
          void main() {
            vec4 a = modelViewMatrix * vec4(aStart * uScale, 1.0);
            vec4 b = modelViewMatrix * vec4(aEnd * uScale, 1.0);
            vec4 ca = projectionMatrix * a;
            vec4 cb = projectionMatrix * b;
            vec2 aspect = vec2(uViewport.x / uViewport.y, 1.0);
            vec2 sa = ca.xy / ca.w * aspect;
            vec2 sb = cb.xy / cb.w * aspect;
            vec2 dir = normalize(sb - sa + 1e-6);
            vec2 nrm = vec2(-dir.y, dir.x);
            vec4 c = mix(ca, cb, position.x);
            float depth = -mix(a.z, b.z, position.x);
            // Width in CSS pixels: thicker for larger spins, thinner with distance.
            float px = (1.1 + 1.6 * aSpin) * clamp(3.0 / depth, 0.35, 2.2) * (1.0 + 0.6 * uFlare) * uPixelRatio;
            c.xy += nrm / aspect * (px / uViewport.y) * 2.0 * position.y * c.w;
            gl_Position = c;
            if (a.z > -0.05 || b.z > -0.05) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            vAcross = position.y;
            // Quantum jitter: links flicker gently (decorative).
            float flicker = 0.75 + 0.25 * sin(uTime * (0.7 + aSpin * 0.4) + aPhase);
            float fog = exp(-max(depth - 2.0, 0.0) * 0.16);
            vLight = aSpin * flicker * fog * (0.6 + 0.8 * uFlare);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uOpacity;
          uniform vec3 uColor;
          varying float vAcross;
          varying float vLight;
          void main() {
            float core = exp(-vAcross * vAcross * 3.5);
            gl_FragColor = vec4(uColor * core * vLight * uOpacity * 0.24, 1.0);
          }
        `,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: AdditiveBlending,
      }),
    [uniforms],
  )

  const nodeMaterial = useMemo(
    () =>
      new ShaderMaterial({
        uniforms,
        vertexShader: /* glsl */ `
          attribute float volume;
          uniform float uScale;
          uniform float uFlare;
          uniform float uTime;
          uniform vec2 uViewport;
          uniform float uPixelRatio;
          varying float vLight;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position * uScale, 1.0);
            gl_Position = projectionMatrix * mv;
            float depth = max(-mv.z, 0.05);
            float px = 0.07 * volume * projectionMatrix[1][1] * uViewport.y * 0.5 / depth * (1.0 + uFlare);
            gl_PointSize = clamp(px, 2.0 * uPixelRatio, 60.0 * uPixelRatio);
            float fog = exp(-max(depth - 2.0, 0.0) * 0.16);
            float pulse = 0.8 + 0.2 * sin(uTime * 1.3 + position.x * 9.0 + position.y * 5.0);
            vLight = volume * fog * pulse * (0.6 + 1.0 * uFlare);
            if (mv.z > -0.05) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uOpacity;
          uniform vec3 uColor;
          varying float vLight;
          void main() {
            vec2 d = gl_PointCoord * 2.0 - 1.0;
            float r2 = dot(d, d);
            if (r2 > 1.0) discard;
            float glow = exp(-r2 * 9.0) + 0.15 * exp(-r2 * 2.5);
            gl_FragColor = vec4(uColor * glow * vLight * uOpacity * 0.9, 1.0);
          }
        `,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: AdditiveBlending,
      }),
    [uniforms],
  )

  useEffect(
    () => () => {
      linkGeometry.dispose()
      nodeGeometry.dispose()
      linkMaterial.dispose()
      nodeMaterial.dispose()
    },
    [linkGeometry, nodeGeometry, linkMaterial, nodeMaterial],
  )

  useFrame((state) => {
    const look = getLook(getProgress())
    uniforms.uScale.value = look.netScale
    uniforms.uOpacity.value = look.netOpacity
    uniforms.uFlare.value = look.netFlare
    uniforms.uTime.value = state.clock.elapsedTime
    uniforms.uColor.value.set(...look.flowColor)
    uniforms.uViewport.value[0] = state.size.width * state.viewport.dpr
    uniforms.uViewport.value[1] = state.size.height * state.viewport.dpr
    uniforms.uPixelRatio.value = state.viewport.dpr
    if (group.current) {
      group.current.visible = look.netOpacity > 0.002
      group.current.rotation.set(look.netSpin * 0.4, look.netSpin, 0)
    }
  })

  return (
    <group ref={group}>
      <mesh geometry={linkGeometry} material={linkMaterial} frustumCulled={false} />
      <points geometry={nodeGeometry} material={nodeMaterial} frustumCulled={false} />
    </group>
  )
}
