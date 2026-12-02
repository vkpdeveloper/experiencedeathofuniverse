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
import { smoothstep } from '../../engine/mapping'
import { frame, OPENING_CAMERA, placeGroup, viewBand } from './frame'
import { tearUniforms, TEAR_GLSL } from './glsl'
import { orbitAngle, stretchOf } from './motion'
import { clusterPeriod, cosmosAt, logDtAt, unbindAt, type Cosmos } from './physics'

// Galaxies as camera-facing sprites from the engine's galaxy atlas.
// - The cosmic web (units: Mpc) simply rides the expansion: r = a(t) r_today.
// - Our home cluster (units: 0.1 Mpc) is bound until the rip overpowers each
//   galaxy's orbit, outer members first, then they drift off radially and
//   stretch along their motion.

/** Comoving Mpc: about the size of a galaxy group. */
const CROWD_RADIUS = 2

const vertexShader = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  ${TEAR_GLSL}
  #define CROWD_RADIUS ${CROWD_RADIUS.toFixed(1)}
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
  attribute float crowd;
  uniform float uExpansion;
  uniform float uExpansionBefore;
  #endif
  uniform float uSizeScale;
  uniform float uGlowSize;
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
    #ifdef GLOW
      float worldSize = uGlowSize * length(modelMatrix[0].xyz);
    #else
      float worldSize = gSize * uSizeScale * length(modelMatrix[0].xyz);
    #endif
    float px = worldSize * projectionMatrix[1][1] * uResolution.y * 0.5 / max(-mv.z, 1e-6);
    float minPx = 1.6 * uPixelRatio;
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
    #ifdef GLOW
      vUv = uv;
    #else
      vUv = (vec2(gx, ${ATLAS_GRID - 1}.0 - gy) + uv) / ${ATLAS_GRID}.0;
    #endif
    vLight = redshiftTint(now) * brightness * pow(flux, 0.4) / stretch;
    #ifndef CLUSTER
      // Crowding: once a group shrinks on screen toward the size of one
      // sprite (or haze), its galaxies overlap and would add up to a white
      // blob. Share the light instead, as a real exposure of the group would.
      float groupPx = CROWD_RADIUS * uExpansion * length(modelMatrix[0].xyz) * projectionMatrix[1][1] * uResolution.y * 0.5 / max(-mv.z, 1e-6);
      float overlap = crowd * min(1.0, pow(max(px, minPx) / max(groupPx, 1e-6), 2.0));
      #ifdef GLOW
        vLight /= max(1.0, overlap * 1.2);
      #else
        vLight /= max(1.0, overlap * 0.3);
      #endif
    #endif
    #ifdef GLOW
      // A haze right next to the camera would wash out the frame.
      vLight *= smoothstep(3.0, 10.0, -mv.z / worldSize);
    #elif !defined(CLUSTER)
      // So would web galaxies sweeping past the lens.
      vLight *= smoothstep(2.0, 8.0, -mv.z);
    #endif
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
    #ifdef GLOW
      // Soft light of a whole stretch of filament (see makeWeb).
      vec2 d = vUv * 2.0 - 1.0;
      float r2 = dot(d, d);
      if (r2 > 1.0) discard;
      vec3 col = vec3(1.0, 0.86, 0.72) * (exp(-r2 * 5.0) - 0.0067);
      gl_FragColor = vec4(col * vLight * uOpacity, 1.0);
    #else
      vec3 col = texture2D(uAtlas, vUv).rgb;
      gl_FragColor = vec4(col * vLight * uOpacity * 2.2, 1.0);
    #endif
  }
