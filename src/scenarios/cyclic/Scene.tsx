import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { BufferAttribute, BufferGeometry, Color, type Group, type Mesh, PlaneGeometry, type Points, type Vector3 } from 'three'
import { CinematicEffects } from '../../engine/CinematicEffects'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { createRng, deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import { makeCosmicWeb } from '../../engine/universe/cosmicWeb'
import { createDeepFieldMaterial, DeepField } from '../../engine/universe/DeepField'
import { makeSpiralGalaxy } from '../../engine/universe/makeGalaxy'
import { StarCloudPoints } from '../../engine/universe/StarCloudPoints'
import { type Shot, useShots } from '../../engine/useShots'
import { clamp } from '../../engine/mapping'
import { lookAt, type Look } from './model'
import {
  type BraneUniforms,
  createBraneMaterial,
  createDotMaterial,
  createFlashMaterial,
  createTintedStarMaterial,
  type DotUniforms,
} from './shaders'

// The 3D universes are drawn enlarged (in Mpc times these factors) so each
// sits at the same screen scale as the branes. Camera glides between shots
// then cover similar distances instead of flashing through empty space.
const OLD_SCALE = 10_000
const NEW_SCALE = 100
const scaled = (k: number, [x, y, z]: [number, number, number]): [number, number, number] => [x * k, y * k, z * k]

// The brane view is seen from inside the gap: our universe is the floor
// (y = 0), the other one the ceiling (y = gap). Through the slow approach the
// camera holds its height, so the ceiling is seen coming down. Once it is
// close the camera keeps its relative place between the sheets instead (see
// the ride in Scene); heights from there on are for the gap at the end of
// each glide.
const GAP_VIEW = { minDistance: 20, maxDistance: 600 }

const SHOTS: Shot[] = [
  // Today: close on our home galaxy, a Milky Way-like spiral.
  { at: 0, target: [0, 0, 0], position: scaled(OLD_SCALE, [0.011, 0.0085, 0.017]), minDistance: 40, maxDistance: 4e6 },
  // Swing over the disc while the other galaxies drift away.
  { at: 0.06, target: [0, 0, 0], position: scaled(OLD_SCALE, [-0.006, 0.014, 0.019]), minDistance: 40, maxDistance: 4e6 },
  // Far, far out: the galaxy shrinks to a glint on a sheet that has no edge.
  { at: 0.145, target: [0, 8, 0], position: [70, 30, 190], ...GAP_VIEW },
  // Look up. The other universe hangs over all of ours.
  { at: 0.185, target: [0, 92, 0], position: [40, 26, 190], ...GAP_VIEW },
  // Level with the horizon: two worlds, and the dark between them.
  { at: 0.245, target: [0, 40, 0], position: [150, 32, 130], ...GAP_VIEW },
  // Dark energy turns, and the ceiling starts to come down.
  { at: 0.31, target: [0, 34, 0], position: [-80, 30, 170], ...GAP_VIEW },
  // The squeeze: lower, and closer to what is left of home.
  { at: 0.385, target: [0, 20, 0], position: [-135, 19, 105], ...GAP_VIEW },
  // Ripples and the collision. The sheets close on the camera.
  { at: 0.455, target: [0, 10.5, 0], position: [-60, 9, 100], ...GAP_VIEW },
  // The fireball cools as the sheets fly apart.
  { at: 0.6, target: [0, 15, 0], position: [85, 14, 125], ...GAP_VIEW },
  // Down into the new universe's gas web as the sheets' last light fades.
  { at: 0.71, target: [0, 0, 0], position: scaled(NEW_SCALE, [2.2, 0.5, 3.8]), minDistance: 0.4, maxDistance: 40_000 },
  { at: 0.8, target: [0, 0, 0], position: scaled(NEW_SCALE, [0.017, 0.01, 0.029]), minDistance: 0.4, maxDistance: 40_000 },
  // Ease back out in two steps, so the galaxy never vanishes in one jump.
  { at: 0.855, target: [0, 0, 0], position: scaled(NEW_SCALE, [0.03, 0.02, 0.05]), minDistance: 0.4, maxDistance: 40_000 },
  // Again and again, from inside the gap.
  { at: 0.88, target: [0, 34, 0], position: [60, 27, 180], ...GAP_VIEW },
]

const WEB_RADIUS = 260
const SHEET_RADIUS = 7000
const REF_TEMPERATURE = 5200
/** Deep-field galaxies are faint sprites; lift them like a long exposure. */
const FIELD_GAIN = 3
/** Galaxy spin in radians per unit of progress. Real galaxies turn ~4 times per
 * billion years; this is far slower, just enough to feel alive. */
const SPIN = 2.4
const GAS_TEMPERATURE = 1500
const GAS_GAIN = 0.1
/** How bright the white-out is at the instant of collision (well past white, so it blooms). */
const FLASH_GAIN = 7
const scratch = new Color()

/** The part of drei's OrbitControls the ride needs. */
type Controls = { target: Vector3 }

/**
 * A disc that reaches the horizon: rings packed tightly around the centre,
 * where the camera is, and growing exponentially further out.
 */
function makeSheetGeometry() {
  const rings = 170
  const segments = 200
  const growth = 4.5
  const position = new Float32Array((rings + 1) * segments * 3)
  for (let i = 0; i <= rings; i++) {
    const r = (SHEET_RADIUS * Math.expm1((growth * i) / rings)) / Math.expm1(growth)
    for (let j = 0; j < segments; j++) {
      const angle = (j / segments) * Math.PI * 2
      position.set([r * Math.cos(angle), 0, r * Math.sin(angle)], (i * segments + j) * 3)
    }
  }
  const index: number[] = []
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segments; j++) {
      const a = i * segments + j
      const b = i * segments + ((j + 1) % segments)
      index.push(a, a + segments, b, b, a + segments, b + segments)
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(position, 3))
  g.setIndex(index)
  return g
}

