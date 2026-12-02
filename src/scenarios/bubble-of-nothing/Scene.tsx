import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three'
import { CinematicEffects } from '../../engine/CinematicEffects'
import { smoothstep } from '../../engine/mapping'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { earthRadius, megaparsec, solarRadius } from '../../engine/physics/constants'
import { createRng, deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import { createGalaxyAtlas } from '../../engine/universe/galaxyAtlas'
import { makeSpiralGalaxy, sampleStellarTemperature } from '../../engine/universe/makeGalaxy'
import { useShots, type Shot } from '../../engine/useShots'
import { createEdgeUniforms } from './edgeGlsl'
import {
  createDeepFieldMaterial,
  createEarthMaterial,
  createEdgeSurfaceMaterial,
  createGalaxyStarMaterial,
  createGridMaterial,
  createRingMaterial,
  createSkyMaterial,
  createSunMaterial,
} from './materials'
import { DISK_SCALE_KPC, kpc, P, R_KK, type Model, type Vec3 } from './model'

// Layers are placed around the view focus at the origin, at a scale of
// state.V metres per unit. Layers far beyond the view are pulled in toward
// the camera (keeping their directions) so their coordinates fit in floats.
const MAX_LAYER_EXTENT = 1e7
const LATTICE_EXTENT = 9 // in hidden-circle radii
const LATTICE_SPACING = 0.8

function makeDeepFieldGeometry(model: Model) {
  const { web } = model
  const g = new InstancedBufferGeometry()
  const quad = new PlaneGeometry(1, 1)
  g.index = quad.index
  g.setAttribute('position', quad.getAttribute('position'))
  g.setAttribute('uv', quad.getAttribute('uv'))
  g.setAttribute('offset', new InstancedBufferAttribute(web.offsets, 3))
  g.setAttribute('gSize', new InstancedBufferAttribute(web.sizes, 1))
  g.setAttribute('rotation', new InstancedBufferAttribute(web.rotations, 1))
  g.setAttribute('cell', new InstancedBufferAttribute(web.cells, 1))
  g.setAttribute('tilt', new InstancedBufferAttribute(web.tilts, 1))
  g.setAttribute('brightness', new InstancedBufferAttribute(web.brightness, 1))
  g.instanceCount = web.count
  quad.dispose()
  return g
}

function makeGalaxyGeometry() {
  const cloud = makeSpiralGalaxy({ seed: deriveSeed(sessionSeed, 'home'), stars: 70_000, scaleLength: DISK_SCALE_KPC })
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(cloud.positions, 3))
  g.setAttribute('color', new BufferAttribute(cloud.colors, 3))
  g.setAttribute('size', new BufferAttribute(cloud.sizes, 1))
  return g
}

/** The night sky from the Sun: stars at infinity with the Milky Way band in the disk plane (local y = pole). */
function makeSkyGeometry(count = 14000) {
  const rng = createRng(deriveSeed(sessionSeed, 'bon-sky'))
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const sizes = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const inBand = rng.next() < 0.55
    let d: [number, number, number]
    if (inBand) {
      const lon = rng.range(0, Math.PI * 2)
      const lat = rng.normal() * 0.12
      d = [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)]
    } else d = rng.direction()
    positions.set(d, i * 3)
    const rgb = blackbodyRgb(sampleStellarTemperature(rng.next))
    // Number counts rise ~4x per magnitude, so most stars are faint.
    const flux = (0.06 + 2.2 * rng.next() ** 9) * (inBand ? 0.6 : 1)
    colors.set([rgb[0] * flux, rgb[1] * flux, rgb[2] * flux], i * 3)
    sizes[i] = 1.5 + Math.min(flux, 1.5) * 2.5
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(positions, 3))
  g.setAttribute('color', new BufferAttribute(colors, 3))
  g.setAttribute('size', new BufferAttribute(sizes, 1))
  return g
}

/**
 * Galaxies beyond the modelled cosmic web, too far to resolve: a faint even
 * scatter of points in every direction. It is what the hole is seen against.
 */
function makeFarGeometry(count = 40000) {
  const rng = createRng(deriveSeed(sessionSeed, 'bon-far'))
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const sizes = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    positions.set(rng.direction(), i * 3)
    // Integrated starlight of whole galaxies: warm white, from old red to young blue.
    const rgb = blackbodyRgb(rng.range(3800, 8000))
    const flux = 0.05 + 0.5 * rng.next() ** 6
    colors.set([rgb[0] * flux, rgb[1] * flux, rgb[2] * flux], i * 3)
    sizes[i] = 1.4 + flux * 2
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(positions, 3))
  g.setAttribute('color', new BufferAttribute(colors, 3))
  g.setAttribute('size', new BufferAttribute(sizes, 1))
  return g
}

