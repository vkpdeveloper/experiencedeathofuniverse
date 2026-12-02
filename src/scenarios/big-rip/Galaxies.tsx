import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  PlaneGeometry,
  ShaderMaterial,
  Vector3,
  type Group,
  type Texture,
} from 'three'
import { megaparsec } from '../../engine/physics/constants'
import { createRng, deriveSeed } from '../../engine/random'
import { makeCosmicWeb } from '../../engine/universe/cosmicWeb'
import { ATLAS_GRID, ATLAS_KINDS, createGalaxyAtlas } from '../../engine/universe/galaxyAtlas'
import { frame, placeGroup, viewBand } from './frame'
import { tearUniforms, TEAR_GLSL } from './glsl'
import { orbitAngle, stretchOf } from './motion'
import { clusterPeriod, cosmosAt, unbindAt, type Cosmos } from './physics'

// Galaxies as camera-facing sprites from the engine's galaxy atlas.
// - The cosmic web (units: Mpc) simply rides the expansion: r = a(t) r_today.
// - Our home cluster (units: 0.1 Mpc) is bound until the rip overpowers each
//   galaxy's orbit, outer members first, then they drift off radially and
//   stretch along their motion.

const vertexShader = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  ${TEAR_GLSL}
  attribute vec3 offset;
  attribute float gSize;
  attribute float rotation;
  attribute float cell;
  attribute float tilt;
  attribute float brightness;
  #ifdef CLUSTER
  attribute float release;
  attribute vec3 axis;
  attribute float period;
  uniform vec3 uCenter;
  uniform vec3 uCenterBefore;
  #else
  uniform float uExpansion;
  uniform float uExpansionBefore;
  #endif
  uniform float uSizeScale;
  varying vec2 vUv;
  varying vec3 vLight;

  vec3 rotateAbout(vec3 v, vec3 k, float a) {
    return v * cos(a) + cross(k, v) * sin(a) + k * dot(k, v) * (1.0 - cos(a));
  }

  vec3 galaxyAt(float logDt, vec3 center) {
    #ifdef CLUSTER
      float s = release - logDt;
      float angle = orbitAngle(0.0, period, release, logDt);
      return center + rotateAbout(offset, axis, angle) * stretchOf(s);
    #else
      return offset * center.x;
    #endif
  }

  void main() {
    #ifdef CLUSTER
      vec3 now = galaxyAt(uLogDt, uCenter);
      vec3 before = galaxyAt(uLogDt + uLookback, uCenterBefore);
    #else
      vec3 now = galaxyAt(uLogDt, vec3(uExpansion));
      vec3 before = galaxyAt(uLogDt + uLookback, vec3(uExpansionBefore));
    #endif
    vec4 mv = modelViewMatrix * vec4(now, 1.0);
    vec4 mvBefore = modelViewMatrix * vec4(before, 1.0);
    float worldSize = gSize * uSizeScale * length(modelMatrix[0].xyz);
    float px = worldSize * projectionMatrix[1][1] * uResolution.y * 0.5 / max(-mv.z, 1e-6);
    float minPx = 1.6;
    float flux = clamp(px / minPx, 0.0, 1.0);
    float scale = max(px, minPx) / max(px, 1e-6);

    vec2 corner = position.xy;
    corner.y *= tilt;
    float c = cos(rotation), s = sin(rotation);
    corner = vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y) * worldSize * scale;

    // Motion streak: stretch the sprite along its apparent motion.
    vec2 motion = mv.xy - mvBefore.xy;
    float len = length(motion);
    float stretch = 1.0;
    if (len > 1e-9) {
      vec2 dir = motion / len;
      float lenSprite = min(len, worldSize * scale * 40.0);
      float along = dot(corner, dir);
      corner += dir * sign(along) * lenSprite * 0.5;
      stretch = 1.0 + lenSprite / (worldSize * scale);
    }
    mv.xy += corner;
    gl_Position = projectionMatrix * mv;
    #include <logdepthbuf_vertex>

    float gx = mod(cell, ${ATLAS_GRID}.0);
    float gy = floor(cell / ${ATLAS_GRID}.0);
    vUv = (vec2(gx, ${ATLAS_GRID - 1}.0 - gy) + uv) / ${ATLAS_GRID}.0;
    vLight = redshiftTint(now) * brightness * pow(flux, 0.4) / stretch;
  }
`

const fragmentShader = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  uniform sampler2D uAtlas;
  uniform float uOpacity;
  varying vec2 vUv;
  varying vec3 vLight;
  void main() {
    #include <logdepthbuf_fragment>
    vec3 col = texture2D(uAtlas, vUv).rgb;
    gl_FragColor = vec4(col * vLight * uOpacity * 2.2, 1.0);
  }
`