/** Colour ratio of a blackbody against a reference, so the reference is white. */
function tintFor(target: Color, tKelvin: number, gain: number) {
  const [r, g, b] = blackbodyRgb(tKelvin)
  const [rr, rg, rb] = blackbodyRgb(REF_TEMPERATURE)
  target.setRGB((r / rr) * gain, (g / rg) * gain, (b / rb) * gain)
}

function applyBrane(u: BraneUniforms, look: Look, y: number, seedOff: [number, number]) {
  u.uY.value = y
  u.uZoom.value = look.zoom
  u.uWrinkle.value = look.wrinkle
  u.uWrinkleScale.value = look.wrinkleScale
  u.uRipple.value = look.ripple
  u.uRippleScale.value = look.rippleScale
  u.uSeedOff.value.set(seedOff[0] + look.m.cycle * 13.7, seedOff[1] + look.m.cycle * 7.3)
  u.uOpacity.value = look.sheets
  u.uGlow.value = look.hot ? look.glow : 0
  u.uGlowColor.value.setRGB(...look.glowColor)
  u.uMottle.value = look.mottle
  u.uCharge.value = look.charge
  u.uRippleShow.value = look.rippleShow
  u.uShimmer.value = look.shimmer
  u.uIgnite.value = look.ignite
  u.uRings.value = look.rings
  u.uDrift.value = look.drift
}

function applyDots(d: DotUniforms, brane: BraneUniforms, look: Look, shift: [number, number], dpr: number, height: number) {
  d.uY.value = brane.uY.value
  d.uScale.value = look.dotScale
  d.uShift.value.set(look.m.cycle * 97.3 + shift[0], look.m.cycle * 61.1 + shift[1])
  d.uBright.value = look.dotBright
  d.uViewportHeight.value = height * dpr
  d.uPixelRatio.value = dpr
  d.uWrinkle.value = look.wrinkle
  d.uWrinkleScale.value = look.wrinkleScale
  d.uRipple.value = look.ripple
  d.uRippleScale.value = look.rippleScale
  d.uSeedOff.value.copy(brane.uSeedOff.value)
}

/** A 3D universe: one home spiral and the cosmic web around it, drawn `scale` times enlarged. */
function useUniverse(label: string, sizeScale: number, scale: number) {
  const seed = deriveSeed(sessionSeed, label)
  const web = useMemo(() => makeCosmicWeb(seed, { count: 9000, radius: WEB_RADIUS }), [seed])
  const field = useMemo(() => {
    const m = createDeepFieldMaterial(seed)
    m.uniforms.uSizeScale.value = sizeScale * scale
    m.uniforms.uFadeDistance.value *= scale
    return m
  }, [seed, sizeScale, scale])
  const home = useMemo(
    () => makeSpiralGalaxy({ seed, stars: 70_000, scaleLength: 0.0032, arms: createRng(seed).pick([2, 2, 4]) }),
    [seed],
  )
  const stars = useMemo(() => {
    const m = createTintedStarMaterial()
    m.uniforms.uSizeScale.value = 1.8 * scale
    return m
  }, [scale])
  useEffect(
    () => () => {
      field.dispose()
      field.uniforms.uAtlas.value.dispose()
      stars.dispose()
    },
    [field, stars],
  )
  return { web, field, home, stars }
}

