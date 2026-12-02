import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { BufferAttribute, BufferGeometry, Matrix3, Matrix4, Quaternion, Vector3, type Group } from 'three'
import { CinematicEffects } from '../../engine/CinematicEffects'
import { keyframes, smoothstep } from '../../engine/mapping'
import { createRng, deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import { makeCosmicWeb } from '../../engine/universe/cosmicWeb'
import { DeepField } from '../../engine/universe/DeepField'
import { useShots, type Shot } from '../../engine/useShots'
import { createBlackbodyLut } from './blackbodyLut'
import { createRedshiftedDeepFieldMaterial, withoutLocalGroup } from './deepField'
import { LastLight } from './LastLight'
import { GALAXIES, localGroupFor } from './localGroup'
import {
  at,
  DURATION,
  etaAt,
  FLASH_PROGRESS,
  gyrAt,
  log10MatterLeft,
  log10ScaleFactor,
  logClock,
  MASS_FRACTION_M31,
  relativeOrbit,
  yearsAt,
} from './model'
import { createLocalGroupMaterial } from './starMaterial'

const UP = new Vector3(0, 1, 0)

/** Seeded geometry of this visit: orbit plane, galaxy tilts, satellite orbits, camera shots. */
function makeLayout(seed: number, portrait: boolean) {
  const rng = createRng(deriveSeed(seed, 'heat-death-layout'))
  const heading = rng.range(0, Math.PI * 2)
  // Orbit plane roughly horizontal so the camera's "up" reads naturally.
  const normal = new Vector3(rng.range(-0.2, 0.2), 1, rng.range(-0.2, 0.2)).normalize()
  const e1 = new Vector3(Math.cos(heading), 0, Math.sin(heading)).projectOnPlane(normal).normalize()
  const e2 = new Vector3().crossVectors(normal, e1)
  const side = e2.clone().multiplyScalar(rng.next() < 0.5 ? -1 : 1)

  const vec = (a: number, b: number, c: number, len: number) =>
    e1.clone().multiplyScalar(a).addScaledVector(UP, b).addScaledVector(side, c).normalize().multiplyScalar(len).toArray()

  // Opening view: looking at the home spiral with Andromeda off to one side behind it.
  const open = new Vector3(...vec(-1, 0.2, 0.4, 1))
  const homeNormal = open.clone().multiplyScalar(Math.cos(0.95)).addScaledVector(
    new Vector3().crossVectors(open, side).normalize(), Math.sin(0.95)).normalize()

  const tilt = (n: Vector3) => {
    const q = new Quaternion().setFromUnitVectors(UP, n)
    return q.multiply(new Quaternion().setFromAxisAngle(UP, rng.range(0, Math.PI * 2)))
  }
  const randomNormal = () => new Vector3(...rng.direction())
  const orientations = [tilt(homeNormal), tilt(randomNormal()), tilt(randomNormal()), tilt(randomNormal())]
  const lmcOffset = new Vector3(...rng.direction()).multiplyScalar(0.05)
  const m33Offset = new Vector3(...rng.direction()).projectOnPlane(normal).normalize().multiplyScalar(0.2)

  // Same, but with a fixed side of the orbit, for shots that must face the collision.
  const orbitVec = (a: number, b: number, c: number, len: number) =>
    e1.clone().multiplyScalar(a).addScaledVector(UP, b).addScaledVector(e2, c).normalize().multiplyScalar(len).toArray()

  const shot = (seconds: number, position: [number, number, number], minDistance = 0.002): Shot => ({
    at: at(seconds),
    target: [0, 0, 0],
    position,
    minDistance,
    maxDistance: 3,
  })
  const shots = [
    shot(0, vec(-1, 0.35, 0.2, 0.017)),
    shot(3, vec(-1, 0.2, 0.4, 0.042)),
    // Behind the Milky Way, watching Andromeda grow as it falls in.
    shot(7, vec(-1, 0.3, 0.35, 0.065), 0.005),
    // On a tall screen the camera looks along the line between the two
    // galaxies, from higher up, so one sits above the other instead of both
    // falling off the sides.
    shot(10.5, portrait ? orbitVec(-0.53, 0.8, -0.85, 0.13) : orbitVec(-0.9, 0.5, -0.45, 0.1), 0.005),
    // The first pass (4.4 billion years), from above the orbit.
    shot(12.8, portrait ? orbitVec(-0.45, 1, -0.26, 0.3) : orbitVec(-0.25, 1, -0.5, 0.16), 0.005),
    // Flung apart, trailing tails of stars, before they fall back.
    shot(16, orbitVec(0.3, 0.9, -0.6, portrait ? 0.32 : 0.25), 0.005),
    shot(19, orbitVec(0.5, 0.6, -0.8, 0.12), 0.003),
    shot(22, vec(0.6, 0.3, 1, 0.045), 0.003),
    shot(29, vec(0.8, 0.1, 0.8, 0.032)),
    shot(36, vec(0.9, 0.35, 0.5, 0.026)),
    shot(45, vec(1, 0.5, 0.1, 0.022)),
    // The dead galaxy: inside it while the dead stars stream out past the view.
    shot(57, vec(0.85, 0.55, -0.3, 0.015)),
    shot(62.5, vec(0.8, 0.6, -0.5, 0.012)),
    // In close as what is left spirals into the middle.
    shot(67.5, vec(0.4, 0.4, -1, 0.0085)),
    // The flung-out stars are now a sky all around; then matter itself decays.
    shot(74.5, vec(0.15, 0.45, -1, 0.0065), 0.0005),
    shot(83, vec(0, 0.5, -1, 0.005), 0.0005),
    { ...shot(0, vec(-0.5, 0.3, -1, 0.007), 0.0005), at: FLASH_PROGRESS },
  ]
  return { normal, e1, e2, orientations, lmcOffset, m33Offset, shots }
}

/** Brightness boost as the galaxy dims, like a camera opening up (but never fully). */
const exposureAt = keyframes([
  [9.6, 1], [9.85, 0.6], [10.1, 0.7], [11, 0.9], [12, 1.8], [12.8, 3.4], [13.3, 4.5], [13.7, 8], [13.9, 14],
])

/** False-colour level of the dead stars, rising as they spread thin. */
const ghostLevel = keyframes([[14, 0.6], [18, 0.6], [21, 1.0], [24, 1.6], [30, 2.4], [34, 6]])

// Their false colour cools with them: ember orange, deep red, then a cold violet
// as only the heat of decaying protons is left (~0.06 K).
const ASH: [number, [number, number, number]][] = [
  [14.4, [0.95, 0.4, 0.14]],
  [18, [0.8, 0.2, 0.07]],
  [25, [0.5, 0.09, 0.1]],
  [32, [0.28, 0.13, 0.4]],
  [37, [0.3, 0.3, 0.62]],
]
const ashChannels = [0, 1, 2].map((c) => keyframes(ASH.map(([eta, rgb]): [number, number] => [eta, rgb[c]])))

const tmpVec = new Vector3()
const tmpRel = new Vector3()
const tmpMat4 = new Matrix4()
const tmpQuat = new Quaternion()
const spinQuat = new Quaternion()
const frameQuats = GALAXIES.map(() => new Quaternion())

export function Scene() {
  const portrait = useThree((s) => s.size.width < s.size.height)
  const layout = useMemo(() => makeLayout(sessionSeed, portrait), [portrait])
  const lut = useMemo(() => createBlackbodyLut(), [])
  const cloud = useMemo(() => localGroupFor(sessionSeed), [])
  const stars = useMemo(() => createLocalGroupMaterial(lut), [lut])
  const galaxies = useMemo(() => withoutLocalGroup(makeCosmicWeb(sessionSeed)), [])
  const deepField = useMemo(() => createRedshiftedDeepFieldMaterial(sessionSeed, lut), [lut])
  const space = useRef<Group>(null)

  const geometry = useMemo(() => {
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(cloud.local, 3))
    g.setAttribute('hostLocal', new BufferAttribute(cloud.hostLocal, 3))
    g.setAttribute('remnant', new BufferAttribute(cloud.remnant, 3))
    g.setAttribute('outward', new BufferAttribute(cloud.outward, 3))
    g.setAttribute('frame', new BufferAttribute(cloud.frame, 2))
    g.setAttribute('merge', new BufferAttribute(cloud.merge, 2))
    g.setAttribute('life', new BufferAttribute(cloud.life, 4))
    g.setAttribute('fate', new BufferAttribute(cloud.fate, 4))
    g.setAttribute('late', new BufferAttribute(cloud.late, 4))
    return g
  }, [cloud])

  useEffect(
    () => () => {
      geometry.dispose()
      stars.dispose()
      deepField.uniforms.uAtlas.value.dispose()
      deepField.dispose()
      lut.dispose()
    },
    [geometry, stars, deepField, lut],
  )

  useShots(layout.shots)

  useFrame((state) => {
    const p = getProgress()
    const eta = etaAt(p)
    const gyr = gyrAt(p)
    const u = stars.uniforms
    const centers = u.uCenters.value as Vector3[]
    const mats = u.uMats.value as Matrix3[]
    const tides = u.uTide.value as number[]
    const phases = u.uTidePhase.value as number[]

    // Milky Way and Andromeda about their centre of mass (the origin).
    const [rx, ry] = relativeOrbit(gyr)
    tmpRel.copy(layout.e1).multiplyScalar(rx).addScaledVector(layout.e2, ry)
    centers[0].copy(tmpRel).multiplyScalar(-MASS_FRACTION_M31)
    centers[1].copy(tmpRel).multiplyScalar(1 - MASS_FRACTION_M31)
    // M33 orbits Andromeda, then sinks into the merged galaxy.
    const m33Anchor = tmpVec.copy(centers[1]).multiplyScalar(1 - smoothstep(4, 9.6, gyr))
    centers[2]
      .copy(layout.m33Offset)
      .applyAxisAngle(layout.normal, (gyr / 6) * Math.PI * 2)
      .multiplyScalar((1 - smoothstep(9, 30, gyr)) ** 0.7)
      .add(m33Anchor)
    // The Large Magellanic Cloud spirals into the Milky Way within ~2 Gyr (Sawala et al. 2025).
    centers[3]
      .copy(layout.lmcOffset)
      .applyAxisAngle(layout.normal, gyr * 2.5)
      .multiplyScalar(1 - smoothstep(0.2, 2.2, gyr))
      .add(centers[0])
    u.uLmcMix.value = smoothstep(1.2, 2.3, gyr)

    // Disks turn slowly. Their real rotation (~250 Myr) would blur into a
    // spinning smear on this clock, so the pattern turns gently instead.
    const spin = -0.35 * (logClock(p) - 7)
    for (let f = 0; f < GALAXIES.length; f++) {
      spinQuat.setFromAxisAngle(UP, spin * (f === 1 ? 0.7 : 1))
      frameQuats[f].copy(layout.orientations[f]).multiply(spinQuat)
      mats[f].setFromMatrix4(tmpMat4.makeRotationFromQuaternion(frameQuats[f]))
    }

    // Tides during the first pass and the final plunge.
    const tide = smoothstep(4.0, 4.7, gyr) * (1 - smoothstep(6.5, 9.2, gyr))
    for (let f = 0; f < 2; f++) {
      tides[f] = tide
      const other = centers[1 - f]
      tmpVec.copy(other).sub(centers[f]).applyQuaternion(tmpQuat.copy(frameQuats[f]).invert())
      phases[f] = Math.atan2(tmpVec.z, tmpVec.x)
    }
    u.uOrbitNormal.value.copy(layout.normal)
    // The merged galaxy turns slowly, at a pace set by the film, not the clock.
    tmpMat4.makeRotationAxis(layout.normal, 0.08 * Math.min(Math.max(logClock(p) - 9.6, 0), 3) + 6 * Math.max(p - at(24), 0))
    u.uRemMat.value.setFromMatrix4(tmpMat4)

    u.uEta.value = eta
    u.uGyr.value = gyr
    u.uBurst.value = smoothstep(4.3, 5.6, gyr) * (1 - smoothstep(7, 10.5, gyr))
    u.uExposure.value = exposureAt(eta)
    // After the last star the screen is truly black for a couple of seconds.
    // Then the false-colour view of the dead stars comes up slowly.
    u.uGhost.value = smoothstep(14.5, 15.8, eta) * ghostLevel(eta)
    u.uAsh.value.setRGB(ashChannels[0](eta), ashChannels[1](eta), ashChannels[2](eta))
    u.uSeconds.value = p * DURATION
    u.uBhView.value = smoothstep(21, 26, eta)
    u.uMatter.value = 10 ** log10MatterLeft(eta)
    u.uViewportHeight.value = state.size.height * state.viewport.dpr
    u.uPixelRatio.value = state.viewport.dpr
    u.uSwirl.value = 25 * p

    // Keep the story centred: on the Milky Way at first, then on the merged galaxy.
    const follow = 1 - smoothstep(3.5, 4.6, gyr)
    space.current?.position.copy(centers[0]).multiplyScalar(-follow)

    deepField.uniforms.uScale.value = 10 ** Math.min(log10ScaleFactor(Math.min(yearsAt(p), 1e13)), 12)
  })

  return (
    <>
      <group ref={space}>
        <points geometry={geometry} material={stars} frustumCulled={false} />
        <LastLight />
      </group>
      <DeepField galaxies={galaxies} material={deepField} />
      <CinematicEffects bloom={1.0} bloomThreshold={0.14} />
    </>
  )
}
