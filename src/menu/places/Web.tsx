import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, type Mesh, PlaneGeometry, ShaderMaterial, Vector3 } from 'three'
import { smoothstep } from '../../engine/mapping'
import { createRng, type Rng } from '../../engine/random'
import type { GalaxyInstances } from '../../engine/universe/cosmicWeb'
import { createDeepFieldMaterial, DeepField } from '../../engine/universe/DeepField'
import { ATLAS_GRID, ATLAS_KINDS } from '../../engine/universe/galaxyAtlas'
import { alongFilament, CLUSTER_NODE, LOCAL, LONELY, UNIVERSE, web, WEB_RADIUS } from '../cosmos'
import { createDotMaterial, dotGeometry, useDots } from '../dots'
import { noiseTexture } from '../../engine/universe/noise'

// The large-scale structure of the universe: galaxies and thin gas strung
// along threads between dense knots, with sheets and empty voids between.

type Kind = 'knot' | 'thread' | 'sheet'

const lengths = web.filaments.map((f) => web.nodes[f.from].distanceTo(web.nodes[f.to]))
const totalLength = lengths.reduce((a, b) => a + b, 0)
const totalDegree = web.degree.reduce((a, b) => a + b, 0)

function pickWeighted(rng: Rng, weights: number[], total: number) {
  let roll = rng.next() * total
  let i = 0
  while (i < weights.length - 1 && roll > weights[i]) roll -= weights[i++]
  return i
}

/** A random spot in the web: mostly on threads, bunched at the knots, a little in the sheets. */
function scatter(rng: Rng, out: Vector3): Kind {
  const roll = rng.next()
  if (roll < 0.17) {
    const i = pickWeighted(rng, web.degree, totalDegree)
    const spread = (rng.next() < 0.7 ? 0.7 : 2.2) * (0.6 + 0.14 * web.degree[i])
    out.copy(web.nodes[i])
    out.x += rng.normal() * spread
    out.y += rng.normal() * spread
    out.z += rng.normal() * spread
    return 'knot'
  }
  const i = pickWeighted(rng, lengths, totalLength)
  const f = web.filaments[i]
  if (roll < 0.9) {
    // Small groups bead the thread; the rest thins out toward its middle.
    const beaded = rng.next() < 0.35
    const u = rng.next()
    const t = beaded ? ((i * 0.37 + rng.int(0, 6) * 0.19) % 1) + rng.normal() * 0.02 : u < 0.5 ? u ** 1.3 : 1 - (1 - u) ** 1.3
    // Mostly a tight core, with a loose sleeve of strays around it.
    const loose = rng.next()
    const spread = loose < 0.6 ? 0.28 : loose < 0.9 ? 0.8 : 2.2
    alongFilament(f, Math.min(1, Math.max(0, t)), out)
    out.x += rng.normal() * spread
    out.y += rng.normal() * spread
    out.z += rng.normal() * spread
    return 'thread'
  }
  // A sheet spans two threads that meet at a knot.
  const other = web.filaments.find((g) => g !== f && (g.from === f.from || g.to === f.from)) ?? f
  const far = web.nodes[other.from === f.from ? other.to : other.from]
  let u = rng.next()
  let v = rng.next()
  if (u + v > 1) {
    u = 1 - u
    v = 1 - v
  }
  out
    .copy(web.nodes[f.from])
    .multiplyScalar(1 - u - v)
    .addScaledVector(web.nodes[f.to], u)
    .addScaledVector(far, v)
  out.x += rng.normal() * 0.9
  out.y += rng.normal() * 0.9
  out.z += rng.normal() * 0.9
  return 'sheet'
}

const edgeFade = (p: Vector3) => 1 - smoothstep(0.84 * WEB_RADIUS, 1.02 * WEB_RADIUS, p.length())

/**
 * The thin gas of the web. `haze` makes wide faint puffs instead of fine
 * dots: drawn together, the puffs glow and the dots give the grain.
 */
function makeGas(count: number, haze: boolean) {
  const rng = createRng(haze ? 33 : 31)
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const sizes = new Float32Array(count)
  const p = new Vector3()
  for (let i = 0; i < count; i++) {
    const kind = scatter(rng, p)
    const mix = rng.next()
    // Gold where it is dense and hot, blue to violet along the threads.
    const rgb =
      kind === 'knot'
        ? [1, 0.72 + 0.12 * mix, 0.42 + 0.3 * mix]
        : kind === 'thread'
          ? [0.22 + 0.5 * mix, 0.36 + 0.14 * mix, 1]
          : [0.16, 0.22, 0.7]
    const light = edgeFade(p) * (kind === 'sheet' ? 0.4 : 1) * (haze ? 0.075 : rng.range(0.18, 0.8))
    positions.set([p.x, p.y, p.z], i * 3)
    colors.set([rgb[0] * light, rgb[1] * light, rgb[2] * light], i * 3)
    sizes[i] = haze ? rng.range(1.6, 3.6) : rng.range(0.1, 0.26)
  }
  return dotGeometry(positions, colors, sizes)
}

