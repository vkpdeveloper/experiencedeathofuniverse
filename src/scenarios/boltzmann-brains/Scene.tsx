import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  Euler,
  InstancedBufferAttribute,
  InstancedMesh,
  Line3,
  Matrix4,
  Quaternion,
  SphereGeometry,
  Vector3,
  type Group,
  type Mesh,
  type Points,
  type ShaderMaterial,
  type Texture,
} from 'three'
import { CinematicEffects } from '../../engine/CinematicEffects'
import { smoothstep } from '../../engine/mapping'
import { createRng, deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import { makeCosmicWeb } from '../../engine/universe/cosmicWeb'
import { createDeepFieldMaterial, DeepField } from '../../engine/universe/DeepField'
import { useShots, type Shot } from '../../engine/useShots'
import { makeBrain } from './brain'
import {
  makeBrainDust,
  makeCrowd,
  makeFlickerField,
  makeHomeGalaxy,
  makeSmallFluctuations,
  makeStar,
  otherBrains,
  STAR_RADIUS,
} from './clouds'
import {
  createBrainMaterial,
  createCrowdMaterial,
  createFlickerMaterial,
  createFluctuationMaterial,
  createGalaxyMaterial,
  createHorizonMaterial,
  createStarSurfaceMaterial,
} from './materials'
import { BRAIN, falter, log10ScaleFactor, log10YearsAt, P, RECUR, STAR } from './physics'

/** From here on the camera holds still, so the homecoming glide lands exactly. */
const HOLD_STILL = 0.9

function buildWorld(seed: number, aspect: number) {
  const rng = createRng(deriveSeed(seed, 'bb-world'))
  const theta = rng.range(0, Math.PI * 2)
  const elevation = rng.range(0.35, 0.75)
  // Portrait screens see less sideways, so the director stands further back.
  const fit = aspect < 1 ? Math.min(1.7, 0.65 / aspect) : 1
  const at = (azimuth: number, elev: number, d: number): [number, number, number] => [
    fit * d * Math.cos(elev) * Math.cos(azimuth),
    fit * d * Math.sin(elev),
    fit * d * Math.cos(elev) * Math.sin(azimuth),
  ]
  const brainView = theta + 0.75
  // Open close over the disc, then pull back to show the galaxies around it.
  const today = at(theta, elevation, 0.02)
  const limits = { minDistance: 0.003, maxDistance: 400 }
  // Aim a little under the brain, so it sits above the caption.
  const brainTarget: [number, number, number] = [0, -0.003, 0]
  const shots: Shot[] = [
    { at: 0, target: [0, 0, 0], position: today, ...limits },
    { at: 0.03, target: [0, 0, 0], position: at(theta + 0.3, elevation + 0.05, 0.027), ...limits },
    { at: P.fade, target: [0, 0, 0], position: at(theta + 0.5, elevation + 0.1, 0.025), ...limits },
    { at: 0.15, target: [0, 0, 0], position: at(theta + 0.8, elevation, 0.06), ...limits },
    { at: P.horizon, target: [0, 0, 0], position: at(theta + 1.1, 0.25, 0.06), ...limits },
    { at: P.pairs, target: [0, 0, 0], position: at(theta + 1.4, 0.3, 0.03), ...limits },
    { at: P.atoms, target: [0, 0, 0], position: at(theta + 1.25, 0.35, 0.03), ...limits },
    // Stand back while the matter of a brain falls in, then come close.
    { at: P.brain, target: brainTarget, position: at(brainView + 0.25, 0.3, 0.05), ...limits },
    { at: BRAIN.start + 0.027, target: brainTarget, position: at(brainView + 0.1, 0.24, 0.034), ...limits },
    { at: BRAIN.formed, target: brainTarget, position: at(brainView, 0.2, 0.026), ...limits },
    // Into what it remembers: the exact opening view. It holds there through the cut.
    { at: BRAIN.recall + 0.004, target: [0, 0, 0], position: today, ...limits },
    // Then back, and further back, to see how many there are.
    { at: P.outnumber, target: [0, 0, 0], position: at(theta + 0.25, elevation, 0.06), ...limits },
    { at: P.outnumber + 0.03, target: [0, 0, 0], position: at(theta + 0.55, 0.3, 0.13), ...limits },
    { at: P.outnumber + 0.062, target: [0, 0, 0], position: at(theta + 0.9, 0.25, 0.26), ...limits },
    { at: P.star, target: [0, 0, 0], position: at(theta + 1.3, 0.2, 0.05), ...limits },
    // Stand back to watch the scattered matter fall together, then move in.
    { at: P.recurrence, target: [0, 0, 0], position: at(theta - 0.6, elevation + 0.15, 0.085), ...limits },
    { at: 0.85, target: [0, 0, 0], position: at(theta - 0.4, elevation + 0.15, 0.024), ...limits },
    // Back to the exact opening view.
    { at: P.home, target: [0, 0, 0], position: today, ...limits },
  ]

  const brain = makeBrain(seed)
  // The others are small on screen: a coarse copy is enough.
  const coarseBrain = makeBrain(seed, 44)
  const others = otherBrains(seed)
  coarseBrain.setAttribute('aLife', new InstancedBufferAttribute(new Float32Array(others.flatMap((o) => o.life)), 3))
  const othersMaterial = createBrainMaterial()
  const crowdOfBrains = new InstancedMesh(coarseBrain, othersMaterial, others.length)
  crowdOfBrains.frustumCulled = false
  // The camera backs away through them: none may sit on its way out.
  const retreat = shots.filter((s) => s.at >= BRAIN.recall && s.at < P.star).map((s) => new Vector3(...s.position))
  const clear = 0.05 * fit
  const nearest = new Vector3()
  others.forEach((o, i) => {
    const position = new Vector3(...o.position)
    for (let k = 1; k < retreat.length; k++) {
      new Line3(retreat[k - 1], retreat[k]).closestPointToPoint(position, true, nearest)
      if (position.distanceTo(nearest) < clear) position.sub(nearest).setLength(clear).add(nearest)
    }
    const turn = new Quaternion().setFromEuler(new Euler(...o.rotation))
    crowdOfBrains.setMatrixAt(i, new Matrix4().compose(position, turn, new Vector3().setScalar(o.scale)))
  })

  const deepField = createDeepFieldMaterial(seed)
  deepField.uniforms.uSizeScale.value = 2
  const dustMaterial = createFluctuationMaterial()
  dustMaterial.uniforms.uLand.value = 1
  const gasMaterial = createFluctuationMaterial()
  gasMaterial.uniforms.uLand.value = 1
  const star = makeStar(seed)

  return {
    shots,
    // The brain is seen three-quarters on: its front turned about 55 degrees from the camera.
    brainYaw: Math.PI / 2 - brainView - 1,
    galaxy: makeHomeGalaxy(seed),
    galaxyMaterial: createGalaxyMaterial(),
    web: makeCosmicWeb(seed),
    deepField,
    small: makeSmallFluctuations(seed),
    smallMaterial: createFluctuationMaterial(),
    brain,
    brainMaterial: createBrainMaterial(),
    dust: makeBrainDust(seed, brain),
    dustMaterial,
    coarseBrain,
    othersMaterial,
    crowdOfBrains,
    crowd: makeCrowd(seed),
    crowdMaterial: createCrowdMaterial(),
    starGas: star.gas,
    gasMaterial,
    starGlow: star.glow,
    glowMaterial: createFluctuationMaterial(),
    starSurface: new SphereGeometry(STAR_RADIUS, 64, 32),
    starMaterial: createStarSurfaceMaterial(),
    flicker: makeFlickerField(seed),
    flickerMaterial: createFlickerMaterial(),
    horizon: new SphereGeometry(1e4, 32, 16),
    horizonMaterial: createHorizonMaterial(),
  }
}

type World = ReturnType<typeof buildWorld>

function disposeWorld(w: World) {
  const geometries = [w.galaxy, w.small, w.brain, w.dust, w.coarseBrain, w.crowd, w.starGas, w.starGlow, w.starSurface, w.flicker, w.horizon]
  for (const g of geometries) g.dispose()
  const materials: ShaderMaterial[] = [
    w.galaxyMaterial,
    w.deepField,
    w.smallMaterial,
    w.brainMaterial,
    w.dustMaterial,
    w.othersMaterial,
    w.crowdMaterial,
    w.gasMaterial,
    w.glowMaterial,
    w.starMaterial,
    w.flickerMaterial,
    w.horizonMaterial,
  ]
  for (const m of materials) m.dispose()
  w.crowdOfBrains.dispose()
  ;(w.deepField.uniforms.uAtlas.value as Texture).dispose()
}

/** Deep-field look for a given scale factor: positions spread, light dims and reddens. */
function setDeepField(material: ShaderMaterial, log10A: number, opacity: number) {
  const a = 10 ** log10A
  material.uniforms.uExpansion.value = a
  material.uniforms.uTint.value.setRGB(a ** -1.2, a ** -1.6, a ** -2.2)
  material.uniforms.uOpacity.value = opacity
}

export function Scene() {
  const world = useMemo(() => buildWorld(sessionSeed, window.innerWidth / window.innerHeight), [])
  useEffect(() => () => disposeWorld(world), [world])
  useShots(world.shots)
  const controls = useThree((s) => s.controls) as { autoRotateSpeed: number; enableDamping: boolean } | null

  const galaxyRef = useRef<Points>(null)
  const deepRef = useRef<Group>(null)
  const brainRef = useRef<Group>(null)
  const brainMeshRef = useRef<Mesh>(null)
  const starRef = useRef<Mesh>(null)
  const horizonRef = useRef<Mesh>(null)

  const fluctuationMaterials = useMemo(
    () => [world.smallMaterial, world.dustMaterial, world.gasMaterial, world.glowMaterial, world.crowdMaterial],
    [world],
  )
  const sizedMaterials = useMemo(
    () => [...fluctuationMaterials, world.galaxyMaterial, world.flickerMaterial],
    [fluctuationMaterials, world],
  )

  useFrame((state) => {
    const p = getProgress()
    const time = state.clock.elapsedTime
    const remembering = p >= BRAIN.recall && p < BRAIN.cut
    // The camera drifts, except on the way home: the last view must match the
    // first exactly, so the drift stops well before, and damping goes off so no
    // leftover momentum nudges the camera after the glide lands. It also holds
    // dead still on the remembered sky and through the dark after it.
    if (controls) {
      controls.autoRotateSpeed = p >= HOLD_STILL || (p >= BRAIN.recall && p < P.outnumber) ? 0 : 0.25
      controls.enableDamping = p < HOLD_STILL
    }
    const viewport = state.size.height * state.viewport.dpr
    for (const m of sizedMaterials) {
      m.uniforms.uViewportHeight.value = viewport
      m.uniforms.uPixelRatio.value = state.viewport.dpr
    }
    for (const m of fluctuationMaterials) m.uniforms.uProgress.value = p

    // Home galaxy: ages and dies during the fade; is remembered, whole, by the
    // brain; and reassembles for real at the recurrence.
    const g = world.galaxyMaterial.uniforms
    const deep = deepRef.current
    const missing = falter(p)
    g.uReveal.value = 1
    g.uFalter.value = 0
    if (p < P.horizon) {
      const log10Years = log10YearsAt(p)
      g.uLogYears.value = log10Years
      g.uScatter.value = 0
      // Like an eye adapting to the dark, exposure rises as the galaxy fades.
      g.uGain.value = 1 + 5 * smoothstep(9.5, 11.5, log10Years)
      g.uOpacity.value = 1
      const log10A = log10ScaleFactor(log10Years)
      setDeepField(world.deepField, log10A, 1)
      if (deep) deep.visible = log10A < 3
    } else if (remembering) {
      // Today's sky, exactly as it opened, spreading out from the brain.
      const recalled = smoothstep(BRAIN.recall, BRAIN.vivid, p)
      g.uLogYears.value = 0
      g.uScatter.value = 0
      g.uGain.value = 1
      g.uOpacity.value = 1
      g.uReveal.value = recalled
      g.uFalter.value = missing
      setDeepField(world.deepField, 0, smoothstep(0.5, 1, recalled) * (1 - missing))
      if (deep) deep.visible = recalled > 0.5
    } else {
      // Matter starts gathering as the star disperses, so the galaxy takes shape early.
      const k = smoothstep(RECUR.start - 0.01, 0.9, p)
      g.uLogYears.value = 0
      g.uScatter.value = 1 - k
      // Seen from further back, the gathering cloud shines brighter mid-collapse.
      g.uGain.value = 1 + 3 * k * (1 - k)
      g.uOpacity.value = smoothstep(RECUR.start - 0.025, RECUR.start + 0.01, p)
      g.uFalter.value = missing
      // Distant galaxies stream back in from beyond the horizon.
      const back = smoothstep(RECUR.start + 0.015, RECUR.done, p)
      setDeepField(world.deepField, 3 * (1 - back), back * (1 - missing))
      if (deep) deep.visible = p >= RECUR.start + 0.015
    }
    if (galaxyRef.current) galaxyRef.current.visible = p < P.horizon || remembering || p >= RECUR.start - 0.025

    // The brain turns slowly while it exists. As it remembers, it opens onto
    // the sky it remembers; at the cut it is back, dark.
    const fade = remembering ? 1 - smoothstep(BRAIN.recall + 0.004, BRAIN.vivid - 0.004, p) : 1
    const b = world.brainMaterial
    b.uniforms.uProgress.value = p
    b.uniforms.uTime.value = time
    b.uniforms.uFade.value = fade
    if (brainRef.current) {
      brainRef.current.visible = p >= BRAIN.start && p <= BRAIN.end + 0.05
      brainRef.current.rotation.y = world.brainYaw + (p - BRAIN.start) * 2.5
    }
    if (brainMeshRef.current) brainMeshRef.current.visible = p <= BRAIN.end && fade > 0.002
    world.dustMaterial.uniforms.uOpacity.value = p < BRAIN.cut ? 1 : 0.55 * smoothstep(BRAIN.cut + 0.012, BRAIN.cut + 0.03, p)

    // All the others.
    world.othersMaterial.uniforms.uProgress.value = p
    world.othersMaterial.uniforms.uTime.value = time
    world.crowdOfBrains.visible = p >= P.outnumber - 0.02 && p <= P.star + 0.01
    const many = smoothstep(P.outnumber, P.outnumber + 0.07, p)
    world.crowdMaterial.uniforms.uDensity.value = many * many * (1 - smoothstep(P.star - 0.025, P.star + 0.004, p))

    // The star: gas lands on a surface that heats from dull red to white, then swells and thins.
    const s = world.starMaterial.uniforms
    const swell = smoothstep(STAR.fade, STAR.fade + 0.014, p)
    s.uTime.value = time
    s.uHeat.value = smoothstep(STAR.lit - 0.006, STAR.lit + 0.012, p) * (1 - 0.6 * swell)
    s.uOpacity.value = smoothstep(STAR.lit - 0.012, STAR.lit - 0.003, p) * (1 - swell)
    if (starRef.current) {
      starRef.current.visible = s.uOpacity.value > 0.002
      starRef.current.scale.setScalar(1 + 0.5 * swell)
      starRef.current.rotation.y = time * 0.03
    }

    // The horizon glow and its thermal flickers fill the void, but not the
    // remembered sky, and not the moment after it: that is truly black.
    const gap = remembering
      ? 1 - smoothstep(BRAIN.recall, BRAIN.vivid - 0.008, p)
      : smoothstep(BRAIN.cut + 0.014, P.outnumber + 0.012, p) + (p < BRAIN.recall ? 1 : 0)
    const voidness = smoothstep(0.13, 0.18, p) * (1 - smoothstep(0.84, RECUR.done, p)) * Math.min(1, gap)
    world.horizonMaterial.uniforms.uOpacity.value = voidness
    world.horizonMaterial.uniforms.uTime.value = time
    if (horizonRef.current) horizonRef.current.visible = voidness > 0
    world.flickerMaterial.uniforms.uOpacity.value = smoothstep(0.16, 0.19, p) * (1 - smoothstep(0.82, 0.9, p)) * Math.min(1, gap)
    world.flickerMaterial.uniforms.uTime.value = time
  })

  return (
    <>
      <mesh ref={horizonRef} geometry={world.horizon} material={world.horizonMaterial} renderOrder={-10} frustumCulled={false} />
      <group ref={deepRef}>
        <DeepField galaxies={world.web} material={world.deepField} />
      </group>
      {/* Solid things draw before the points, so points in front of them stay visible and points behind are hidden. */}
      <group ref={brainRef} visible={false}>
        <mesh ref={brainMeshRef} geometry={world.brain} material={world.brainMaterial} renderOrder={-5} frustumCulled={false} />
        <points geometry={world.dust} material={world.dustMaterial} frustumCulled={false} />
      </group>
      <primitive object={world.crowdOfBrains} renderOrder={-5} />
      <mesh ref={starRef} geometry={world.starSurface} material={world.starMaterial} renderOrder={-5} visible={false} />
      <points geometry={world.flicker} material={world.flickerMaterial} frustumCulled={false} />
      <points ref={galaxyRef} geometry={world.galaxy} material={world.galaxyMaterial} frustumCulled={false} />
      <points geometry={world.small} material={world.smallMaterial} frustumCulled={false} />
      <points geometry={world.crowd} material={world.crowdMaterial} frustumCulled={false} />
      <points geometry={world.starGas} material={world.gasMaterial} frustumCulled={false} />
      <points geometry={world.starGlow} material={world.glowMaterial} frustumCulled={false} />
      <CinematicEffects />
    </>
  )
}