/** Our brane's galaxies, flattened from a cosmic web. Index 0 is home. */
function useBraneGalaxies() {
  return useMemo(() => {
    const web = makeCosmicWeb(deriveSeed(sessionSeed, 'brane-web'), { count: 5000, radius: WEB_RADIUS })
    const rng = createRng(deriveSeed(sessionSeed, 'brane-dots'))
    const n = web.count + 1
    const comoving = new Float32Array(n * 2)
    const size = new Float32Array(n)
    const bright = new Float32Array(n)
    const home = new Float32Array(n)
    const position = new Float32Array(n * 3)
    home[0] = 1
    size[0] = 3.2
    bright[0] = 2.4
    for (let i = 0; i < web.count; i++) {
      comoving[(i + 1) * 2] = web.offsets[i * 3]
      comoving[(i + 1) * 2 + 1] = web.offsets[i * 3 + 2]
      size[i + 1] = 1.1 * Math.exp(rng.normal() * 0.35)
      bright[i + 1] = 1.1 * web.brightness[i]
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(position, 3))
    g.setAttribute('comoving', new BufferAttribute(comoving, 2))
    g.setAttribute('size', new BufferAttribute(size, 1))
    g.setAttribute('bright', new BufferAttribute(bright, 1))
    g.setAttribute('home', new BufferAttribute(home, 1))
    return g
  }, [])
}