function makeRingGeometry() {
  const torus = new TorusGeometry(1, 0.035, 4, 32)
  const g = new InstancedBufferGeometry()
  g.index = torus.index
  g.setAttribute('position', torus.getAttribute('position'))
  const steps = Math.round(LATTICE_EXTENT / LATTICE_SPACING)
  const bases: number[] = []
  for (let i = -steps; i <= steps; i++) {
    for (let j = -steps; j <= steps; j++) {
      if (Math.hypot(i, j) * LATTICE_SPACING <= LATTICE_EXTENT) bases.push(i * LATTICE_SPACING, 0, j * LATTICE_SPACING)
    }
  }
  g.setAttribute('iPos', new InstancedBufferAttribute(new Float32Array(bases), 3))
  g.instanceCount = bases.length / 3
  torus.dispose()
  return g
}

/**
 * Place a layer whose origin is our galaxy (cosmic origin) around the focus F.
 * Returns the metres per unit actually used: V, or coarser for layers so far
 * away that their coordinates would not fit in 32-bit floats.
 */
function placeLayer(group: Group | null, F: Vec3, V: number, unit: number, extent: number) {
  const vEff = Math.max(V, (Math.hypot(F[0], F[1], F[2]) + extent) / MAX_LAYER_EXTENT)
  group?.position.set(-F[0] / vEff, -F[1] / vEff, -F[2] / vEff)
  group?.scale.setScalar(unit / vEff)
  return vEff
}

const v3 = (...terms: [Vec3, number][]): [number, number, number] => {
  const out: [number, number, number] = [0, 0, 0]
  for (const [v, k] of terms) for (let i = 0; i < 3; i++) out[i] += v[i] * k
  return out
}
const withLength = (v: [number, number, number], l: number): [number, number, number] => {
  const k = l / Math.hypot(...v)
  return [v[0] * k, v[1] * k, v[2] * k]
}