`

const DEFINES = {
  web: {},
  glow: { GLOW: '' },
  cluster: { CLUSTER: '' },
  clusterGlow: { CLUSTER: '', GLOW: '' },
}

function createGalaxyMaterial(atlas: Texture, redshift: Texture, kind: keyof typeof DEFINES) {
  return new ShaderMaterial({
    defines: DEFINES[kind],
    uniforms: {
      ...tearUniforms(redshift),
      uAtlas: { value: atlas },
      uOpacity: { value: 1 },
      uSizeScale: { value: 1 },
      uGlowSize: { value: 1 },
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

  const centerMpc = 0.5
  return {
    count,
    // Behind our galaxy as seen from the opening shot, a little to one side,
    // so the pull-back reveals the cluster around us.
    center: new Vector3(...OPENING_CAMERA).normalize().negate().applyAxisAngle(Y_AXIS, 0.15).multiplyScalar(centerMpc * 10),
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
  const web = makeCosmicWeb(seed, { count: 60000, radius: 280 })
  const rng = createRng(deriveSeed(seed, 'big-rip-local-web'))
  // The web generator only draws bright galaxies (~7e-4 per Mpc^3). Around us
  // the real count, dwarfs included, is ~0.1 per Mpc^3 (Karachentsev 2013), and
  // the last galaxies inside the shrinking horizon are the nearest ones. So one
  // in three web galaxies is moved into our neighbourhood, within ~50 Mpc:
  // groups scattered through it, and filaments threaded from our cluster
  // toward the nearest nodes.
  const nodes = web.clusters
    .map((c) => ({ c, d: Math.hypot(c[0], c[1], c[2]) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 6)
  const groups = Array.from({ length: 90 }, () => {
    const [dx, dy, dz] = rng.direction()
    const r = 5 + 45 * rng.next() ** 0.9
    return [dx * r, dy * r, dz * r]
  })
  const o = web.offsets
  for (let i = 0; i < web.count; i++) {
    if (i % 3 === 0) {
      if (i % 6 === 0 || i % 9 === 0) {
        const g = rng.pick(groups)
        const s = rng.range(0.8, 3)
        o.set([g[0] + rng.normal() * s, g[1] + rng.normal() * s, g[2] + rng.normal() * s], i * 3)
      } else {
        const { c, d } = nodes[i % nodes.length]
        const t = (Math.min(d, 60) / d) * rng.next() ** 1.5
        const spread = 1.6 + 0.08 * t * d
        o.set([c[0] * t + rng.normal() * spread, c[1] * t + rng.normal() * spread, c[2] * t + rng.normal() * spread], i * 3)
      }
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
      crowd: { data: crowding(web.offsets, web.brightness), size: 1 },
    } satisfies Instances,
  }
}

/**
 * Galaxies within CROWD_RADIUS (comoving Mpc) of each one, counted on a grid
 * of cells that size (3×3×3 block, scaled to the sphere's volume).
 */
function crowding(offsets: Float32Array, brightness: Float32Array) {
  const count = brightness.length
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`
  const cellOf = (i: number) => [0, 1, 2].map((k) => Math.floor(offsets[i * 3 + k] / CROWD_RADIUS))
  const cells = new Map<string, number>()
  for (let i = 0; i < count; i++) {
    if (brightness[i] === 0) continue
    const k = key(...(cellOf(i) as [number, number, number]))
    cells.set(k, (cells.get(k) ?? 0) + 1)
  }
  const crowd = new Float32Array(count)
  const sphere = (4 / 3) * Math.PI / 27
  for (let i = 0; i < count; i++) {
    const [x, y, z] = cellOf(i)
    let n = 0
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) n += cells.get(key(x + dx, y + dy, z + dz)) ?? 0
    crowd[i] = n * sphere
  }
  return crowd
}

const GLOW = 0.16
const before: Cosmos = { dt: 0, a: 1, hubble: 0, horizon: 0 }
const centerTmp = new Vector3()
const centerNow = new Vector3()

/**
 * Scene-unit shift that centres the frame on the cluster while we watch it
 * (it sits ~0.5 Mpc from us). Set here each frame, before Galaxy reads it
 * (Scene renders Galaxies first), so our galaxy moves with its cluster.
 */
export const clusterPan = new Vector3()