export function Scene() {
  useShots(SHOTS, 2.6)
  const camera = useThree((s) => s.camera)
  const controls = useThree((s) => s.controls) as Controls | null

  const old = useUniverse('cycle-ours', 8, OLD_SCALE)
  const next = useUniverse('cycle-next', 4, NEW_SCALE)

  const sheet = useMemo(() => makeSheetGeometry(), [])
  const screen = useMemo(() => new PlaneGeometry(2, 2), [])
  const ours = useMemo(() => createBraneMaterial(new Color(0.4, 0.56, 0.98)), [])
  const hidden = useMemo(() => createBraneMaterial(new Color(0.66, 0.54, 0.95)), [])
  const dots = useMemo(() => createDotMaterial(WEB_RADIUS), [])
  const hiddenDots = useMemo(() => createDotMaterial(WEB_RADIUS), [])
  const flash = useMemo(() => createFlashMaterial(), [])
  const dotGeometry = useBraneGalaxies()
  const seedOff = useMemo(() => {
    const rng = createRng(deriveSeed(sessionSeed, 'wrinkles'))
    return [rng.range(0, 100), rng.range(0, 100)] as [number, number]
  }, [])

  useEffect(
    () => () => {
      sheet.dispose()
      screen.dispose()
      ours.material.dispose()
      hidden.material.dispose()
      dots.material.dispose()
      hiddenDots.material.dispose()
      flash.dispose()
      dotGeometry.dispose()
    },
    [sheet, screen, ours, hidden, dots, hiddenDots, flash, dotGeometry],
  )

  const oldGroup = useRef<Group>(null)
  const newGroup = useRef<Group>(null)
  const braneGroup = useRef<Group>(null)
  const hiddenGroup = useRef<Group>(null)
  const dotPoints = useRef<Points>(null)
  const flashMesh = useRef<Mesh>(null)
  const oldSpin = useRef<Group>(null)
  const newSpin = useRef<Group>(null)
  // Where the camera and its target sit in the gap, as fractions of it.
  const ride = useRef({ gap: 0, camera: 0.3, target: 0.35 })

  useFrame((state) => {
    const look = lookAt(getProgress())
    const { gap } = look

    // Close to the collision the camera keeps its relative height while the
    // sheets close, so they close on the viewer and never pass through. The
    // fraction is read back each frame (orbiting and glides change it), except
    // when the gap is too thin to measure against.
    const r = ride.current
    if (look.between && controls) {
      if (look.ride) {
        if (r.gap > 0.5) {
          r.camera = clamp(camera.position.y / r.gap, 0.06, 0.94)
          r.target = clamp(controls.target.y / r.gap, 0, 1)
        } else if (r.gap === 0) {
          // Joining the ride (or landing here from a seek): start from a sane place in the gap.
          r.camera = clamp(camera.position.y / Math.max(gap, 0.5), 0.2, 0.45)
          r.target = clamp(controls.target.y / Math.max(gap, 0.5), 0.2, 0.5)
        }
        camera.position.y = r.camera * gap
        controls.target.y = r.target * gap
        r.gap = gap
      } else {
        camera.position.y = clamp(camera.position.y, 0.06 * gap, 0.94 * gap)
        r.gap = 0
      }
      camera.lookAt(controls.target)
    } else {
      r.gap = 0
    }

    // Branes. Ours is the floor, the hidden one hangs above it along the fifth dimension.
    if (braneGroup.current) braneGroup.current.visible = look.sheets > 0.002
    if (hiddenGroup.current) hiddenGroup.current.visible = look.hidden > 0.002
    applyBrane(ours.uniforms, look, 0, seedOff)
    applyBrane(hidden.uniforms, look, gap, [seedOff[0] + 51, seedOff[1] + 37])
    hidden.uniforms.uOpacity.value = look.sheets * look.hidden

    const dpr = state.viewport.dpr
    const d = dots.uniforms
    applyDots(d, ours.uniforms, look, [0, 0], dpr, state.size.height)
    d.uHomeBright.value = look.homeBright
    tintFor(d.uTint.value, look.dotTemperature, 1)
    d.uOpacity.value = look.sheets
    if (dotPoints.current) dotPoints.current.visible = Math.max(look.dotBright, look.homeBright) > 0.002
    // The other universe has galaxies of its own, and no home of ours.
    const h = hiddenDots.uniforms
    applyDots(h, hidden.uniforms, look, [131, 77], dpr, state.size.height)
    h.uLift.value = -0.4
    h.uHomeBright.value = 0
    tintFor(h.uTint.value, look.dotTemperature * 1.25, 0.8)
    h.uOpacity.value = look.sheets * look.hidden

    const white = FLASH_GAIN * look.flash * look.sheets
    if (flashMesh.current) flashMesh.current.visible = white > 0.003
    flash.uniforms.uColor.value.setRGB(...look.glowColor).multiplyScalar(white)

    // Today's universe, emptying out as dark energy stretches it. As the view
    // pulls far out, the home galaxy shrinks to a glint on our sheet.
    if (oldGroup.current) {
      oldGroup.current.visible = look.oldUniverse > 0.002
      oldGroup.current.scale.setScalar(OLD_SCALE * look.oldShrink)
    }
    old.field.uniforms.uExpansion.value = Math.min(look.oldScale, 1e5)
    old.field.uniforms.uOpacity.value = look.oldUniverse
    tintFor(old.field.uniforms.uTint.value, look.dotTemperature, FIELD_GAIN * look.dotBright)
    old.stars.uniforms.uOpacity.value = look.oldUniverse
    old.stars.uniforms.uSizeScale.value = 1.8 * OLD_SCALE * look.oldShrink
    tintFor(old.stars.uniforms.uTint.value, look.dotTemperature, look.homeBright)
    if (oldSpin.current) oldSpin.current.rotation.y = -SPIN * look.p

    // The next universe, its galaxies lighting up as space spreads them apart.
    if (newGroup.current) newGroup.current.visible = look.newUniverse > 0.002
    next.field.uniforms.uExpansion.value = Math.max(look.newScale, 0.02)
    next.field.uniforms.uOpacity.value = look.newUniverse
    // Stars light up the web; before them, a faint ember of its gas.
    const fieldTint = next.field.uniforms.uTint.value
    // In the repeating chapter the next universe stays as it was at its "today".
    const newLight = look.m.loop ? 1 : look.hot ? look.dotBright : 0
    tintFor(fieldTint, look.dotTemperature, FIELD_GAIN * newLight)
    tintFor(scratch, GAS_TEMPERATURE, GAS_GAIN * look.gas)
    fieldTint.add(scratch)
    if (newSpin.current) newSpin.current.rotation.y = -SPIN * look.p
    next.stars.uniforms.uOpacity.value = look.newUniverse
    tintFor(next.stars.uniforms.uTint.value, look.dotTemperature, look.m.loop ? 1 : look.hot ? look.homeBright : 0)
  })

  return (
    <>
      <group ref={oldGroup} scale={OLD_SCALE}>
        <group ref={oldSpin}>
          <StarCloudPoints cloud={old.home} material={old.stars} />
        </group>
        <DeepField galaxies={old.web} material={old.field} />
      </group>
      <group ref={newGroup} scale={NEW_SCALE}>
        <group rotation={[0.5, 0.8, 0.2]}>
          <group ref={newSpin}>
            <StarCloudPoints cloud={next.home} material={next.stars} />
          </group>
        </group>
        <DeepField galaxies={next.web} material={next.field} />
      </group>
      <group ref={braneGroup}>
        <mesh geometry={sheet} material={ours.material} frustumCulled={false} />
        <points ref={dotPoints} geometry={dotGeometry} material={dots.material} frustumCulled={false} />
        <group ref={hiddenGroup}>
          <mesh geometry={sheet} material={hidden.material} frustumCulled={false} />
          <points geometry={dotGeometry} material={hiddenDots.material} frustumCulled={false} />
        </group>
        <mesh ref={flashMesh} geometry={screen} material={flash} frustumCulled={false} renderOrder={1} />
      </group>
      <CinematicEffects bloom={0.9} bloomThreshold={0.16} />
    </>
  )
}