export function BubbleScene({ model }: { model: Model }) {
  const edge = useMemo(() => createEdgeUniforms(), [])
  const res = useMemo(() => {
    const atlas = createGalaxyAtlas(sessionSeed)
    const toSun = new Vector3(...model.nSun).negate()
    const lattice = createGridMaterial(edge)
    lattice.uniforms.uSpacing.value = LATTICE_SPACING
    lattice.uniforms.uExtent.value = LATTICE_EXTENT
    const rings = createRingMaterial(edge)
    const surface = createEdgeSurfaceMaterial(edge)
    surface.uniforms.uSpacing.value = LATTICE_SPACING
    surface.uniforms.uExtent.value = LATTICE_EXTENT
    rings.uniforms.uExtent.value = LATTICE_EXTENT
    const deep = createDeepFieldMaterial(edge, atlas, false)
    const deepMirror = createDeepFieldMaterial(edge, atlas, true)
    // Same size boost as the engine backdrop, so the deep field reads.
    for (const m of [deep, deepMirror]) m.uniforms.uSizeScale.value = 2.2
    const stars = createGalaxyStarMaterial(edge, false)
    const starsMirror = createGalaxyStarMaterial(edge, true)
    for (const m of [stars, starsMirror]) m.uniforms.uSizeScale.value = 1.5
    return {
      atlas,
      deepGeo: makeDeepFieldGeometry(model),
      galaxyGeo: makeGalaxyGeometry(),
      skyGeo: makeSkyGeometry(),
      farGeo: makeFarGeometry(),
      ringGeo: makeRingGeometry(),
      gridGeo: new PlaneGeometry(LATTICE_EXTENT * 2, LATTICE_EXTENT * 2),
      sunGeo: new SphereGeometry(1, 96, 64),
      deep,
      deepMirror,
      stars,
      starsMirror,
      sky: createSkyMaterial(edge, false),
      skyMirror: createSkyMaterial(edge, true),
      far: createSkyMaterial(edge, false),
      farMirror: createSkyMaterial(edge, true),
      rings,
      surface,
      surfaceGeo: new SphereGeometry(1, 64, 48),
      grid: lattice,
      sun: createSunMaterial(edge, false),
      sunMirror: createSunMaterial(edge, true),
      earth: createEarthMaterial(edge, false, toSun),
      earthMirror: createEarthMaterial(edge, true, toSun),
    }
  }, [edge, model])

  useEffect(
    () => () => {
      for (const r of Object.values(res)) r.dispose()
    },
    [res],
  )

  const orientation = useMemo(() => {
    const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), new Vector3(...model.g))
    return q.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), model.spin))
  }, [model])

  const shots = useMemo<Shot[]>(() => {
    const { n, g, side, up, gPerp } = model
    const D = model.D / megaparsec
    const O: [number, number, number] = [0, 0, 0]
    return [
      { at: 0, target: O, position: withLength(v3([n, 0.75], [g, 0.55], [side, 0.35]), 38), minDistance: 4, maxDistance: 600 },
      { at: 0.14, target: O, position: [2.6, 4.4, 3.6], minDistance: 1.6, maxDistance: 60 },
      { at: 0.36, target: O, position: [5.4, 3.0, 6.8], minDistance: 3.5, maxDistance: 80 },
      { at: P.galaxies, target: O, position: v3([n, 1.1 * D], [side, 0.45 * D], [up, 0.25 * D]), minDistance: 2, maxDistance: 900 },
      { at: P.home, target: O, position: v3([gPerp, 16], [n, 5], [side, 3]), minDistance: 2, maxDistance: 600 },
      { at: P.sun, target: O, position: v3([side, 3.0], [n, 1.25], [gPerp, 0.7]), minDistance: 1.4, maxDistance: 60 },
      { at: P.after, target: O, position: v3([n, 2.4 * D], [side, 1.6 * D], [up, 0.5 * D]), minDistance: 5, maxDistance: 1500 },
    ]
  }, [model])
  useShots(shots)

  // Material pairs (direct and mirror) updated together each frame.
  const pairs = useMemo(
    () => ({
      deep: [res.deep, res.deepMirror],
      stars: [res.stars, res.starsMirror],
      sky: [res.sky, res.skyMirror],
      far: [res.far, res.farMirror],
    }),
    [res],
  )

  const web = useRef<Group>(null)
  const galaxy = useRef<Group>(null)
  const sky = useRef<Group>(null)
  const far = useRef<Group>(null)
  const lattice = useRef<Group>(null)
  const sun = useRef<Group>(null)
  const earth = useRef<Group>(null)
  const surface = useRef<Mesh>(null)
  const s = useMemo(() => model.newState(), [model])

  useFrame((frame) => {
    const p = getProgress()
    model.state(p, s)
    const { V, F, a } = s
    const viewportHeight = frame.size.height * frame.viewport.dpr

    edge.uBOn.value = s.holeOn ? 1 : 0
    edge.uBN.value.set(...s.nF)
    edge.uBA.value.set(...s.nF).multiplyScalar(-s.sdF / V)
    edge.uBW.value = Math.min(s.W / V, 1e15)

    // Cosmic web (comoving Mpc, stretched by the expansion).
    const webUnit = a * megaparsec
    const webV = placeLayer(web.current, F, V, webUnit, 300 * megaparsec)
    for (const m of pairs.deep) {
      m.uniforms.uRatio.value = V / webV
      m.uniforms.uModelScale.value = webUnit / webV
      m.uniforms.uViewportHeight.value = viewportHeight
    }

    // Our galaxy (kpc), bound, so it does not expand.
    const galV = placeLayer(galaxy.current, F, V, kpc, 20 * kpc)
    for (const m of pairs.stars) {
      m.uniforms.uRatio.value = V / galV
      m.uniforms.uModelScale.value = kpc / galV
      m.uniforms.uViewportHeight.value = viewportHeight
    }

    // Sky from inside the galaxy, at infinity; only once we are near the Sun.
    const skyOpacity = p > 0.7 && p < P.after + 0.03 ? smoothstep(16.5, 15, Math.log10(V)) : 0
    if (sky.current) sky.current.visible = skyOpacity > 0
    for (const m of pairs.sky) {
      m.uniforms.uRatio.value = 0
      m.uniforms.uOpacity.value = skyOpacity
      m.uniforms.uPixelRatio.value = frame.viewport.dpr
    }

    // Unresolved far galaxies, behind everything; dimmer once the Milky Way's stars fill the sky.
    const farOpacity = 1 - 0.5 * skyOpacity
    if (far.current) far.current.visible = farOpacity > 0
    for (const m of pairs.far) {
      m.uniforms.uRatio.value = 0
      m.uniforms.uOpacity.value = farOpacity
      m.uniforms.uPixelRatio.value = frame.viewport.dpr
    }

    // The hidden circles, in units of their radius, around the starting point.
    const latticeScale = R_KK / V
    const latticeOpacity = smoothstep(-2.4, -1.2, Math.log10(latticeScale)) * (1 - smoothstep(1.5, 2.5, Math.log10(latticeScale)))
    if (lattice.current) {
      lattice.current.visible = latticeOpacity > 0.001 && p < P.galaxies + 0.02
      lattice.current.position.set((model.Nc[0] * a - F[0]) / V, (model.Nc[1] * a - F[1]) / V, (model.Nc[2] * a - F[2]) / V)
      lattice.current.scale.setScalar(latticeScale)
    }
    res.rings.uniforms.uWR.value = s.t >= 0 ? s.W / R_KK : 1
    res.rings.uniforms.uK.value = s.t >= 0 ? 1 : s.pinch
    res.rings.uniforms.uOpacity.value = latticeOpacity * 0.4
    res.grid.uniforms.uOpacity.value = latticeOpacity

    // While it is small, the edge as a whole: a curved mirror of the grid.
    const surfaceOn = lattice.current?.visible === true && s.holeOn && s.W / V < 1e4
    if (surface.current) {
      surface.current.visible = surfaceOn
      surface.current.position.set(...s.nF).multiplyScalar(-(s.sdF + s.W) / V)
      surface.current.scale.setScalar(s.W / V)
    }
    if (lattice.current) res.surface.uniforms.uGridOrigin.value.copy(lattice.current.position)
    res.surface.uniforms.uGridScale.value = latticeScale
    res.surface.uniforms.uOpacity.value = latticeOpacity

    // The Sun, once we have zoomed in on it.
    const sunScale = solarRadius / V
    if (sun.current) {
      sun.current.visible = p > 0.75 && p < P.earth + 0.01 && sunScale > 1e-5
      sun.current.position.set((model.S[0] - F[0]) / V, (model.S[1] - F[1]) / V, (model.S[2] - F[2]) / V)
      sun.current.scale.setScalar(sunScale)
    }

    // Earth, a light-time of 8.3 minutes further along the edge's path.
    const earthScale = earthRadius / V
    if (earth.current) {
      earth.current.visible = p > P.earth - 0.005 && p < P.after + 0.03 && earthScale > 1e-5
      earth.current.position.set((model.E[0] - F[0]) / V, (model.E[1] - F[1]) / V, (model.E[2] - F[2]) / V)
      earth.current.scale.setScalar(earthScale)
    }
  })

  return (
    <>
      <group ref={web}>
        <mesh geometry={res.deepGeo} material={res.deep} frustumCulled={false} />
        <mesh geometry={res.deepGeo} material={res.deepMirror} frustumCulled={false} />
      </group>
      <group ref={galaxy} quaternion={orientation}>
        <points geometry={res.galaxyGeo} material={res.stars} frustumCulled={false} />
        <points geometry={res.galaxyGeo} material={res.starsMirror} frustumCulled={false} />
      </group>
      <group ref={sky} quaternion={orientation}>
        <points geometry={res.skyGeo} material={res.sky} frustumCulled={false} renderOrder={-1000} />
        <points geometry={res.skyGeo} material={res.skyMirror} frustumCulled={false} renderOrder={-1000} />
      </group>
      <group ref={far}>
        <points geometry={res.farGeo} material={res.far} frustumCulled={false} renderOrder={-1000} />
        <points geometry={res.farGeo} material={res.farMirror} frustumCulled={false} renderOrder={-1000} />
      </group>
      <group ref={lattice}>
        <mesh geometry={res.ringGeo} material={res.rings} frustumCulled={false} />
        <mesh geometry={res.gridGeo} material={res.grid} rotation={[-Math.PI / 2, 0, 0]} frustumCulled={false} />
      </group>
      <group ref={earth}>
        <mesh geometry={res.sunGeo} material={res.earth} frustumCulled={false} />
        <mesh geometry={res.sunGeo} material={res.earthMirror} frustumCulled={false} />
      </group>
      <mesh ref={surface} geometry={res.surfaceGeo} material={res.surface} frustumCulled={false} />
      <group ref={sun}>
        <mesh geometry={res.sunGeo} material={res.sun} frustumCulled={false} />
        <mesh geometry={res.sunGeo} material={res.sunMirror} frustumCulled={false} />
      </group>
      <CinematicEffects bloom={1.0} />
    </>
  )
}