function createGalaxyMaterial(atlas: Texture, redshift: Texture, cluster: boolean) {
  return new ShaderMaterial({
    defines: cluster ? { CLUSTER: '' } : {},
    uniforms: {
      ...tearUniforms(redshift),
      uAtlas: { value: atlas },
      uOpacity: { value: 1 },
      uSizeScale: { value: 1 },
      uExpansion: { value: 1 },
      uExpansionBefore: { value: 1 },
      uCenter: { value: new Vector3() },
      uCenterBefore: { value: new Vector3() },
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

type Instances = Record<string, { data: Float32Array; size: number }>

function useInstancedSprites(instances: Instances, count: number) {
  const geometry = useMemo(() => {
    const g = new InstancedBufferGeometry()
    const quad = new PlaneGeometry(1, 1)
    g.index = quad.index
    g.setAttribute('position', quad.getAttribute('position'))
    g.setAttribute('uv', quad.getAttribute('uv'))
    for (const [name, { data, size }] of Object.entries(instances)) {
      g.setAttribute(name, new InstancedBufferAttribute(data, size))
    }
    g.instanceCount = count
    quad.dispose()
    return g
  }, [instances, count])
  useEffect(() => () => geometry.dispose(), [geometry])
  return geometry
}

// --- Home cluster ----------------------------------------------------------

const CLUSTER_UNIT = 0.1 * megaparsec

/**
 * A rich cluster around our galaxy (units of 0.1 Mpc): ~400 galaxies within
 * 2.5 Mpc, ellipticals concentrated toward the core, a giant elliptical at the
 * centre. Its centre sits ~0.5 Mpc from us.
 */
function makeCluster(seed: number) {
  const rng = createRng(deriveSeed(seed, 'big-rip-cluster'))
  const count = 420
  const offset = new Float32Array(count * 3)
  const gSize = new Float32Array(count)
  const rotation = new Float32Array(count)
  const cell = new Float32Array(count)
  const tilt = new Float32Array(count)
  const brightness = new Float32Array(count)
  const release = new Float32Array(count)
  const axis = new Float32Array(count * 3)
  const period = new Float32Array(count)
  const ellipticals = ATLAS_KINDS.flatMap((k, i) => (k === 'elliptical' ? [i] : []))
  const spirals = ATLAS_KINDS.flatMap((k, i) => (k === 'elliptical' ? [] : [i]))

  for (let i = 0; i < count; i++) {
    const central = i === 0
    // Projected King-like profile: dense core of ~0.2 Mpc, wings to 2.5 Mpc.
    const rMpc = central ? 0.01 : Math.min(2.5, 0.2 * Math.sqrt(rng.next() ** -1.1 - 1) + 0.04)
    const [dx, dy, dz] = rng.direction()
    offset.set([dx * rMpc * 10, dy * rMpc * 10, dz * rMpc * 10], i * 3)
    // Orbit axis perpendicular to the radius, so the orbit keeps its distance.
    const ref = Math.abs(dy) < 0.9 ? [0, 1, 0] : [1, 0, 0]
    let ax = dy * ref[2] - dz * ref[1]
    let ay = dz * ref[0] - dx * ref[2]
    let az = dx * ref[1] - dy * ref[0]
    const t = rng.range(0, Math.PI * 2)
    const bx = dy * az - dz * ay
    const by = dz * ax - dx * az
    const bz = dx * ay - dy * ax
    ax = ax * Math.cos(t) + bx * Math.sin(t)
    ay = ay * Math.cos(t) + by * Math.sin(t)
    az = az * Math.cos(t) + bz * Math.sin(t)
    const l = Math.hypot(ax, ay, az)
    axis.set([ax / l, ay / l, az / l], i * 3)
    period[i] = clusterPeriod(rMpc)
    release[i] = Math.log10(unbindAt(period[i]))
    // Morphology-density relation: the core is mostly ellipticals.
    const pEll = central ? 1 : 0.25 + 0.55 * Math.exp(-rMpc / 0.5)
    cell[i] = rng.next() < pEll ? rng.pick(ellipticals) : rng.pick(spirals)
    gSize[i] = central ? 1.6 : 0.3 * Math.exp(rng.normal() * 0.4)
    rotation[i] = rng.range(0, Math.PI * 2)
    tilt[i] = central ? 0.8 : rng.range(0.2, 1)
    brightness[i] = central ? 1.6 : Math.exp(rng.normal() * 0.45)
  }

  const [cx, cy, cz] = rng.direction()
  const centerMpc = 0.5
  return {
    count,
    center: new Vector3(cx, cy * 0.4, cz).normalize().multiplyScalar(centerMpc * 10),
    /** We orbit the centre too, and are torn from it like everyone else. */
    homeRelease: Math.log10(unbindAt(clusterPeriod(centerMpc))),
    instances: {
      offset: { data: offset, size: 3 },
      gSize: { data: gSize, size: 1 },
      rotation: { data: rotation, size: 1 },
      cell: { data: cell, size: 1 },
      tilt: { data: tilt, size: 1 },
      brightness: { data: brightness, size: 1 },
      release: { data: release, size: 1 },
      axis: { data: axis, size: 3 },
      period: { data: period, size: 1 },
    } satisfies Instances,
  }
}

// --- Cosmic web --------------------------------------------------------------

function makeWeb(seed: number) {
  const web = makeCosmicWeb(seed, { count: 20000, radius: 280 })
  const rng = createRng(deriveSeed(seed, 'big-rip-local-web'))
  // Clusters sit where filaments meet. Thread a few filaments from our cluster
  // to the nearest nodes of the web, reusing one in five web galaxies, so the
  // neighbourhood that stays in reach longest is not empty.
  const nodes = web.clusters
    .map((c) => ({ c, d: Math.hypot(c[0], c[1], c[2]) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 4)
  for (let i = 0; i < web.count; i++) {
    const o = web.offsets
    if (i % 5 === 0) {
      const { c, d } = nodes[i % nodes.length]
      const t = Math.min(d, 90) / d * rng.next() ** 1.6
      const spread = 0.8 + 1.6 * t
      o.set([c[0] * t + rng.normal() * spread, c[1] * t + rng.normal() * spread, c[2] * t + rng.normal() * spread], i * 3)
    }
    // The home cluster is drawn separately.
    if (Math.hypot(o[i * 3], o[i * 3 + 1], o[i * 3 + 2]) < 3.5) web.brightness[i] = 0
  }
  return {
    count: web.count,
    instances: {
      offset: { data: web.offsets, size: 3 },
      gSize: { data: web.sizes, size: 1 },
      rotation: { data: web.rotations, size: 1 },
      cell: { data: web.cells, size: 1 },
      tilt: { data: web.tilts, size: 1 },
      brightness: { data: web.brightness, size: 1 },
    } satisfies Instances,
  }
}

const before: Cosmos = { dt: 0, a: 1, hubble: 0, horizon: 0 }
const centerTmp = new Vector3()

export function Galaxies({ seed, redshift }: { seed: number; redshift: Texture }) {
  const webGroup = useRef<Group>(null)
  const clusterGroup = useRef<Group>(null)
  const atlas = useMemo(() => createGalaxyAtlas(deriveSeed(seed, 'big-rip-atlas')), [seed])
  const web = useMemo(() => makeWeb(seed), [seed])
  const cluster = useMemo(() => makeCluster(seed), [seed])
  const webMaterial = useMemo(() => createGalaxyMaterial(atlas, redshift, false), [atlas, redshift])
  const clusterMaterial = useMemo(() => createGalaxyMaterial(atlas, redshift, true), [atlas, redshift])
  const webGeometry = useInstancedSprites(web.instances, web.count)
  const clusterGeometry = useInstancedSprites(cluster.instances, cluster.count)

  useEffect(
    () => () => {
      atlas.dispose()
      webMaterial.dispose()
      clusterMaterial.dispose()
    },
    [atlas, webMaterial, clusterMaterial],
  )

  useFrame(() => {
    const w = webGroup.current
    const c = clusterGroup.current
    if (!w || !c) return

    const webFade = viewBand(20.5, 30)
    w.visible = webFade > 0 && frame.p < 0.5
    if (w.visible) {
      placeGroup(w, 0, megaparsec, [webMaterial])
      const u = webMaterial.uniforms
      u.uExpansion.value = frame.cosmos.a
      u.uExpansionBefore.value = cosmosAt(10 ** (frame.logDt + frame.lookback), before).a
      u.uOpacity.value = webFade
      u.uSizeScale.value = 7
    }

    const clusterFade = viewBand(19.2, 30)
    c.visible = clusterFade > 0 && frame.p < 0.53
    if (c.visible) {
      placeGroup(c, 0, CLUSTER_UNIT, [clusterMaterial])
      const u = clusterMaterial.uniforms
      const k = (logDt: number) => stretchOf(cluster.homeRelease - logDt)
      // The centre orbits us (equivalently, we orbit it) until we are torn away.
      const turn = (logDt: number) => orbitAngle(0, clusterPeriod(0.5), 10 ** logDt, cluster.homeRelease, logDt)
      const place = (logDt: number, out: Vector3) =>
        out.copy(cluster.center).applyAxisAngle(Y_AXIS, turn(logDt)).multiplyScalar(k(logDt))
      place(frame.logDt, u.uCenter.value)
      place(frame.logDt + frame.lookback, centerTmp)
      u.uCenterBefore.value.copy(centerTmp)
      u.uOpacity.value = clusterFade
      u.uSizeScale.value = 1.5
    }
  })

  return (
    <>
      <group ref={webGroup}>
        <mesh geometry={webGeometry} material={webMaterial} frustumCulled={false} />
      </group>
      <group ref={clusterGroup}>
        <mesh geometry={clusterGeometry} material={clusterMaterial} frustumCulled={false} />
      </group>
    </>
  )
}

const Y_AXIS = new Vector3(0, 1, 0)
