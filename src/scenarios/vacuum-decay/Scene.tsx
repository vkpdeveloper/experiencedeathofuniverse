import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { BufferAttribute, BufferGeometry, Euler, PlaneGeometry, SphereGeometry, Vector3, type Group, type Mesh, type Points } from 'three'
import { CinematicEffects } from '../../engine/CinematicEffects'
import { smoothstep } from '../../engine/mapping'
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
  layout,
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

const VICTIM_CENTER = vec(layout.victimCenter)
const NUCLEATION_OFFSET = vec(nucleation).sub(VICTIM_CENTER)

function makeShots(aspect: number): Shot[] {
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
  const homeGod = home.clone().addScaledVector(look, -0.058).addScaledVector(lift, 0.016)

  const victimCam = victim
    .clone()
    .addScaledVector(victimNormal, 0.042)
    .addScaledVector(n, 0.018)
    .addScaledVector(side, 0.014)
  // The bubble outgrows each framing, so the camera backs away in three steps.
  const birth = nucl.clone().addScaledVector(side, 8).addScaledVector(lift, 3.5).addScaledVector(n, -4)
  const growing = nucl.clone().addScaledVector(side, 80).addScaledVector(lift, 30).addScaledVector(n, -45)
  const wideTarget = nucl.clone().multiplyScalar(0.45)
  const wide = wideTarget.clone().addScaledVector(side, 330).addScaledVector(lift, 110)
  const farTarget = nucl.clone().multiplyScalar(0.5)
  const far = farTarget.clone().addScaledVector(side, 600).addScaledVector(lift, 220).addScaledVector(n, -200)

  const shots: Shot[] = [
    { at: 0, target: HOME_CENTER, position: [HOME_CENTER[0] + 0.03, 0.02, 0.037], minDistance: 0.004, maxDistance: 80 },
    { at: 0.07, target: toV3(victim), position: toV3(victimCam), minDistance: 0.003, maxDistance: 80 },
    { at: 0.235, target: toV3(nucl), position: toV3(birth), minDistance: 0.5, maxDistance: 2500 },
    { at: 0.262, target: toV3(nucl), position: toV3(growing), minDistance: 1, maxDistance: 2500 },
    { at: 0.33, target: toV3(wideTarget), position: toV3(wide), minDistance: 1, maxDistance: 2500 },
    { at: P.sweepEnd, target: HOME_CENTER, position: toV3(homeGod), minDistance: 0.004, maxDistance: 0.4 },
    { at: P.earth, target: [0, 0, 0], position: EARTH_CAMERA, minDistance: EARTH_R * 1.3, maxDistance: 0.4 },
    { at: 0.92, target: toV3(farTarget), position: toV3(far), minDistance: 5, maxDistance: 3000 },
  ]
  // Portrait screens are narrow, so pull every shot back to keep the subject in frame.
  const k = Math.min(Math.max(1.15 / aspect, 1), 1.9)
  return shots.map((shot) => ({
    ...shot,
    position: toV3(vec(shot.target).lerp(vec(shot.position), k)),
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

  const home = useMemo(() => makeSpiralGalaxy({ seed: deriveSeed(sessionSeed, 'home'), stars: 70_000, scaleLength: HOME_SCALE, pitch: 12 }), [])
  const victim = useMemo(
    () => makeSpiralGalaxy({ seed: deriveSeed(sessionSeed, 'victim'), stars: 45_000, scaleLength: VICTIM_SCALE, arms: 2, pitch: 16 }),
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

  const victimCenter = useMemo(() => new Vector3(), [])
  const cosmos = useRef<Group>(null)
  const victimGroup = useRef<Group>(null)
  const wall = useRef<Mesh>(null)
  const marker = useRef<Points>(null)
  const earthScene = useRef<Group>(null)
  const earth = useRef<Mesh>(null)

  useFrame((state) => {
    const p = getProgress()
    const s = vacuumState(p)

    // The host galaxy rides the Hubble flow; the bubble starts inside it.
    const victimPos = victimCenter.copy(VICTIM_CENTER).multiplyScalar(s.a)
    bubble.uBubbleCenter.value.copy(victimPos).add(NUCLEATION_OFFSET)
    bubble.uBubbleRadius.value = s.radius * s.a
    bubble.uSeen.value = s.seen
    field.uniforms.uExpansion.value = s.a

    victimGroup.current?.position.copy(victimPos)
    if (wall.current) {
      wall.current.position.copy(bubble.uBubbleCenter.value)
      wall.current.scale.setScalar(Math.max(bubble.uBubbleRadius.value, 1e-12))
      wall.current.visible = s.phase !== 'before' && s.seen < 1
    }

    marker.current?.position.copy(bubble.uBubbleCenter.value)
    markerMat.uniforms.uAlpha.value = smoothstep(P.nucleate, P.nucleate + 0.004, p) * (1 - smoothstep(0.175, 0.195, p))
    markerMat.uniforms.uPixelRatio.value = state.viewport.dpr

    const inEarth = p >= P.earth && p < P.arrive
    if (cosmos.current) cosmos.current.visible = !inEarth && !(p >= P.arrive && p < 0.92)
    if (earthScene.current) earthScene.current.visible = inEarth
    if (earth.current) {
      // The last day turns the Earth once (sidereal rotation is ignored).
      const dayLeft = Math.min(s.untilArrival / 86_400, 1)
      earth.current.rotation.y = 0.6 - dayLeft * Math.PI * 2
    }

    const dip = 1 - Math.abs(p - P.earth) / 0.01
    const cut = p >= P.arrive ? 1 - smoothstep(P.far, P.far + 0.025, p) : 0
    overlay.uniforms.uAlpha.value = Math.max(0, Math.min(1, Math.max(dip, cut)))
  })

  const sunPos: V3 = toV3(sunDir.clone().multiplyScalar(AU_IN_EARTH_RADII * EARTH_R))
  const victimEuler = layout.victimTilt

  return (
    <>
      <group ref={cosmos}>
        <DeepField galaxies={web} material={field} />
        <DeepField galaxies={outerWeb} material={field} />
        <group position={HOME_CENTER}>
          <StarCloudPoints cloud={home} material={homeStars} />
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
