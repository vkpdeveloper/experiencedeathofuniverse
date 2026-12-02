import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { Vector3 } from 'three'
import { CinematicEffects } from '../../engine/CinematicEffects'
import { keyframes, smoothstep } from '../../engine/mapping'
import { formatYears, powerOfTen } from '../../engine/physics/format'
import { makeCosmicWeb } from '../../engine/universe/cosmicWeb'
import { DeepField } from '../../engine/universe/DeepField'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import type { Chapter, Scenario } from '../../engine/types'
import { useShots, type Shot } from '../../engine/useShots'
import { cutUniforms } from './cut'
import { createDeepSpaceMaterial } from './deepSpace'
import { Edge } from './Edge'
import { Galaxy } from './Galaxy'
import {
  chanceEnded,
  DURATION_SECONDS,
  END_YEARS,
  FREEZE,
  galaxyLaps,
  scaleFactor,
  starLuminosity,
  systemPosition,
  yearsAt,
  yearsPerSecond,
} from './model'
import { FOAM_CAMERA, FOAM_TARGET, Multiverse } from './Multiverse'
import { createSkyMaterial, Sky } from './Sky'
import { PLANET_RADIUS_KPC, planetShot, StarSystem } from './StarSystem'

const chapters: Chapter[] = [
  {
    at: 0,
    title: 'Today',
    caption: 'A giant planet and its moons, circling a star like the Sun in a spiral galaxy. One day passes every second.',
  },
  {
    at: 0.095,
    title: 'The next billion years',
    caption: 'The ordinary future: the galaxy turns about once every quarter of a billion years, and the star slowly brightens as it ages.',
  },
  {
    at: 0.27,
    title: 'Eternal inflation',
    caption: 'If dark energy never fades, space far beyond our view inflates forever and keeps forming new bubble universes. Then everything that can happen, happens infinitely often.',
  },
  {
    at: 0.36,
    title: 'A cutoff',
    caption: 'Infinities cannot be compared, so physicists count only inside a finite region, bounded by a cutoff. In 2010, Bousso, Freivogel, Leichenauer and Rosenhaus showed that the cutoff slices through some lives.',
  },
  {
    at: 0.48,
    title: 'The odds',
    caption: 'If the cutoff decides what exists, time ends for whoever it slices through. Their odds for us: a 50% chance within about 3.7 billion years.',
  },
  {
    at: 0.585,
    title: 'No warning',
    caption: 'Nothing changes on the way. In this film time runs out at the halfway odds, so we slow back down to one day per second.',
  },
  {
    at: FREEZE,
    title: 'Time stops',
    caption: 'There is no next moment. Nothing breaks and nothing is felt: the moons stop mid-orbit, the starlight stops mid-flight.',
  },
  {
    at: 0.8,
    title: 'The edge',
    caption: 'Spacetime simply has an edge here. No one could ever watch this: you would always reach the edge before seeing anything else reach it.',
  },
  {
    at: 0.9,
    title: 'What it means',
    caption: 'This is what those rules for counting predict if taken literally. Most physicists read it as a sign that the rules are wrong, not as a forecast.',
  },
]

function formatTimeFromNow(years: number) {
  // In the last ten thousand years, show the clock to the day so it visibly runs, and stops.
  if (END_YEARS - years < 1e4) {
    const whole = Math.floor(years)
    const days = Math.floor((years - whole) * 365.25)
    return `${whole.toLocaleString('en-US')} years ${days} days`
  }
  return formatYears(years)
}

function formatChance(c: number) {
  if (c <= 0) return '0%'
  if (c < 0.001) return `${powerOfTen(c * 100, 2)}%`
  // One decimal throughout, so 50% is reached exactly at the freeze, not before.
  return `${(c * 100).toFixed(1)}%`
}

// Where the edge sweeps through the frozen scene, in planet radii along its normal.
const edgeSweep = keyframes([
  [0.8, 70],
  [0.83, 16],
  [0.875, -2],
  [0.9, -45],
])
// The cutoff in the multiverse picture descends from above (kpc).
const foamCut = keyframes([
  [0.36, 1.1e7],
  [0.445, 1.5e6],
])

const tmpN = new Vector3()
const tmpP = new Vector3()