function makeGalaxies(count: number, inCluster: number): GalaxyInstances {
  const rng = createRng(32)
  // One more: the dwarf galaxy alone in the void.
  const total = count + inCluster + 1
  const offsets = new Float32Array(total * 3)
  const sizes = new Float32Array(total)
  const rotations = new Float32Array(total)
  const cells = new Float32Array(total)
  const tilts = new Float32Array(total)
  const brightness = new Float32Array(total)
  const ellipticals = ATLAS_KINDS.flatMap((k, i) => (k === 'elliptical' ? [i] : []))
  const p = new Vector3()
  const cluster = web.nodes[CLUSTER_NODE]

  for (let i = 0; i < total; i++) {
    let elliptical = false
    if (i < count) {
      // Keep the sky around our own galaxies clear: these stand in for far ones.
      let kind: Kind
      do kind = scatter(rng, p)
      while (p.distanceTo(LOCAL.offset) < 4)
      elliptical = kind === 'knot' && rng.next() < 0.6
      sizes[i] = 0.11 * Math.exp(rng.normal() * 0.5)
      brightness[i] = Math.exp(rng.normal() * 0.5) * edgeFade(p)
    } else if (i < count + inCluster) {
      // The cluster: hundreds of galaxies in one swarm, mostly old ellipticals,
      // with one giant at the centre.
      const giant = i === count
      const spread = giant ? 0 : rng.next() < 0.4 ? 0.5 : 1.5
      p.set(cluster.x + rng.normal() * spread, cluster.y + rng.normal() * spread * 0.7, cluster.z + rng.normal() * spread)
      elliptical = giant || rng.next() < 0.6
      sizes[i] = giant ? 1.25 : 0.2 * Math.exp(rng.normal() * 0.55)
      brightness[i] = giant ? 1 : 0.8 * Math.exp(rng.normal() * 0.35)
    } else {
      p.copy(LONELY)
      sizes[i] = 0.5
      brightness[i] = 0.8
    }
    offsets.set([p.x, p.y, p.z], i * 3)
    cells[i] = elliptical ? rng.pick(ellipticals) : i >= count + inCluster ? ATLAS_KINDS.indexOf('irregular') : rng.int(0, ATLAS_GRID * ATLAS_GRID)
    rotations[i] = rng.range(0, Math.PI * 2)
    tilts[i] = elliptical ? rng.range(0.6, 1) : rng.range(0.2, 1)
  }
  return { offsets, sizes, rotations, cells, tilts, brightness, count: total, clusters: [] }
}

/** The million-degree gas that fills a cluster, as X-ray telescopes see it. */
function createHotGasMaterial() {
  return new ShaderMaterial({
    uniforms: { uNoise: { value: noiseTexture() }, uOpacity: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv * 2.0 - 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uNoise;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float r = length(vUv);
        float n = texture2D(uNoise, vUv * 0.35 + 0.2).r;
        float m = texture2D(uNoise, vUv * 0.9 + 0.6).g;
        float gas = exp(-r * (3.2 + 2.0 * n)) * (0.55 + 0.9 * m) * (1.0 - smoothstep(0.7, 1.0, r));
        vec3 col = mix(vec3(0.5, 0.2, 1.0), vec3(1.0, 0.45, 0.8), n) * gas;
        gl_FragColor = vec4(col * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: AdditiveBlending,
  })
}

const HOT_GAS = new PlaneGeometry(16, 16)

export function Web() {
  const gas = useMemo(() => makeGas(150_000, false), [])
  const haze = useMemo(() => makeGas(18_000, true), [])
  const gasMaterial = useMemo(() => createDotMaterial({ minPixels: 1, maxPixels: 12, sharp: 5, vanish: true, fog: 0.035, falloff: 1 }), [])
  const hazeMaterial = useMemo(() => createDotMaterial({ minPixels: 1, maxPixels: 48, sharp: 3.2, vanish: true, fog: 0.035, falloff: 1 }), [])
  const galaxies = useMemo(() => makeGalaxies(7000, 520), [])
  const galaxyMaterial = useMemo(() => createDeepFieldMaterial(7), [])
  const hotGas = useMemo(() => createHotGasMaterial(), [])
  const halo = useRef<Mesh>(null)

  useEffect(
    () => () => {
      gas.dispose()
      haze.dispose()
      gasMaterial.dispose()
      hazeMaterial.dispose()
      galaxyMaterial.uniforms.uAtlas.value.dispose()
      galaxyMaterial.dispose()
      hotGas.dispose()
    },
    [gas, haze, gasMaterial, hazeMaterial, galaxyMaterial, hotGas],
  )

  useDots(gasMaterial, UNIVERSE)
  useDots(hazeMaterial, UNIVERSE)
  useFrame(({ camera }) => {
    const zoom = Math.log10(UNIVERSE.size)
    // Close to one galaxy the web's gas is far too thin to see, and from
    // inside a galaxy even the other galaxies are lost among its stars.
    // From inside, far fewer dots lie along each line of sight than from
    // outside, so they are turned up to keep the web glowing.
    const thin = (1 - smoothstep(0.5, 1.1, zoom)) * (1 + 1.3 * smoothstep(-1.2, -0.2, zoom))
    gasMaterial.uniforms.uOpacity.value = thin
    hazeMaterial.uniforms.uOpacity.value = thin
    galaxyMaterial.uniforms.uOpacity.value = 1 - smoothstep(3.2, 4.2, zoom)
    galaxyMaterial.uniforms.uSizeScale.value = UNIVERSE.size
    galaxyMaterial.uniforms.uFadeDistance.value = 1e30
    hotGas.uniforms.uOpacity.value = 0.3 * smoothstep(-0.6, 0.1, zoom) * (1 - smoothstep(0.6, 1.2, zoom))
    halo.current?.quaternion.copy(camera.quaternion)
  })

  return (
    <>
      <points geometry={haze} material={hazeMaterial} frustumCulled={false} />
      <points geometry={gas} material={gasMaterial} frustumCulled={false} />
      <DeepField galaxies={galaxies} material={galaxyMaterial} />
      <mesh ref={halo} geometry={HOT_GAS} material={hotGas} position={web.nodes[CLUSTER_NODE]} />
    </>
  )
}
