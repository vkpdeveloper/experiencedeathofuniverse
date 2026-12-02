import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  TextureLoader,
  TorusGeometry,
  Uniform,
  Vector3,
} from 'three'
import { Effect } from 'postprocessing'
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
// Earth by day: NASA Blue Marble, "Land_ocean_ice_2048.jpg" (Reto Stockli,
// NASA Earth Observatory), public domain. Earth's city lights: NASA "Earth's
// City Lights" (Craig Mayhew and Robert Simmon, NASA GSFC, from DMSP data),
// public domain, reduced to grey. Both fetched from Wikimedia Commons.
import dayUrl from './earth-day.jpg'
import nightUrl from './earth-night.jpg'
import { createEdgeUniforms } from './edgeGlsl'
import {
  createAirMaterial,
  createDeepFieldMaterial,
  createEarthMaterial,
  createEdgeSurfaceMaterial,
  createGalaxyStarMaterial,
  createGridMaterial,
  createRingMaterial,
  createSkyMaterial,
  createSunMaterial,
} from './materials'
import { AFTER_CAMERA, DISK_SCALE_KPC, DURATION_SECONDS, kpc, P, R_KK, WEB_RADIUS_MPC, type Model, type Vec3 } from './model'

// Layers are placed around the view focus at the origin, at a scale of
// state.V metres per unit. Layers far beyond the view are pulled in toward
// the camera (keeping their directions) so their coordinates fit in floats.
const MAX_LAYER_EXTENT = 1e7
const LATTICE_EXTENT = 9 // in hidden-circle radii
const LATTICE_SPACING = 0.8
// Earth's air drawn as a shell this much larger than the ground. The real
// blue layer is about half as deep; this is the least that shows on screen.
const AIR_SCALE = 1.02
// Longitude under the camera while Earth is on screen: Europe and Africa at night.
const EARTH_FACING_LONGITUDE = (25 * Math.PI) / 180
const EARTH_TILT = (23.4 * Math.PI) / 180

