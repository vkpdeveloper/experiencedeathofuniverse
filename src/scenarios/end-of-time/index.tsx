import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { type PerspectiveCamera, Vector3 } from 'three'
import { CinematicEffects } from '../../engine/CinematicEffects'
import { keyframes, lerp, smoothstep } from '../../engine/mapping'
import { formatYears } from '../../engine/physics/format'
import { makeCosmicWeb } from '../../engine/universe/cosmicWeb'
import { DeepField } from '../../engine/universe/DeepField'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import type { Chapter, Scenario } from '../../engine/types'
import { cutUniforms } from './cut'
import { createDeepSpaceMaterial } from './deepSpace'
import { fitDistance, useDirector, type Framing, type Shot } from './director'
import { Edge } from './Edge'
import { Galaxy } from './Galaxy'
import { DURATION_SECONDS, EDGE_IN, END_YEARS, FREEZE, GONE, scaleFactor, systemPosition, yearsAt, yearsPerSecond } from './model'
import { FOAM_CAMERA, FOAM_TARGET, Multiverse } from './Multiverse'
import { createSkyMaterial, Sky } from './Sky'
import { sound } from './sound'
import { PLANET_RADIUS_KPC, planetShot, StarSystem } from './StarSystem'

const chapters: Chapter[] = [
  { at: 0, title: 'Today', fact: 'Some physicists calculated when time ends.' },
  // Gough 1981 (model.ts): about 10% brighter per billion years from today.
  { at: 0.095, title: 'The next billion years', fact: 'The galaxy turns once every 230 million years.' },
  { at: 0.19, title: 'A brighter star', fact: 'The Sun grows 10% brighter every billion years.' },
  { at: 0.27, title: 'Eternal inflation', fact: 'Everything possible would happen infinitely often.' },
  { at: 0.36, title: 'A cutoff', fact: 'To count infinities, physicists cut space off.' },
  // BFLR 2010: median 3.7 Gyr in their cosmology (model.ts).
  { at: 0.48, title: 'The odds', fact: '50% chance time ends within 3.7 billion years.' },
  { at: 0.585, title: 'No warning', fact: 'Nothing could ever see it coming.' },
  { at: FREEZE, title: 'Time stops', fact: 'There is no next moment.' },
  { at: EDGE_IN, title: 'The edge', fact: 'Nobody could ever watch this happen.' },
  // Just before the screen is fully covered, so the fact fades in over the last of the wipe.
  { at: GONE - 0.012, title: 'What it means', fact: 'Most physicists think the counting rule is wrong.' },
]

/** Counts up from today, then, once the odds are known, down to the end. */
function clock(p: number) {
  if (p >= FREEZE) return 'Time has ended'
  const years = yearsAt(p)
  if (p >= 0.48) return `${formatYears(END_YEARS - years)} left`
  if (years < 1) {
    const days = Math.floor(years * 365.25)
    return days < 1 ? 'Today' : `${days} ${days === 1 ? 'day' : 'days'} from now`
  }
  return `${formatYears(years)} from now`
}

// The edge: a plane in view space, off to the right and into the frame. Its
// sweep is set as a fraction of the screen width, so it wipes across the
// frozen scene the same way on any screen, then reaches the viewer at GONE.
const EDGE_NORMAL = new Vector3(0.75, 0.12, -0.65).normalize()
// A long creep across the empty sky, the planet sliced around 0.9 to 0.93,
// then the last of the sky. The screen is fully covered near 0.968, which
// leaves about 3 s of nothing.
const edgeSweep = keyframes([
  [EDGE_IN, 0],
  [0.8, 0.1],
  [0.885, 0.36],
  [0.935, 0.62],
  [0.97, 0.86],
  [GONE - 0.003, 1],
])
const corner = new Vector3()

// The cutoff in the multiverse picture descends from above (kpc).
const foamCut = keyframes([
  [0.36, 1.1e7],
  [0.445, 1.5e6],
])

/** The parts of drei's OrbitControls this ending drives. */
type Controls = { target: Vector3; autoRotate: boolean; autoRotateSpeed: number; enableDamping: boolean }

const tmpN = new Vector3()
const tmpP = new Vector3()