function Scene() {
  const galaxies = useMemo(() => makeCosmicWeb(sessionSeed), [])
  const deep = useMemo(() => createDeepSpaceMaterial(sessionSeed), [])
  const sky = useMemo(() => createSkyMaterial(), [])

  const { shots, edgeNormal, endCenter } = useMemo(() => {
    const start = planetShot(0, 55, 22, 12)
    const last = planetShot(END_YEARS, 115, 18, 12)
    const frozen = planetShot(END_YEARS, -140, 26, 8.5)
    const close = { minDistance: PLANET_RADIUS_KPC * 1.4, maxDistance: 2e7 }
    const list: Shot[] = [
      { at: 0, target: start.center.toArray(), position: start.position.toArray(), ...close },
      { at: 0.095, target: [0, 0, 0], position: [-13, 19, 22], minDistance: 0.5, maxDistance: 2e7 },
      { at: 0.27, target: FOAM_TARGET, position: FOAM_CAMERA, minDistance: 1e3, maxDistance: 3e7 },
      { at: 0.48, target: [0, 0, 0], position: [20, 8, -23], minDistance: 0.5, maxDistance: 2e7 },
      { at: 0.585, target: last.center.toArray(), position: last.position.toArray(), ...close },
      { at: 0.752, target: frozen.center.toArray(), position: frozen.position.toArray(), ...close },
    ]
    // The edge comes from beyond the frozen scene and off to one side, so it
    // crosses the frame as a line before it reaches the viewer.
    const forward = frozen.dir.clone().negate()
    const right = forward.clone().cross(new Vector3(0, 1, 0)).normalize()
    const up = right.clone().cross(forward)
    const normal = forward.multiplyScalar(0.55).addScaledVector(right, 0.8).addScaledVector(up, 0.25).normalize()
    return { shots: list, edgeNormal: normal, endCenter: frozen.center }
  }, [])

  useEffect(
    () => () => {
      deep.dispose()
      deep.uniforms.uAtlas.value.dispose()
      sky.dispose()
    },
    [deep, sky],
  )

  useShots(shots, 3.5)

  // Runs after the camera has moved this frame: everything else is a pure function of progress.
  useFrame((state) => {
    const p = getProgress()
    const years = yearsAt(p)
    const camera = state.camera
    camera.updateMatrixWorld()

    deep.uniforms.uExpansion.value = scaleFactor(years)
    deep.uniforms.uViewportHeight.value = state.size.height * state.viewport.dpr
    // From outside our bubble, keep the whole field of galaxies visible.
    deep.uniforms.uFadeDistance.value = Math.max(320_000, camera.position.length() + 300_000)

    // The sky of nearby stars only makes sense from inside the galaxy's disk.
    const here = systemPosition(years)
    const fromSystem = camera.position.distanceTo(tmpP.set(...here))
    sky.uniforms.uOpacity.value = 1 - smoothstep(0.03, 0.6, fromSystem)
    sky.uniforms.uPixelRatio.value = state.viewport.dpr
    sky.uniforms.uDaysPerSecond.value = yearsPerSecond(p) * 365.25
    // Days relative to the end (or the start), small enough for float precision.
    sky.uniforms.uDays.value = (p > 0.5 ? years - END_YEARS : years) * 365.25

    // The cutoff plane, in world space, then moved into view space.
    let cutR = 1e30
    tmpN.set(0, 1, 0)
    let active = false
    if (p >= 0.36 && p < 0.6) {
      active = true
      tmpP.set(0, foamCut(p), 0)
      cutR = Math.max(5 * camera.position.length(), 1)
    } else if (p >= 0.8) {
      active = true
      tmpN.copy(edgeNormal)
      tmpP.copy(endCenter).addScaledVector(edgeNormal, edgeSweep(p) * PLANET_RADIUS_KPC)
      cutR = 60 * PLANET_RADIUS_KPC
    }
    if (!active) {
      cutUniforms.uCutD.value = 1e30
      return
    }
    tmpP.applyMatrix4(camera.matrixWorldInverse)
    tmpN.transformDirection(camera.matrixWorldInverse)
    const d = tmpN.dot(tmpP)
    cutUniforms.uCutN.value.copy(tmpN)
    // Once the edge has passed the viewer, nothing at all is left.
    cutUniforms.uCutD.value = d < 0 ? -1e30 : d
    cutUniforms.uCutR.value = cutR
  })

  return (
    <>
      <Edge />
      <Sky seed={sessionSeed} material={sky} />
      <Galaxy />
      <group scale={1000}>
        <DeepField galaxies={galaxies} material={deep} />
      </group>
      <Multiverse />
      <StarSystem />
      <CinematicEffects bloom={0.9} bloomThreshold={0.18} />
    </>
  )
}

const scenario: Scenario = {
  durationSeconds: DURATION_SECONDS,
  chapters,
  readouts: (p) => {
    const years = yearsAt(p)
    return [
      { label: 'Time from now', value: formatTimeFromNow(years) },
      { label: 'Chance time has ended', value: formatChance(chanceEnded(years / 1e9)) },
      { label: 'Star brightness', value: `${starLuminosity(years).toFixed(2)}× today` },
      { label: 'Laps of the galaxy', value: galaxyLaps(years).toFixed(2) },
    ]
  },
  Scene,
}

export default scenario
