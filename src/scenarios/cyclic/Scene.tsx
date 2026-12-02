import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { BufferAttribute, BufferGeometry, Color, type Group, PlaneGeometry, type Points } from 'three'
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
import { lookAt, type Look } from './model'
import { type BraneUniforms, createBraneMaterial, createDotMaterial, createTintedStarMaterial } from './shaders'

// The 3D universes are drawn enlarged (in Mpc times these factors) so each
// sits at the same screen scale as the branes. Camera glides between shots
// then cover similar distances instead of flashing through empty space.
const OLD_SCALE = 10_000
const NEW_SCALE = 100
const scaled = (k: number, [x, y, z]: [number, number, number]): [number, number, number] => [x * k, y * k, z * k]

const BRANE_VIEW: Shot = { at: 0.2, target: [0, -10, 0], position: [190, 125, 258], minDistance: 20, maxDistance: 900 }

const SHOTS: Shot[] = [
  // Today: close on our home galaxy, a Milky Way-like spiral.
  { at: 0, target: [0, 0, 0], position: scaled(OLD_SCALE, [0.011, 0.0085, 0.017]), minDistance: 40, maxDistance: 4e6 },
  // Swing over the disc while the other galaxies drift away.
  { at: 0.07, target: [0, 0, 0], position: scaled(OLD_SCALE, [-0.006, 0.014, 0.019]), minDistance: 40, maxDistance: 4e6 },
  BRANE_VIEW,
  // Expansion stops: come closer to watch the gap close and the folds iron out.
  { at: 0.36, target: [0, -6, 0], position: [175, 95, 235], minDistance: 20, maxDistance: 900 },
  // Ripples and the collision, from above so both sheets fill a phone screen.
  { at: 0.48, target: [-20, -4, -25], position: [118, 118, 160], minDistance: 15, maxDistance: 900 },
  // The fireball cools: step back to see both sheets fly apart.
  { at: 0.6, target: [0, -8, 0], position: [185, 150, 250], minDistance: 20, maxDistance: 900 },
  // Into the new universe's gas web as the sheets' last light fades.
  { at: 0.71, target: [0, 0, 0], position: scaled(NEW_SCALE, [2.2, 1.0, 3.8]), minDistance: 0.4, maxDistance: 40_000 },
  { at: 0.8, target: [0, 0, 0], position: scaled(NEW_SCALE, [0.017, 0.01, 0.029]), minDistance: 0.4, maxDistance: 40_000 },
  // Ease back out in two steps, so the galaxy never vanishes in one jump.
  { at: 0.855, target: [0, 0, 0], position: scaled(NEW_SCALE, [0.03, 0.02, 0.05]), minDistance: 0.4, maxDistance: 40_000 },
  // Again and again: the cycle seen from far outside.
  { at: 0.88, target: [0, -4, 0], position: [175, 120, 240], minDistance: 20, maxDistance: 900 },
]

const WEB_RADIUS = 260
const SHEET_GEOMETRY_SIZE = 640
const REF_TEMPERATURE = 5200
/** Deep-field galaxies are faint sprites; lift them like a long exposure. */
const FIELD_GAIN = 3
/** Galaxy spin in radians per unit of progress. Real galaxies turn ~4 times per
 * billion years; this is far slower, just enough to feel alive. */
const SPIN = 2.4
const GAS_TEMPERATURE = 1500
const GAS_GAIN = 0.1
const scratch = new Color()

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
  u.uDrift.value = look.p * 9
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
    size[0] = 4.5
    bright[0] = 2.2
    for (let i = 0; i < web.count; i++) {
      comoving[(i + 1) * 2] = web.offsets[i * 3]
      comoving[(i + 1) * 2 + 1] = web.offsets[i * 3 + 2]
      size[i + 1] = 1.7 * Math.exp(rng.normal() * 0.35)
      bright[i + 1] = 0.9 * web.brightness[i]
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

  const old = useUniverse('cycle-ours', 8, OLD_SCALE)
  const next = useUniverse('cycle-next', 4, NEW_SCALE)

  const sheet = useMemo(() => {
    const g = new PlaneGeometry(SHEET_GEOMETRY_SIZE, SHEET_GEOMETRY_SIZE, 220, 220)
    g.rotateX(-Math.PI / 2)
    return g
  }, [])
  const ours = useMemo(() => createBraneMaterial(new Color(0.42, 0.56, 0.95)), [])
  const hidden = useMemo(() => createBraneMaterial(new Color(0.62, 0.55, 0.92)), [])
  const dots = useMemo(() => createDotMaterial(WEB_RADIUS), [])
  const dotGeometry = useBraneGalaxies()
  const seedOff = useMemo(() => {
    const rng = createRng(deriveSeed(sessionSeed, 'wrinkles'))
    return [rng.range(0, 100), rng.range(0, 100)] as [number, number]
  }, [])

  useEffect(
    () => () => {
      sheet.dispose()
      ours.material.dispose()
      hidden.material.dispose()
      dots.material.dispose()
      dotGeometry.dispose()
    },
    [sheet, ours, hidden, dots, dotGeometry],
  )

  const oldGroup = useRef<Group>(null)
  const newGroup = useRef<Group>(null)
  const braneGroup = useRef<Group>(null)
  const dotPoints = useRef<Points>(null)
  const oldSpin = useRef<Group>(null)
  const newSpin = useRef<Group>(null)

  useFrame((state) => {
    const look = lookAt(getProgress())
    const half = look.gap / 2

    // Branes. Ours is below, the hidden one above, along the fifth dimension.
    if (braneGroup.current) braneGroup.current.visible = look.sheets > 0.002
    applyBrane(ours.uniforms, look, -half, seedOff)
    applyBrane(hidden.uniforms, look, half, [seedOff[0] + 51, seedOff[1] + 37])

    const d = dots.uniforms
    d.uY.value = -half
    d.uScale.value = look.dotScale
    d.uShift.value.set(look.m.cycle * 97.3, look.m.cycle * 61.1)
    d.uBright.value = look.dotBright
    d.uHomeBright.value = look.homeBright
    tintFor(d.uTint.value, look.dotTemperature, 1)
    d.uViewportHeight.value = state.size.height * state.viewport.dpr
    d.uPixelRatio.value = state.viewport.dpr
    d.uWrinkle.value = look.wrinkle
    d.uWrinkleScale.value = look.wrinkleScale
    d.uRipple.value = look.ripple
    d.uRippleScale.value = look.rippleScale
    d.uSeedOff.value.copy(ours.uniforms.uSeedOff.value)
    d.uOpacity.value = look.sheets
    if (dotPoints.current) dotPoints.current.visible = look.sheets > 0.002 && Math.max(look.dotBright, look.homeBright) > 0.002

    // Today's universe, emptying out as dark energy stretches it.
    if (oldGroup.current) oldGroup.current.visible = look.oldUniverse > 0.002
    old.field.uniforms.uExpansion.value = Math.min(look.oldScale, 1e5)
    old.field.uniforms.uOpacity.value = look.oldUniverse
    tintFor(old.field.uniforms.uTint.value, look.dotTemperature, FIELD_GAIN * look.dotBright)
    old.stars.uniforms.uOpacity.value = look.oldUniverse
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
        <mesh geometry={sheet} material={hidden.material} frustumCulled={false} />
        <points ref={dotPoints} geometry={dotGeometry} material={dots.material} frustumCulled={false} />
      </group>
      <CinematicEffects bloom={0.9} bloomThreshold={0.16} />
    </>
  )
}