function Scene() {
  const galaxies = useMemo(() => makeCosmicWeb(sessionSeed), [])
  const deep = useMemo(() => createDeepSpaceMaterial(sessionSeed), [])
  const sky = useMemo(() => createSkyMaterial(), [])
  const controls = useThree((s) => s.controls) as Controls | null
  const camera = useThree((s) => s.camera)

  const shots = useMemo((): Shot[] => {
    // Planet shots fit the planet and its rings on any screen.
    const planet = (years: number, azimuth: number, elevation: number, scale: number) => {
      const { dir } = planetShot(years, azimuth, elevation, 1)
      return (p: number, cam: PerspectiveCamera, out: Framing) => {
        out.target.set(...systemPosition(yearsAt(p)))
        const d = scale * fitDistance(cam, 2.5 * PLANET_RADIUS_KPC, 2.6 * PLANET_RADIUS_KPC)
        out.position.copy(out.target).addScaledVector(dir, d)
      }
    }
    // Galaxy shots fit its bright disk.
    const galaxy = (from: [number, number, number]) => {
      const dir = new Vector3(...from).normalize()
      return (_p: number, cam: PerspectiveCamera, out: Framing) => {
        out.target.set(0, 0, 0)
        out.position.copy(dir).multiplyScalar(fitDistance(cam, 7.7, 6.2))
      }
    }
    const near = { minDistance: PLANET_RADIUS_KPC * 1.4, maxDistance: 2e7 }
    const far = { minDistance: 0.5, maxDistance: 2e7 }
    return [
      { at: 0, frame: planet(0, 40, 45, 1), ...near },
      { at: 0.065, frame: galaxy([-13, 19, 22]), ...far },
      {
        at: 0.27,
        frame: (_p, _cam, out) => {
          out.target.set(...FOAM_TARGET)
          out.position.set(...FOAM_CAMERA)
        },
        minDistance: 1e3,
        maxDistance: 3e7,
      },
      { at: 0.48, frame: galaxy([20, 12, -23]), ...far },
      // Lit from the camera side. Holds through the freeze: no camera move after time stops.
      { at: 0.585, frame: planet(END_YEARS, 35, 24, 1.2), ...near },
    ]
  }, [])

  useEffect(
    () => () => {
      deep.dispose()
      deep.uniforms.uAtlas.value.dispose()
      sky.dispose()
    },
    [deep, sky],
  )

  useDirector(shots, 3.5)

  // Runs after the camera has moved this frame: everything else is a pure function of progress.
  useFrame((state) => {
    const p = getProgress()
    const years = yearsAt(p)

    // The camera's slow drift is part of the living world, so it stops dead
    // with time (no damped coast). The viewer can still orbit by hand.
    if (controls) {
      const alive = p < FREEZE
      controls.autoRotate = alive
      controls.enableDamping = alive
      // Slow over the multiverse, whose subject (our bubble) is off-centre.
      controls.autoRotateSpeed = p >= 0.27 && p < 0.48 ? 0.18 : p >= 0.065 && p < 0.585 ? 0.45 : 0.3
    }

    camera.updateMatrixWorld()
    deep.uniforms.uExpansion.value = scaleFactor(years)
    // From outside our bubble, keep the whole field of galaxies visible.
    const out = camera.position.length()
    deep.uniforms.uFadeDistance.value = Math.max(320_000, out + 300_000)
    // Brighter between the galaxy and the multiverse, so the glide between
    // them passes through the web of galaxies instead of dark space.
    deep.uniforms.uOpacity.value = 1 + 29 * smoothstep(80, 800, out) * (1 - smoothstep(2e5, 8e5, out))

    // The sky of nearby stars only makes sense from inside the galaxy's disk.
    const here = systemPosition(years)
    const fromSystem = camera.position.distanceTo(tmpP.set(...here))
    sky.uniforms.uOpacity.value = 1 - smoothstep(0.05, 1.5, fromSystem)
    sky.uniforms.uPixelRatio.value = state.viewport.dpr
    sky.uniforms.uDaysPerSecond.value = yearsPerSecond(p) * 365.25
    // Days relative to the end (or the start), small enough for float precision.
    sky.uniforms.uDays.value = (p > 0.5 ? years - END_YEARS : years) * 365.25

    // The cutoff plane, in view space.
    const cut = cutUniforms
    if (p >= EDGE_IN) {
      // Range of the plane's offset over the four screen corners.
      const proj = camera.projectionMatrix.elements
      let lo = Infinity
      let hi = -Infinity
      for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const k = corner.set(sx / proj[0], sy / proj[5], -1).normalize().dot(EDGE_NORMAL)
        lo = Math.min(lo, k)
        hi = Math.max(hi, k)
      }
      // The sky is tested as if it sat at the planet's distance, so one line
      // erases the stars and slices the planet together.
      const depth = camera.position.distanceTo(tmpP.set(...systemPosition(END_YEARS)))
      cut.uCutN.value.copy(EDGE_NORMAL)
      // Once the edge has passed the viewer, nothing at all is left.
      cut.uCutD.value = p >= GONE ? -1e30 : depth * lerp(hi * 1.03, lo * 0.97, edgeSweep(p))
      cut.uCutR.value = depth
    } else if (p >= 0.36 && p < 0.6) {
      tmpP.set(0, foamCut(p), 0).applyMatrix4(camera.matrixWorldInverse)
      tmpN.set(0, 1, 0).transformDirection(camera.matrixWorldInverse)
      cut.uCutN.value.copy(tmpN)
      cut.uCutD.value = tmpN.dot(tmpP)
      cut.uCutR.value = Math.max(5 * camera.position.length(), 1)
    } else {
      cut.uCutD.value = 1e30
    }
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
  clock,
  sound,
  // The edge wiping out the frozen sky and slicing through the planet.
  preview: { from: 0.86, to: 0.92 },
  Scene,
}

export default scenario