export function Galaxies({ seed, redshift }: { seed: number; redshift: Texture }) {
  const webGroup = useRef<Group>(null)
  const clusterGroup = useRef<Group>(null)
  const atlas = useMemo(() => createGalaxyAtlas(deriveSeed(seed, 'big-rip-atlas')), [seed])
  const web = useMemo(() => makeWeb(seed), [seed])
  const cluster = useMemo(() => makeCluster(seed), [seed])
  const webMaterial = useMemo(() => createGalaxyMaterial(atlas, redshift, 'web'), [atlas, redshift])
  const glowMaterial = useMemo(() => createGalaxyMaterial(atlas, redshift, 'glow'), [atlas, redshift])
  const clusterMaterial = useMemo(() => createGalaxyMaterial(atlas, redshift, 'cluster'), [atlas, redshift])
  const clusterGlowMaterial = useMemo(() => createGalaxyMaterial(atlas, redshift, 'clusterGlow'), [atlas, redshift])
  const webGeometry = useInstancedSprites(web.instances, web.count)
  const clusterGeometry = useInstancedSprites(cluster.instances, cluster.count)

  useEffect(
    () => () => {
      atlas.dispose()
      webMaterial.dispose()
      glowMaterial.dispose()
      clusterMaterial.dispose()
      clusterGlowMaterial.dispose()
    },
    [atlas, webMaterial, glowMaterial, clusterMaterial, clusterGlowMaterial],
  )

  useFrame(() => {
    const w = webGroup.current
    const c = clusterGroup.current
    if (!w || !c) return

    // After the web shot, fade the web quickly as we close in on the cluster.
    const webFade = frame.p > 0.2 ? 1 - smoothstep(0.2025, 0.2027, frame.p) : viewBand(20.5, 30)
    w.visible = webFade > 0 && frame.p < 0.5
    if (w.visible) {
      placeGroup(w, 0, megaparsec, [webMaterial, glowMaterial])
      const aBefore = cosmosAt(10 ** (frame.logDt + frame.lookback), before).a
      for (const m of [webMaterial, glowMaterial]) {
        const u = m.uniforms
        u.uExpansion.value = frame.cosmos.a
        u.uExpansionBefore.value = aBefore
        u.uOpacity.value = webFade
      }
      webMaterial.uniforms.uSizeScale.value = 7
      // Exaggerated for visibility: each galaxy also lights a 3 Mpc haze, so
      // the filaments read as threads of light the way deep surveys show them.
      // The haze grows as sqrt(a) so the thinning web still reads as a web.
      glowMaterial.uniforms.uGlowSize.value = 3 * Math.sqrt(frame.cosmos.a)
      glowMaterial.uniforms.uOpacity.value = webFade * GLOW * smoothstep(23.0, 23.6, frame.logView)
    }

    const panWeight = smoothstep(0.205, 0.225, frame.p) * (1 - smoothstep(0.356, 0.3562, frame.p))
    placeCenter(cluster.center, cluster.homeRelease, frame.logDt, clusterPan)
    clusterPan.multiplyScalar((-panWeight * CLUSTER_UNIT) / frame.view)

    const clusterFade = viewBand(19.2, 30)
    c.visible = clusterFade > 0 && frame.p < 0.53
    if (c.visible) {
      placeGroup(c, 0, CLUSTER_UNIT, [clusterMaterial, clusterGlowMaterial])
      c.position.add(clusterPan)
      // Early on the cluster turns slowly: streaks would only smear its sprites.
      const lookback = frame.lookback * smoothstep(0.16, 0.24, frame.p)
      placeCenter(cluster.center, cluster.homeRelease, frame.logDt, centerNow)
      placeCenter(cluster.center, cluster.homeRelease, frame.logDt + lookback, centerTmp)
      for (const m of [clusterMaterial, clusterGlowMaterial]) {
        const u = m.uniforms
        u.uLookback.value = lookback
        u.uCenter.value.copy(centerNow)
        u.uCenterBefore.value.copy(centerTmp)
        u.uOpacity.value = clusterFade
      }
      clusterMaterial.uniforms.uSizeScale.value = 1.5
      // Seen from far away the cluster is a knot of light (same exaggeration as the web).
      clusterGlowMaterial.uniforms.uGlowSize.value = 4
      clusterGlowMaterial.uniforms.uOpacity.value = clusterFade * 0.12 * smoothstep(21.6, 22.6, frame.logView)
    }
  })

  return (
    <>
      <group ref={webGroup}>
        <mesh geometry={webGeometry} material={glowMaterial} frustumCulled={false} />
        <mesh geometry={webGeometry} material={webMaterial} frustumCulled={false} />
      </group>
      <group ref={clusterGroup}>
        <mesh geometry={clusterGeometry} material={clusterGlowMaterial} frustumCulled={false} />
        <mesh geometry={clusterGeometry} material={clusterMaterial} frustumCulled={false} />
      </group>
    </>
  )
}

const Y_AXIS = new Vector3(0, 1, 0)
const HOME_PERIOD = clusterPeriod(0.5)
const turn = (logDt: number, homeRelease: number) => orbitAngle(0, HOME_PERIOD, 10 ** logDt, homeRelease, logDt)
/** Set so the cluster sits where makeCluster put it at this moment of the opening. */
const TURN_REF_LOGDT = logDtAt(0.04)

/** The cluster centre orbits us (equivalently, we orbit it) until we are torn away. */
function placeCenter(center: Vector3, homeRelease: number, logDt: number, out: Vector3) {
  const angle = turn(logDt, homeRelease) - turn(TURN_REF_LOGDT, homeRelease)
  return out.copy(center).applyAxisAngle(Y_AXIS, angle).multiplyScalar(stretchOf(homeRelease - logDt))
}
