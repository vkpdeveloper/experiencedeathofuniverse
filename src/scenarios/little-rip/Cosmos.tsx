import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  Color,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  PlaneGeometry,
  ShaderMaterial,
} from 'three'
import { smoothstep } from '../../engine/mapping'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { createRng, deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import { makeCosmicWeb } from '../../engine/universe/cosmicWeb'
import { createDeepFieldMaterial, DeepField } from '../../engine/universe/DeepField'
import { ATLAS_GRID, ATLAS_KINDS, createGalaxyAtlas } from '../../engine/universe/galaxyAtlas'
import { makeSpiralGalaxy } from '../../engine/universe/makeGalaxy'
import {
  buildEscapeGeometries,
  createEscapePointsMaterial,
  createEscapeTrailsMaterial,
  ESCAPE_GLSL,
  escapeUniforms,
  releaseAttributes,
  updateEscape,
} from './escape'
import { clusterOmega, galaxyOmega, lnScale, timeAt } from './model'

// Stage A, in units of 10 kpc: our galaxy at the centre of its cluster, with
// the cosmic web of other clusters beyond. Visible until the dive at p ~ 0.4.

const UNIT_PER_MPC = 100
export const COSMOS_END = 0.41

/** How far the galaxy's stars have aged: blue stars die, red dwarfs remain. */
const ageAt = (t: number) => smoothstep(Math.log(8), Math.log(900), Math.log(Math.max(t, 1e-3)))

function makeHomeGalaxy(seed: number) {
  const cloud = makeSpiralGalaxy({ seed: deriveSeed(seed, 'home-galaxy'), stars: 60_000, scaleLength: 0.33, starSize: 0.0038 })
  const rng = createRng(deriveSeed(seed, 'home-galaxy-age'))
  const omegas = new Float64Array(cloud.count)
  const aged = new Float32Array(cloud.count * 3)
  for (let i = 0; i < cloud.count; i++) {
    const x = cloud.positions[i * 3]
    const y = cloud.positions[i * 3 + 1]
    const z = cloud.positions[i * 3 + 2]
    omegas[i] = galaxyOmega(Math.hypot(x, y, z) * 10)
    // A trillion years on, only red dwarfs (~2900-3500 K) still shine; the blue
    // stars and glowing gas are long gone, leaving faint white dwarfs.
    const lum = Math.max(cloud.colors[i * 3], cloud.colors[i * 3 + 1], cloud.colors[i * 3 + 2])
    const keep = cloud.kinds[i] === 0 ? 0.95 : 0.2
    const [r, g, b] = blackbodyRgb(rng.range(2900, 3500))
    aged.set([r * lum * keep * 1.4, g * lum * keep * 1.4, b * lum * keep * 1.4], i * 3)
  }
  return { cloud: { ...cloud, omegas }, aged }
}

// Cluster galaxies orbit the centre until they let go. Isothermal: v = 1000 km/s
// at every radius, so the angular rate falls as 1/r. Shown about 10^10 times
// slower than the film's clock (a real orbit takes ~3 Gyr at 0.5 Mpc).
const ORBIT_GLSL = /* glsl */ `
  attribute vec3 aAxis;
  attribute float aSpin;
  vec3 orbit(vec3 p) {
    float a = aSpin * min(uProgress, aRelease);
    return p * cos(a) + cross(aAxis, p) * sin(a);
  }
`
const SPIN_PER_MPC = 5

function makeCluster(seed: number, count = 360) {
  const rng = createRng(deriveSeed(seed, 'home-cluster'))
  const offsets = new Float32Array(count * 3)
  const sizes = new Float32Array(count)
  const rotations = new Float32Array(count)
  const cells = new Float32Array(count)
  const tilts = new Float32Array(count)
  const brightness = new Float32Array(count)
  const omegas = new Float64Array(count)
  const axes = new Float32Array(count * 3)
  const spins = new Float32Array(count)
  const ellipticals = ATLAS_KINDS.flatMap((k, i) => (k === 'elliptical' ? [i] : []))
  for (let i = 0; i < count; i++) {
    // Isothermal cluster: density ~ r^-2, so radius is uniform in [0.15, 2.2] Mpc.
    const rMpc = 0.15 + 2.05 * rng.next()
    const [dx, dy, dz] = rng.direction()
    offsets.set([dx * rMpc * UNIT_PER_MPC, dy * rMpc * UNIT_PER_MPC * 0.75, dz * rMpc * UNIT_PER_MPC], i * 3)
    omegas[i] = clusterOmega(rMpc)
    // Orbit axis: any direction perpendicular to the galaxy's position.
    const [ax, ay, az] = rng.direction()
    const ox = dx, oy = dy * 0.75, oz = dz
    let kx = ay * oz - az * oy
    let ky = az * ox - ax * oz
    let kz = ax * oy - ay * ox
    const kl = Math.hypot(kx, ky, kz) || 1
    kx /= kl
    ky /= kl
    kz /= kl
    axes.set([kx, ky, kz], i * 3)
    spins[i] = SPIN_PER_MPC / rMpc
    // Ellipticals crowd the core (morphology-density relation).
    cells[i] = rng.next() < 0.75 - rMpc * 0.25 ? rng.pick(ellipticals) : rng.int(0, ATLAS_GRID * ATLAS_GRID)
    sizes[i] = 4.6 * Math.exp(rng.normal() * 0.4)
    rotations[i] = rng.range(0, Math.PI * 2)
    tilts[i] = rng.range(0.2, 1)
    brightness[i] = 0.9 * Math.exp(rng.normal() * 0.45)
  }
  return { offsets, sizes, rotations, cells, tilts, brightness, omegas, axes, spins, count }
}

function createClusterMaterial(seed: number) {
  return new ShaderMaterial({
    uniforms: {
      ...escapeUniforms(),
      uAtlas: { value: createGalaxyAtlas(deriveSeed(seed, 'cluster-atlas')) },
      uOpacity: { value: 1 },
      uTint: { value: new Color(1, 1, 1) },
      uViewportHeight: { value: 1000 },
      uPixelRatio: { value: 1 },
    },
    vertexShader: /* glsl */ `
      ${ESCAPE_GLSL}
      ${ORBIT_GLSL}
      attribute vec3 offset;
      attribute float gSize;
      attribute float rotation;
      attribute float cell;
      attribute float tilt;
      attribute float brightness;
      uniform float uViewportHeight;
      uniform float uPixelRatio;
      varying vec2 vUv;
      varying float vLight;
      void main() {
        vec4 mv = modelViewMatrix * vec4(orbit(offset) * headFactor(), 1.0);
        float px = gSize * projectionMatrix[1][1] * uViewportHeight * 0.5 / max(-mv.z, 1e-4);
        float minPx = 1.6 * uPixelRatio;
        float flux = clamp(px / minPx, 0.0, 1.0);
        float scale = max(px, minPx) / max(px, 1e-6);
        vec2 corner = position.xy;
        corner.y *= tilt;
        float c = cos(rotation), s = sin(rotation);
        corner = vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y);
        mv.xy += corner * gSize * scale;
        gl_Position = projectionMatrix * mv;
        if (mv.z > 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        float gx = mod(cell, ${ATLAS_GRID}.0);
        float gy = floor(cell / ${ATLAS_GRID}.0);
        vUv = (vec2(gx, ${ATLAS_GRID - 1}.0 - gy) + uv) / ${ATLAS_GRID}.0;
        // Escaping galaxies recede and redden out of sight.
        vLight = brightness * pow(flux, 0.4) * exp(-0.16 * escapedFolds());
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uAtlas;
      uniform float uOpacity;
      uniform vec3 uTint;
      varying vec2 vUv;
      varying float vLight;
      void main() {
        vec3 col = texture2D(uAtlas, vUv).rgb;
        gl_FragColor = vec4(col * uTint * vLight * uOpacity * 1.6, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

// The smooth glow of the disk's billions of unresolved stars, lying in its plane.
function createDiskGlowMaterial() {
  return new ShaderMaterial({
    uniforms: { uColor: { value: new Color() }, uOpacity: { value: 1 } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 vPos;
      void main() {
        vPos = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vPos;
      void main() {
        #include <logdepthbuf_fragment>
        float r = length(vPos);
        // Exponential disk (scale length 0.33, as the stars) plus a compact bulge.
        float light = 0.22 * exp(-r / 0.33) + 0.5 * exp(-r * r / 0.012);
        gl_FragColor = vec4(uColor * light * uOpacity * smoothstep(2.4, 1.6, r), 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

const AGED_TINT = new Color(1, 0.6, 0.38)
const DISK_YOUNG = new Color(...blackbodyRgb(5200))
const DISK_OLD = new Color(...blackbodyRgb(3100))
const WHITE = new Color(1, 1, 1)

export function Cosmos() {
  const group = useRef<Group>(null)
  const spin = useRef<Group>(null)

  const web = useMemo(() => makeCosmicWeb(sessionSeed), [])
  const deepField = useMemo(() => {
    const m = createDeepFieldMaterial(sessionSeed)
    // The deep field sits in a group scaled to our units; its sprite sizes are added in view space.
    m.uniforms.uSizeScale.value = UNIT_PER_MPC
    m.uniforms.uFadeDistance.value = 320 * UNIT_PER_MPC
    return m
  }, [])

  const cluster = useMemo(() => makeCluster(sessionSeed), [])
  const clusterGeometry = useMemo(() => {
    const g = new InstancedBufferGeometry()
    const quad = new PlaneGeometry(1, 1)
    g.index = quad.index
    g.setAttribute('position', quad.getAttribute('position'))
    g.setAttribute('uv', quad.getAttribute('uv'))
    const rel = releaseAttributes(cluster.omegas)
    g.setAttribute('offset', new InstancedBufferAttribute(cluster.offsets, 3))
    g.setAttribute('gSize', new InstancedBufferAttribute(cluster.sizes, 1))
    g.setAttribute('rotation', new InstancedBufferAttribute(cluster.rotations, 1))
    g.setAttribute('cell', new InstancedBufferAttribute(cluster.cells, 1))
    g.setAttribute('tilt', new InstancedBufferAttribute(cluster.tilts, 1))
    g.setAttribute('brightness', new InstancedBufferAttribute(cluster.brightness, 1))
    g.setAttribute('aLogW2', new InstancedBufferAttribute(rel.logW2, 1))
    g.setAttribute('aRelease', new InstancedBufferAttribute(rel.release, 1))
    g.setAttribute('aKRelease', new InstancedBufferAttribute(rel.kRelease, 1))
    g.setAttribute('aAxis', new InstancedBufferAttribute(cluster.axes, 3))
    g.setAttribute('aSpin', new InstancedBufferAttribute(cluster.spins, 1))
    g.instanceCount = cluster.count
    return g
  }, [cluster])
  const clusterMaterial = useMemo(() => createClusterMaterial(sessionSeed), [])
  // Faint threads behind galaxies that have broken free.
  const clusterTrails = useMemo(() => {
    const colors = new Float32Array(cluster.count * 3)
    const [r, g, b] = blackbodyRgb(4200)
    for (let i = 0; i < cluster.count; i++) {
      const k = cluster.brightness[i]
      colors.set([r * k, g * k, b * k], i * 3)
    }
    const { points, lines } = buildEscapeGeometries(
      { positions: cluster.offsets, colors, sizes: cluster.sizes, omegas: cluster.omegas, count: cluster.count },
      { aAxis: { array: cluster.axes, size: 3 }, aSpin: { array: cluster.spins, size: 1 } },
    )
    points.dispose()
    const material = createEscapeTrailsMaterial({ fade: 0.3, trailBrightness: 0.9, attributes: ORBIT_GLSL, positionChunk: 'base = orbit(base);' })
    return { geometry: lines, material }
  }, [cluster])

  const galaxy = useMemo(() => {
    const { cloud, aged } = makeHomeGalaxy(sessionSeed)
    return buildEscapeGeometries(cloud, { color2: { array: aged, size: 3 } })
  }, [])
  const galaxyMaterials = useMemo(() => {
    const options = { attributes: 'attribute vec3 color2;', colorChunk: 'col = mix(color, color2, uMix);' }
    return {
      points: createEscapePointsMaterial({ ...options, fade: 0.55 }),
      trails: createEscapeTrailsMaterial({ ...options, fade: 0.8, trailBrightness: 0.1 }),
    }
  }, [])

  const diskGlow = useMemo(() => ({ geometry: new PlaneGeometry(5, 5), material: createDiskGlowMaterial() }), [])

  useEffect(
    () => () => {
      diskGlow.geometry.dispose()
      diskGlow.material.dispose()
      deepField.uniforms.uAtlas.value.dispose()
      deepField.dispose()
      clusterGeometry.dispose()
      clusterMaterial.uniforms.uAtlas.value.dispose()
      clusterMaterial.dispose()
      clusterTrails.geometry.dispose()
      clusterTrails.material.dispose()
      galaxy.points.dispose()
      galaxy.lines.dispose()
      galaxyMaterials.points.dispose()
      galaxyMaterials.trails.dispose()
    },
    [diskGlow, deepField, clusterGeometry, clusterMaterial, clusterTrails, galaxy, galaxyMaterials],
  )

  useFrame((state) => {
    const p = getProgress()
    const g = group.current
    if (!g) return
    const fadeOut = 1 - smoothstep(0.392, COSMOS_END, p)
    g.visible = fadeOut > 0
    if (!g.visible) return
    const t = timeAt(p)
    const age = ageAt(t)
    // The disk turns once per ~230 million years; shown as a slow rigid turn
    // (billions of times slower than the film's clock) so it reads as alive.
    if (spin.current) spin.current.rotation.y = -p * 6

    // Distant clusters are not bound to us: they ride the expansion away and redshift out of view.
    const lnA = lnScale(t)
    deepField.uniforms.uExpansion.value = Math.exp(Math.min(lnA, 12))
    const redshift = smoothstep(0, 3, lnA)
    ;(deepField.uniforms.uTint.value as Color).copy(WHITE).lerp(AGED_TINT, redshift)
    deepField.uniforms.uOpacity.value = Math.exp(-0.55 * lnA) * fadeOut

    clusterMaterial.uniforms.uViewportHeight.value = state.size.height * state.viewport.dpr
    clusterMaterial.uniforms.uPixelRatio.value = state.viewport.dpr
    updateEscape(p, clusterMaterial, clusterTrails.material, galaxyMaterials.points, galaxyMaterials.trails)
    clusterTrails.material.uniforms.uOpacity.value = fadeOut
    ;(clusterMaterial.uniforms.uTint.value as Color).copy(WHITE).lerp(AGED_TINT, age).multiplyScalar(1 - 0.4 * age)
    clusterMaterial.uniforms.uOpacity.value = fadeOut

    for (const m of [galaxyMaterials.points, galaxyMaterials.trails]) {
      m.uniforms.uMix.value = age
      m.uniforms.uOpacity.value = fadeOut
    }
    // The glow goes as the outer stars let go (from 30 kpc at p ~ 0.273).
    const unravel = 1 - smoothstep(0.272, 0.33, p)
    ;(diskGlow.material.uniforms.uColor.value as Color).copy(DISK_YOUNG).lerp(DISK_OLD, age)
    diskGlow.material.uniforms.uOpacity.value = fadeOut * unravel * (1 + 0.6 * age)
    galaxyMaterials.points.uniforms.uViewportHeight.value = state.size.height * state.viewport.dpr
    galaxyMaterials.points.uniforms.uPixelRatio.value = state.viewport.dpr
  })

  return (
    <group ref={group}>
      <group scale={UNIT_PER_MPC}>
        <DeepField galaxies={web} material={deepField} />
      </group>
      <mesh geometry={clusterGeometry} material={clusterMaterial} frustumCulled={false} />
      <lineSegments geometry={clusterTrails.geometry} material={clusterTrails.material} frustumCulled={false} />
      <group ref={spin}>
        <mesh geometry={diskGlow.geometry} material={diskGlow.material} rotation-x={-Math.PI / 2} frustumCulled={false} />
        <points geometry={galaxy.points} material={galaxyMaterials.points} frustumCulled={false} />
        <lineSegments geometry={galaxy.lines} material={galaxyMaterials.trails} frustumCulled={false} />
      </group>
    </group>
  )
}
