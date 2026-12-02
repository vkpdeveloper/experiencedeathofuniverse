import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { BufferAttribute, BufferGeometry, Euler, PlaneGeometry, SphereGeometry, Vector3, type Group, type Mesh, type Points } from 'three'
import { CinematicEffects } from '../../engine/CinematicEffects'
import { megaparsec } from '../../engine/physics/constants'
import { invLerp, smoothstep } from '../../engine/mapping'
import { deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import { DeepField } from '../../engine/universe/DeepField'
import { makeSpiralGalaxy } from '../../engine/universe/makeGalaxy'
import { SkyStars } from '../../engine/universe/SkyStars'
import { StarCloudPoints } from '../../engine/universe/StarCloudPoints'
import { useShots, type Shot } from '../../engine/useShots'
import {
  createAtmosphereMaterial,
  createEarthMaterial,
  createEarthSkyMaterial,
  createGlowMaterial,
  createSunMaterial,
} from './earthMaterials'
import {
  createBubbleUniforms,
  createOverlayMaterial,
  createVacuumFieldMaterial,
  createMarkerMaterial,
  createVacuumStarMaterial,
  createWallMaterial,
} from './materials'
import {
  HOME_SCALE,
  lastCamera,
  lastNeighbours,
  layout,
  neighbours,
  nucleation,
  outerWeb,
  P,
  SUN_RADIUS,
  vacuumState,
  VICTIM_SCALE,
  wallDirection,
  web,
} from './model'

type V3 = [number, number, number]

// Earth chapter units: Earth's radius is EARTH_R scene units, so the camera
// distances match the galaxy shots and the cut between them barely moves.
const EARTH_R = 0.02
const AU_IN_EARTH_RADII = 23_481 // 1.495978707e11 m / 6.371e6 m
const SUN_IN_EARTH_RADII = 109.2 // 6.957e8 m / 6.371e6 m

const HOME_CENTER: V3 = [-SUN_RADIUS, 0, 0]
const EARTH_CAMERA: V3 = [0.032, 0.022, 0.074]

const vec = (v: V3) => new Vector3(...v)
const toV3 = (v: Vector3): V3 => [v.x, v.y, v.z]

// While the bubble eats outward the camera keeps it the same size on screen,
// so galaxies stream into the wall and nothing ever overfills the frame.
const FOLLOW_FROM = 0.15
// Before that, a slow push in on the doomed galaxy (from 1.25 to 0.8 of the
// shot's distance), so the long calm before the bubble is never a still frame.
const PUSH_FROM = 0.05
const FOLLOW_TO = P.sweepEnd
const FOLLOW_MIN = 0.022 // Mpc
// Camera distance in bubble radii: from 4.5 down to 2.6, so the bubble slowly
// swells on screen as it eats outward.
const followRadii = (p: number) => 4.5 - 1.9 * smoothstep(0.17, FOLLOW_TO, p)

/** Portrait screens are narrow, so every shot backs off a little there. */
const portraitPullBack = (aspect: number, max = 1.6) => Math.min(Math.max(0.8 / aspect, 1), max)

/**
 * A shot that begins with a cut, not a glide (in either direction when
 * scrubbing): the glide would spend seconds crossing empty space.
 */
type DirectedShot = Shot & { cut?: boolean; maxPullBack?: number }
/** Slightly longer than useShots' glide, so the cut holds until it ends. */
const CUT_HOLD_SECONDS = 2.4

const VICTIM_CENTER = vec(layout.victimCenter)
// The last camera looks at a point a little way toward the bubble (comoving).
const LAST_TARGET = vec(lastCamera).add(vec(nucleation).sub(vec(lastCamera)).setLength(6))
const NUCLEATION_OFFSET = vec(nucleation).sub(VICTIM_CENTER)

function makeShots(aspect: number): DirectedShot[] {
  const n = vec(wallDirection)
  const up = new Vector3(0, 1, 0)
  const side = new Vector3().crossVectors(up, n)
  if (side.lengthSq() < 1e-6) side.set(1, 0, 0)
  side.normalize()
  const lift = new Vector3().crossVectors(n, side).normalize()

  const home = vec(HOME_CENTER)
  const victim = vec(layout.victimCenter)
  const victimNormal = new Vector3(0, 1, 0).applyEuler(new Euler(...layout.victimTilt))
  const nucl = vec(nucleation)

  // Home seen from the far side, looking 78 degrees off the wall's direction:
  // the edge of the true-vacuum region (72 to 87 degrees off it while the wall
  // closes from 30 to 1 million light-years) sweeps across the frame.
  const look = n.clone().multiplyScalar(Math.cos(1.36)).addScaledVector(side, Math.sin(1.36))
  const homeGod = home.clone().addScaledVector(look, -0.032).addScaledVector(lift, 0.01)

  const victimCam = victim
    .clone()
    .addScaledVector(victimNormal, 0.042)
    .addScaledVector(n, 0.018)
    .addScaledVector(side, 0.014)
  // Centred on the bubble, looking from the same side; from here on the
  // camera backs away as it grows (see FOLLOW in the frame loop).
  const follow = nucl.clone().add(victimCam.clone().sub(victim).normalize().multiplyScalar(FOLLOW_MIN))
  const earthCam = vec(EARTH_CAMERA)
  // The last second: closer, then closer still, sliding toward the dawn line.
  const lastSecond = earthCam.clone().multiplyScalar(0.74).add(new Vector3(0.012, -0.004, 0))
  const lastBreath = earthCam.clone().multiplyScalar(0.56).add(new Vector3(0.02, -0.008, 0))

  const shots: DirectedShot[] = [
    // Open close on our galaxy, filling the frame.
    { at: 0, target: HOME_CENTER, position: [HOME_CENTER[0] + 0.012, 0.014, 0.017], minDistance: 0.004, maxDistance: 80 },
    // A cut: a glide across 180 Mpc would show only empty space.
    { at: 0.05, target: toV3(victim), position: toV3(victimCam), minDistance: 0.003, maxDistance: 80, cut: true },
    { at: FOLLOW_FROM, target: toV3(nucl), position: toV3(follow), minDistance: 0.003, maxDistance: 4000 },
    { at: P.sweepEnd, target: HOME_CENTER, position: toV3(homeGod), minDistance: 0.004, maxDistance: 0.4, cut: true },
    // Back in close on our galaxy, which looks as it always has.
    { at: P.seenStart, target: HOME_CENTER, position: [HOME_CENTER[0] - 0.014, 0.01, 0.016], minDistance: 0.004, maxDistance: 0.4 },
    // Earth is round, so on a phone it can fill the width with less pull-back.
    { at: P.earth, target: [0, 0, 0], position: EARTH_CAMERA, minDistance: EARTH_R * 1.3, maxDistance: 0.4, cut: true, maxPullBack: 1.3 },
    { at: P.lastSecond, target: [0, 0, 0], position: toV3(lastSecond), minDistance: EARTH_R * 1.3, maxDistance: 0.4 },
    { at: 0.81, target: [0, 0, 0], position: toV3(lastBreath), minDistance: EARTH_R * 1.3, maxDistance: 0.4 },
    // The last view: from a galaxy far beyond us, looking back at what is coming.
    { at: P.arrive, target: toV3(LAST_TARGET), position: lastCamera, minDistance: 2, maxDistance: 14, cut: true, maxPullBack: 1 },
  ]
  return shots.map((shot) => ({
    ...shot,
    position: toV3(vec(shot.target).lerp(vec(shot.position), portraitPullBack(aspect, shot.maxPullBack))),
  }))
}

export function Scene() {
  const bubble = useMemo(() => createBubbleUniforms(), [])
  const field = useMemo(() => {
    const m = createVacuumFieldMaterial(sessionSeed, bubble)
    m.uniforms.uSizeScale.value = 1.6
    m.uniforms.uOpacity.value = 2.4
    return m
  }, [bubble])
  const homeStars = useMemo(() => {
    const m = createVacuumStarMaterial(bubble, { minPixels: 1.4 })
    m.uniforms.uSizeScale.value = 1.5
    return m
  }, [bubble])
  const victimStars = useMemo(() => {
    const m = createVacuumStarMaterial(bubble, { minPixels: 1.4 })
    m.uniforms.uSizeScale.value = 1.5
    return m
  }, [bubble])
  const wallMaterial = useMemo(() => createWallMaterial(bubble), [bubble])
  const overlay = useMemo(() => createOverlayMaterial(), [])
  const markerMat = useMemo(() => createMarkerMaterial(), [])
  const point = useMemo(() => new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(3), 3)), [])

  const home = useMemo(() => makeSpiralGalaxy({ seed: deriveSeed(sessionSeed, 'home'), stars: 110_000, scaleLength: HOME_SCALE, pitch: 12 }), [])
  const victim = useMemo(
    () => makeSpiralGalaxy({ seed: deriveSeed(sessionSeed, 'victim'), stars: 60_000, scaleLength: VICTIM_SCALE, arms: 2, pitch: 16 }),
    [],
  )

  const sunDir = useMemo(() => {
    const cam = vec(EARTH_CAMERA)
    const d = cam.clone().negate().normalize()
    const right = new Vector3().crossVectors(d, new Vector3(0, 1, 0)).normalize()
    return right.addScaledVector(d, 0.2).add(new Vector3(0, 0.14, 0)).normalize()
  }, [])
  const earthMat = useMemo(() => createEarthMaterial(sunDir), [sunDir])
  const atmosphereMat = useMemo(() => createAtmosphereMaterial(sunDir), [sunDir])
  const sunMat = useMemo(() => createSunMaterial(), [])
  const glowMat = useMemo(() => createGlowMaterial(SUN_IN_EARTH_RADII * EARTH_R * 28), [])
  const skyMat = useMemo(() => createEarthSkyMaterial(), [])

  const sphere = useMemo(() => new SphereGeometry(1, 160, 100), [])
  const wallSphere = useMemo(() => new SphereGeometry(1, 192, 96), [])
  const quad = useMemo(() => new PlaneGeometry(1, 1), [])

  useEffect(
    () => () => {
      for (const m of [field, homeStars, victimStars, wallMaterial, overlay, markerMat, earthMat, atmosphereMat, sunMat, glowMat, skyMat]) m.dispose()
      field.uniforms.uAtlas.value.dispose()
      for (const g of [sphere, wallSphere, quad, point]) g.dispose()
    },
    [field, homeStars, victimStars, wallMaterial, overlay, markerMat, point, earthMat, atmosphereMat, sunMat, glowMat, skyMat, sphere, wallSphere, quad],
  )

  const aspect = useThree((state) => state.size.width / state.size.height)
  const shots = useMemo(() => makeShots(aspect), [aspect])
  useShots(shots)
  const pushDistance = useMemo(() => vec(shots[1].position).distanceTo(vec(shots[1].target)), [shots])

  const controls = useThree((state) => state.controls) as { autoRotateSpeed: number; target: Vector3; update: () => void } | null
  const victimCenter = useMemo(() => new Vector3(), [])
  const offset = useMemo(() => new Vector3(), [])
  const toCentre = useMemo(() => new Vector3(), [])
  const cutState = useRef({ index: -1, hold: 0 })
  const homeSpin = useRef<Group>(null)
  const cosmos = useRef<Group>(null)
  const victimGroup = useRef<Group>(null)
  const wall = useRef<Mesh>(null)
  const marker = useRef<Points>(null)
  const earthScene = useRef<Group>(null)
  const earth = useRef<Mesh>(null)

  useFrame((state, dt) => {
    const p = getProgress()
    const s = vacuumState(p)

    // Runs after useShots in the same frame, so it overrides long glides.
    let index = 0
    for (let i = 0; i < shots.length; i++) if (shots[i].at <= p) index = i
    const shot = shots[index]
    const last = cutState.current.index
    if (index !== last) {
      cutState.current.index = index
      cutState.current.hold = last !== -1 && shots[Math.max(index, last)].cut ? CUT_HOLD_SECONDS : 0
    }
    if (controls && cutState.current.hold > 0) {
      cutState.current.hold -= dt
      state.camera.position.set(...shot.position)
      controls.target.set(...shot.target)
      controls.update() // re-aims the camera, which useShots pointed mid-glide
    }

    // The host galaxy rides the Hubble flow; the bubble starts inside it.
    const victimPos = victimCenter.copy(VICTIM_CENTER).multiplyScalar(s.a)
    bubble.uBubbleCenter.value.copy(victimPos).add(NUCLEATION_OFFSET)
    bubble.uBubbleRadius.value = s.radius * s.a
    bubble.uSeen.value = s.seen
    field.uniforms.uExpansion.value = s.a
    const aspect = state.size.width / state.size.height
    const target = controls?.target
    if (target && p >= PUSH_FROM && p < FOLLOW_FROM) {
      const dist = pushDistance * (1.25 - 0.45 * invLerp(PUSH_FROM, FOLLOW_FROM, p))
      offset.subVectors(state.camera.position, target).setLength(dist)
      state.camera.position.copy(target).add(offset)
    }
    if (target && p >= FOLLOW_FROM && p < FOLLOW_TO) {
      const dist = Math.max(FOLLOW_MIN, followRadii(p) * bubble.uBubbleRadius.value) * portraitPullBack(aspect)
      offset.subVectors(state.camera.position, target).setLength(dist)
      state.camera.position.copy(target).add(offset)
    }
    const lastView = p >= P.arrive
    if (target && lastView) {
      // The last camera rides the Hubble flow like everything else.
      offset.copy(LAST_TARGET).multiplyScalar(s.a).sub(target)
      target.add(offset)
      state.camera.position.add(offset)
    }
    // Galaxy sprites grow with camera distance (an exaggeration: real ones would
    // be far below a pixel in the wide views), so the web reads as structure.
    const camDist = target ? state.camera.position.distanceTo(target) : 1
    field.uniforms.uSizeScale.value = lastView ? 3 : Math.min(1.6 + camDist / 5, 30)
    field.uniforms.uFarBoost.value = lastView ? 9 : 0
    field.uniforms.uOpacity.value = lastView ? 5.2 : 2.4 + 1.6 * smoothstep(15, 200, camDist)
    field.uniforms.uFadeDistance.value = lastView ? 6000 : 1600

    // Our galaxy turns (hugely sped up: one real turn takes about 230 million years).
    if (homeSpin.current) homeSpin.current.rotation.y = -p * 1.6

    victimGroup.current?.position.copy(victimPos)
    const radius = Math.max(bubble.uBubbleRadius.value, 1e-12)
    const centreDistance = toCentre.subVectors(state.camera.position, bubble.uBubbleCenter.value).length()
    // The wall has reached the camera: there is nothing left to draw.
    const engulfed = s.phase !== 'before' && centreDistance <= radius
    if (wall.current) {
      wall.current.position.copy(bubble.uBubbleCenter.value)
      // Slightly oversized, so the rim's soft outer edge has pixels to land on,
      // but never so much that the camera ends up inside the mesh.
      wall.current.scale.setScalar(radius + Math.min(0.02 * radius, 0.5 * Math.max(centreDistance - radius, 0)))
      wall.current.visible = s.phase !== 'before' && s.seen < 1 && !engulfed
      wallMaterial.uniforms.uPhase.value = p * 260
      wallMaterial.uniforms.uRadius.value = radius
      // The rim and veil are a fixed fraction of the bubble's apparent radius
      // while it is a disc, and stop growing once it is a wall across half
      // the sky. The shader wants them in radii, hence d(radii)/d(angle).
      const sin0 = Math.min(radius / Math.max(centreDistance, radius), 1)
      const apparent = Math.asin(sin0)
      const radiiPerAngle = sin0 > 1e-3 ? Math.sqrt(1 - sin0 * sin0) / sin0 : 1 / Math.max(apparent, 1e-9)
      wallMaterial.uniforms.uRim.value = Math.min(0.0035 * apparent, 0.0012) * radiiPerAngle
      wallMaterial.uniforms.uVeil.value = Math.min(0.075 * apparent, 0.055) * radiiPerAngle
    }

    // A guide for the eye while the bubble is still smaller than a pixel: it
    // swells with log(radius), from 10^-34 m to about 1000 light-years.
    marker.current?.position.copy(bubble.uBubbleCenter.value)
    const logR = Math.log10(Math.max(s.radius, 1e-60) * megaparsec)
    markerMat.uniforms.uSize.value = 5 + 13 * invLerp(-34, 19, logR)
    markerMat.uniforms.uAlpha.value = smoothstep(P.nucleate, P.nucleate + 0.003, p) * (1 - smoothstep(0.15, 0.165, p))
    markerMat.uniforms.uPixelRatio.value = state.viewport.dpr

    const inEarth = p >= P.earth && p < P.arrive
    const black = (p >= P.arrive && p < P.far) || p >= P.engulf || (lastView && engulfed)
    if (cosmos.current) cosmos.current.visible = !inEarth && !black
    if (earthScene.current) earthScene.current.visible = inEarth
    if (earth.current) {
      // A time-lapse spin that slows as the countdown's log clock slows, and
      // stops for the last second (when the real Earth turns 0.004 degrees).
      const u = invLerp(P.earth, P.lastSecond, p)
      earth.current.rotation.y = -2.2 + 3.4 * (1 - (1 - u) ** 2)
    }

    // A short black blink for the cut to Earth; the hard cut at the wall, held
    // black, then a slow fade up on the last view; and the wall's second cut.
    const dip = 1 - Math.abs(p - P.earth) / 0.004
    const cut = black ? 1 : lastView ? 1 - smoothstep(P.far, P.far + 0.02, p) : 0
    overlay.uniforms.uAlpha.value = Math.max(0, Math.min(1, Math.max(dip, cut)))

    if (controls) {
      // Faster drift in the last second, so it is never still.
      controls.autoRotateSpeed = p >= P.lastSecond && p < P.arrive ? 0.7 : 0.3
    }
  })

  const sunPos: V3 = toV3(sunDir.clone().multiplyScalar(AU_IN_EARTH_RADII * EARTH_R))
  const victimEuler = layout.victimTilt

  return (
    <>
      <group ref={cosmos}>
        <DeepField galaxies={web} material={field} />
        <DeepField galaxies={outerWeb} material={field} />
        <DeepField galaxies={neighbours} material={field} />
        <DeepField galaxies={lastNeighbours} material={field} />
        <group position={HOME_CENTER}>
          <group ref={homeSpin}>
            <StarCloudPoints cloud={home} material={homeStars} />
          </group>
        </group>
        <group ref={victimGroup} rotation={victimEuler}>
          <StarCloudPoints cloud={victim} material={victimStars} />
        </group>
        <mesh ref={wall} geometry={wallSphere} material={wallMaterial} frustumCulled={false} />
        <points ref={marker} geometry={point} material={markerMat} frustumCulled={false} />
      </group>

      <group ref={earthScene} visible={false}>
        <SkyStars seed={sessionSeed} material={skyMat} count={14000} />
        <mesh ref={earth} geometry={sphere} material={earthMat} scale={EARTH_R} />
        <mesh geometry={sphere} material={atmosphereMat} scale={EARTH_R * 1.025} />
        <mesh geometry={sphere} material={sunMat} position={sunPos} scale={SUN_IN_EARTH_RADII * EARTH_R} />
        <mesh geometry={quad} material={glowMat} position={sunPos} frustumCulled={false} />
      </group>

      <mesh geometry={quad} material={overlay} frustumCulled={false} renderOrder={10_000} />
      <CinematicEffects bloom={1.0} bloomThreshold={0.15} vignette={0.5} />
    </>
  )
}