/** Multiplies the finished picture by uFade, for holds on true black. */
const fadeShader = /* glsl */ `
  uniform float uFade;
  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    outputColor = vec4(inputColor.rgb * uFade, inputColor.a);
  }
`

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
function makeSkyGeometry(count = 30000) {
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
    const flux = (0.1 + 2.2 * rng.next() ** 9) * (inBand ? 0.7 : 1)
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
function makeFarGeometry(count = 50000) {
  const rng = createRng(deriveSeed(sessionSeed, 'bon-far'))
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const sizes = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    positions.set(rng.direction(), i * 3)
    // Integrated starlight of whole galaxies: warm white, from old red to young blue.
    const rgb = blackbodyRgb(rng.range(3800, 8000))
    const flux = 0.1 + 0.8 * rng.next() ** 8
    colors.set([rgb[0] * flux, rgb[1] * flux, rgb[2] * flux], i * 3)
    sizes[i] = 1.4 + flux * 1.6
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

// Far enough along the edge's path to stay outside it until Earth is gone,
// and on Earth's night side, so the edge takes the day first and the lit
// cities last.
const EARTH_CAMERA = ({ side, n, gPerp }: Model) => v3([side, 3.0], [n, 1.0], [gPerp, 0.9])

const v3 = (...terms: [Vec3, number][]): [number, number, number] => {
  const out: [number, number, number] = [0, 0, 0]
  for (const [v, k] of terms) for (let i = 0; i < 3; i++) out[i] += v[i] * k
  return out
}
const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit3 = (v: Vec3) => withLength(v, 1)
const withLength = (v: [number, number, number], l: number): [number, number, number] => {
  const k = l / Math.hypot(...v)
  return [v[0] * k, v[1] * k, v[2] * k]
}

export function BubbleScene({ model }: { model: Model }) {
  const edge = useMemo(() => createEdgeUniforms(), [])
  const res = useMemo(() => {
    const atlas = createGalaxyAtlas(sessionSeed)
    const toSun = new Vector3(...model.nSun).negate()
    const loader = new TextureLoader()
    const day = loader.load(dayUrl)
    day.colorSpace = SRGBColorSpace
    const night = loader.load(nightUrl)
    for (const map of [day, night]) map.anisotropy = 8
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
    for (const m of [deep, deepMirror]) {
      m.uniforms.uSizeScale.value = 2.6
      m.uniforms.uWebRadius.value = WEB_RADIUS_MPC
      // The Milky Way itself is drawn from stars; keep web galaxies off it.
      m.uniforms.uHideNear.value = 0.15
    }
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
      day,
      night,
      earth: createEarthMaterial(edge, false, toSun, day, night),
      earthMirror: createEarthMaterial(edge, true, toSun, day, night),
      air: createAirMaterial(edge, false, toSun),
      airMirror: createAirMaterial(edge, true, toSun),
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

  const fade = useMemo(() => {
    const amount = new Uniform(1)
    return { amount, effect: new Effect('Fade', fadeShader, { uniforms: new Map([['uFade', amount]]) }) }
  }, [])
  useEffect(() => () => fade.effect.dispose(), [fade])

  // Narrow (portrait) screens step back so the subject still fits across.
  const controls = useThree((t) => t.controls) as { autoRotateSpeed: number } | null
  const aspect = useThree((t) => t.size.width / t.size.height)
  const fit = Math.max(1, 1.25 / aspect)
  const shots = useMemo<Shot[]>(() => {
    const { n, g, side, up, gPerp } = model
    const toNode = unit3([model.node[0] - model.Nc[0], model.node[1] - model.Nc[1], model.node[2] - model.Nc[2]])
    const acrossNode = unit3(v3([up, 1], [toNode, -dot3(up, toNode)]))
    const O: [number, number, number] = [0, 0, 0]
    // `crop` < 1 steps back less, for round subjects that may fill a phone's height.
    const shot = (at: number, position: [number, number, number], minDistance: number, maxDistance: number, crop = 1): Shot => {
      const k = fit ** crop
      return {
        at,
        target: O,
        position: [position[0] * k, position[1] * k, position[2] * k],
        minDistance: minDistance * k,
        maxDistance: maxDistance * k,
      }
    }
    return [
      shot(0, withLength(v3([n, 0.75], [g, 0.55], [side, 0.35]), 30), 4, 600, 0.5),
      shot(P.dive + 0.008, [2.6, 4.4, 3.6], 1.6, 60),
      shot(P.edge, [5.4, 3.0, 6.8], 3.5, 80),
      // Once the grid is gone, look past the hole at the nearby cluster so it
      // is seen being swallowed.
      shot(0.3, withLength(v3([toNode, -0.3], [acrossNode, 0.95]), 9.5), 3.5, 80),
      shot(P.pullBack, v3([n, 38], [side, 58], [up, 19]), 5, 400),
      // Glides in while the view zooms from the whole hole to our galaxy.
      shot(P.homeZoom, v3([gPerp, 16], [n, 5], [side, 3]), 2, 600, 0.75),
      // Far enough along the edge's path to stay outside it, even after a
      // few seconds of auto-rotation, until the Sun is gone.
      shot(P.sun, v3([side, 3.7], [n, 2.6], [gPerp, 1.0]), 1.4, 60),
      shot(P.earth, EARTH_CAMERA(model), 1.4, 60, 0.6),
      shot(P.dark, withLength(v3([n, 1], [side, 0.7], [up, 0.35]), AFTER_CAMERA), 40, 1500, 0.6),
    ]
  }, [model, fit])
  useShots(shots)

  // Earth's pole leans 23.4 degrees toward the Sun (northern summer), and the
  // globe is turned so the chosen longitude faces the camera.
  const earthTurn = useMemo(() => {
    const sunward = new Vector3(...model.nSun).negate()
    const upright = new Vector3(...model.gPerp).addScaledVector(sunward, -sunward.dot(new Vector3(...model.gPerp))).normalize()
    const pole = upright.multiplyScalar(Math.cos(EARTH_TILT)).addScaledVector(sunward, Math.sin(EARTH_TILT))
    const facing = new Vector3(...EARTH_CAMERA(model))
    facing.addScaledVector(pole, -facing.dot(pole)).normalize()
    const east = new Vector3().crossVectors(pole, facing)
    const cos = Math.cos(EARTH_FACING_LONGITUDE)
    const sin = Math.sin(EARTH_FACING_LONGITUDE)
    // three's sphere has longitude 0 on +x and 90 degrees east on -z.
    const x = facing.clone().multiplyScalar(cos).addScaledVector(east, -sin)
    const z = facing.clone().multiplyScalar(-sin).addScaledVector(east, -cos)
    return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, pole, z))
  }, [model])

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
  const materials = useMemo(() => Object.values(res).filter((r) => r instanceof ShaderMaterial), [res])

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
    for (const m of materials) m.uniforms.uPixelRatio.value = frame.viewport.dpr
    // No drift while the camera waits just outside the edge for the Sun and
    // Earth: turning would carry it across, into the hole, and the view black.
    if (controls) controls.autoRotateSpeed = p >= P.toSun && p < P.after ? 0 : 0.25
    // The edge reaches the viewer just after Earth: nothing to see, then the
    // view from far away fades in. It ends inside the hole again.
    fade.amount.value = p >= P.end ? 0 : p >= P.dark ? smoothstep(P.after, P.after + 0.022, p) : 1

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

    // Our galaxy (kpc), bound, so it does not expand. Once the view closes in
    // on the Sun its nearest stars would swell into blobs past the camera; the
    // sky layer stands in for them from there.
    const galV = placeLayer(galaxy.current, F, V, kpc, 20 * kpc)
    if (galaxy.current) galaxy.current.visible = p < P.sun
    for (const m of pairs.stars) {
      m.uniforms.uRatio.value = V / galV
      m.uniforms.uModelScale.value = kpc / galV
      m.uniforms.uViewportHeight.value = viewportHeight
    }

    // Sky from inside the galaxy, at infinity; only once we are near the Sun.
    // It fades in from ~300 pc out, a little early, so the last stretch to the
    // Sun flies through a starry sky instead of a black one.
    const skyOpacity = p > P.sun - 0.04 && p < P.dark ? smoothstep(20, 18.8, Math.log10(V)) : 0
    if (sky.current) sky.current.visible = skyOpacity > 0
    for (const m of pairs.sky) {
      m.uniforms.uRatio.value = 0
      m.uniforms.uOpacity.value = skyOpacity
    }

    // Unresolved far galaxies, behind everything; dimmer once the Milky Way's stars fill the sky.
    const farOpacity = 1 - 0.5 * skyOpacity
    if (far.current) far.current.visible = farOpacity > 0
    for (const m of pairs.far) {
      m.uniforms.uRatio.value = 0
      m.uniforms.uOpacity.value = farOpacity
    }

    // The hidden circles, in units of their radius, around the starting point.
    const latticeScale = R_KK / V
    const latticeOpacity = smoothstep(-2.4, -1.2, Math.log10(latticeScale)) * (1 - smoothstep(1.5, 2.5, Math.log10(latticeScale)))
    if (lattice.current) {
      lattice.current.visible = latticeOpacity > 0.001 && p < P.galaxies
      lattice.current.position.set((model.Nc[0] * a - F[0]) / V, (model.Nc[1] * a - F[1]) / V, (model.Nc[2] * a - F[2]) / V)
      lattice.current.scale.setScalar(latticeScale)
    }
    res.rings.uniforms.uWR.value = s.t >= 0 ? s.W / R_KK : 1
    res.rings.uniforms.uK.value = s.t >= 0 ? 1 : s.pinch
    res.rings.uniforms.uOpacity.value = latticeOpacity * 0.4
    res.rings.uniforms.uTime.value = p * DURATION_SECONDS
    res.grid.uniforms.uOpacity.value = latticeOpacity

    // While the whole edge fits in view: a curved mirror (of the grid while
    // that is shown). The mesh is a little larger than the hole; the shader
    // finds the exact outline.
    const surfaceOn = s.holeOn && s.W / V < 1000 && (p < P.home + 0.03 || p >= P.after)
    if (surface.current) {
      surface.current.visible = surfaceOn
      surface.current.position.set(...s.nF).multiplyScalar(-(s.sdF + s.W) / V)
      surface.current.scale.setScalar((1.004 * s.W) / V)
      const distance = frame.camera.position.distanceTo(surface.current.position)
      const tangent = Math.sqrt(Math.max(distance ** 2 - (s.W / V) ** 2, 1e-12))
      res.surface.uniforms.uRimPixels.value = (s.W / V / tangent) * frame.camera.projectionMatrix.elements[5] * 0.5 * viewportHeight
    }
    if (lattice.current) res.surface.uniforms.uGridOrigin.value.copy(lattice.current.position)
    res.surface.uniforms.uGridScale.value = latticeScale
    res.surface.uniforms.uGrid.value = lattice.current?.visible ? latticeOpacity : 0

    // The Sun, from the start of the fly-in to it. While far away it is drawn
    // at least ~1.4 degrees across, so it reads as the star we are heading for,
    // with its reflection approaching (an exaggeration).
    if (sun.current) {
      sun.current.position.set((model.S[0] - F[0]) / V, (model.S[1] - F[1]) / V, (model.S[2] - F[2]) / V)
      const sunScale = Math.max(solarRadius / V, 0.012 * frame.camera.position.distanceTo(sun.current.position))
      sun.current.visible = p > P.toSun && p < P.earth + 0.005
      sun.current.scale.setScalar(sunScale)
    }

    // Earth, a light-time of 8.3 minutes further along the edge's path.
    const earthScale = earthRadius / V
    if (earth.current) {
      earth.current.visible = p > P.earth - 0.005 && p < P.dark && earthScale > 1e-5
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
      <group ref={earth} quaternion={earthTurn}>
        <mesh geometry={res.sunGeo} material={res.earth} frustumCulled={false} />
        <mesh geometry={res.sunGeo} material={res.earthMirror} frustumCulled={false} />
        <mesh geometry={res.sunGeo} material={res.air} scale={AIR_SCALE} frustumCulled={false} />
        <mesh geometry={res.sunGeo} material={res.airMirror} scale={AIR_SCALE} frustumCulled={false} />
      </group>
      <mesh ref={surface} geometry={res.surfaceGeo} material={res.surface} frustumCulled={false} />
      <group ref={sun}>
        <mesh geometry={res.sunGeo} material={res.sun} frustumCulled={false} />
        <mesh geometry={res.sunGeo} material={res.sunMirror} frustumCulled={false} />
      </group>
      <CinematicEffects bloom={1.0}>
        <primitive object={fade.effect} />
      </CinematicEffects>
    </>
  )
}
