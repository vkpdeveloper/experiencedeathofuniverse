import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { SphereGeometry, type Group, type Points, type ShaderMaterial, type Mesh, type Texture } from 'three'
import { CinematicEffects } from '../../engine/CinematicEffects'
import { smoothstep } from '../../engine/mapping'
import { createRng, deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import { makeCosmicWeb } from '../../engine/universe/cosmicWeb'
import { createDeepFieldMaterial, DeepField } from '../../engine/universe/DeepField'
import { useShots, type Shot } from '../../engine/useShots'
import { makeBrain, makeFlickerField, makeHomeGalaxy, makeSmallFluctuations, makeStar } from './clouds'
import {
  createFlickerMaterial,
  createFluctuationMaterial,
  createGalaxyMaterial,
  createHorizonMaterial,
} from './materials'
import { BRAIN, log10ScaleFactor, log10YearsAt, P, RECUR } from './physics'

/** How hard a brain is thinking at (brain-local) progress p. */
const thinking = (p: number) =>
  smoothstep(BRAIN.formed - 0.006, BRAIN.formed + 0.006, p) * (1 - smoothstep(BRAIN.thinkEnd - 0.012, BRAIN.thinkEnd + 0.006, p))

/** From here on the camera holds still, so the homecoming glide lands exactly. */
const HOLD_STILL = 0.9

/** Echo brains replay the main brain's life 2.5 times faster. */
const ECHO_RATE = 2.5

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
  const brainAzimuth = theta + 2
  // Open close over the disc, then pull back to show the galaxies around it.
  const today = at(theta, elevation, 0.02)
  const limits = { minDistance: 0.003, maxDistance: 400 }
  const shots: Shot[] = [
    { at: 0, target: [0, 0, 0], position: today, ...limits },
    { at: 0.03, target: [0, 0, 0], position: at(theta + 0.3, elevation + 0.05, 0.027), ...limits },
    { at: P.fade, target: [0, 0, 0], position: at(theta + 0.5, elevation + 0.1, 0.025), ...limits },
    { at: 0.15, target: [0, 0, 0], position: at(theta + 0.8, elevation, 0.06), ...limits },
    { at: P.horizon, target: [0, 0, 0], position: at(theta + 1.1, 0.25, 0.06), ...limits },
    { at: P.pairs, target: [0, 0, 0], position: at(theta + 1.4, 0.3, 0.03), ...limits },
    { at: P.atoms, target: [0, 0, 0], position: at(theta + 1.7, 0.35, 0.03), ...limits },
    { at: P.brain, target: [0, 0, 0], position: at(brainAzimuth, 0.28, 0.034), ...limits },
    { at: P.outnumber, target: [0, 0, 0], position: at(brainAzimuth + 0.3, 0.35, 0.06), ...limits },
    { at: P.star, target: [0, 0, 0], position: at(brainAzimuth + 0.8, 0.2, 0.05), ...limits },
    // Stand back to watch the scattered matter fall together, then move in.
    { at: P.recurrence, target: [0, 0, 0], position: at(theta - 0.6, elevation + 0.15, 0.085), ...limits },
    { at: 0.84, target: [0, 0, 0], position: at(theta - 0.4, elevation + 0.15, 0.024), ...limits },
    // Back to the exact opening view.
    { at: P.home, target: [0, 0, 0], position: today, ...limits },
  ]

  const echoes = Array.from({ length: 12 }, (_, i) => {
    const material = createFluctuationMaterial()
    material.uniforms.uBase.value = BRAIN.start
    material.uniforms.uStart.value = P.outnumber - 0.012 + i * 0.0068 + rng.range(0, 0.003)
    material.uniforms.uRate.value = ECHO_RATE
    const [dx, dy, dz] = rng.direction()
    const r = rng.range(0.012, 0.032)
    // A flat crowd on wide screens; a tall, narrow one on portrait screens.
    const [side, up] = aspect < 1 ? [0.45, 1.1] : [1, 0.4]
    return {
      material,
      position: [dx * r * side, dy * r * up, dz * r * side] as [number, number, number],
      rotation: [rng.range(-0.4, 0.4), rng.range(0, Math.PI * 2), rng.range(-0.3, 0.3)] as [number, number, number],
      scale: rng.range(0.7, 1.1),
    }
  })

  const memory = createGalaxyMaterial()
  memory.uniforms.uSizeScale.value = 0.5
  const deepField = createDeepFieldMaterial(seed)
  deepField.uniforms.uSizeScale.value = 2

  return {
    shots,
    brainYaw: -brainAzimuth - 0.25,
    galaxy: makeHomeGalaxy(seed),
    galaxyMaterial: createGalaxyMaterial(),
    memory,
    web: makeCosmicWeb(seed),
    deepField,
    small: makeSmallFluctuations(seed),
    smallMaterial: createFluctuationMaterial(),
    brain: makeBrain(seed),
    brainMaterial: createFluctuationMaterial(),
    echoes,
    star: makeStar(seed),
    starMaterial: createFluctuationMaterial(),
    flicker: makeFlickerField(seed),
    flickerMaterial: createFlickerMaterial(),
    horizon: new SphereGeometry(1e4, 32, 16),
    horizonMaterial: createHorizonMaterial(),
  }
}

type World = ReturnType<typeof buildWorld>

function disposeWorld(w: World) {
  for (const g of [w.galaxy, w.small, w.brain, w.star, w.flicker, w.horizon]) g.dispose()
  const materials: ShaderMaterial[] = [
    w.galaxyMaterial,
    w.memory,
    w.deepField,
    w.smallMaterial,
    w.brainMaterial,
    w.starMaterial,
    w.flickerMaterial,
    w.horizonMaterial,
    ...w.echoes.map((e) => e.material),
  ]
  for (const m of materials) m.dispose()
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
  const echoRefs = useRef<(Group | null)[]>([])
  const memoryRef = useRef<Group>(null)
  const horizonRef = useRef<Mesh>(null)

  const fluctuationMaterials = useMemo(
    () => [world.smallMaterial, world.brainMaterial, world.starMaterial, ...world.echoes.map((e) => e.material)],
    [world],
  )
  const sizedMaterials = useMemo(
    () => [...fluctuationMaterials, world.galaxyMaterial, world.memory, world.flickerMaterial],
    [fluctuationMaterials, world],
  )

  useFrame((state) => {
    const p = getProgress()
    const time = state.clock.elapsedTime
    // The camera drifts, except on the way home: the last view must match the
    // first exactly, so the drift stops well before, and damping goes off so no
    // leftover momentum nudges the camera after the glide lands.
    if (controls) {
      controls.autoRotateSpeed = p >= HOLD_STILL ? 0 : 0.25
      controls.enableDamping = p < HOLD_STILL
    }
    const viewport = state.size.height * state.viewport.dpr
    for (const m of sizedMaterials) {
      m.uniforms.uViewportHeight.value = viewport
      m.uniforms.uPixelRatio.value = state.viewport.dpr
    }
    for (const m of fluctuationMaterials) {
      m.uniforms.uProgress.value = p
      m.uniforms.uTime.value = time
    }

    // Home galaxy: ages and dies during the fade; reassembles at the recurrence.
    const g = world.galaxyMaterial.uniforms
    const deep = deepRef.current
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
    } else {
      // Matter starts gathering as the star disperses, so the galaxy takes shape early.
      const k = smoothstep(RECUR.start - 0.01, 0.9, p)
      g.uLogYears.value = 0
      g.uScatter.value = 1 - k
      // Seen from further back, the gathering cloud shines brighter mid-collapse.
      g.uGain.value = 1 + 3 * k * (1 - k)
      g.uOpacity.value = smoothstep(RECUR.start - 0.025, RECUR.start + 0.01, p)
      // Distant galaxies stream back in from beyond the horizon.
      const back = smoothstep(RECUR.start + 0.015, RECUR.done, p)
      setDeepField(world.deepField, 3 * (1 - back), back)
      if (deep) deep.visible = p >= RECUR.start + 0.015
    }
    if (galaxyRef.current) galaxyRef.current.visible = p < P.horizon || p >= RECUR.start - 0.025

    // The brain turns slowly while it exists, and remembers a galaxy it never saw.
    const think = thinking(p)
    world.brainMaterial.uniforms.uThink.value = think
    if (brainRef.current) {
      brainRef.current.visible = p >= BRAIN.start && p <= BRAIN.end
      brainRef.current.rotation.y = world.brainYaw + (p - BRAIN.start) * 4
    }
    world.memory.uniforms.uOpacity.value = think * 1.4
    if (memoryRef.current) {
      memoryRef.current.visible = think > 0.001
      memoryRef.current.rotation.y = (p - BRAIN.start) * 2
    }
    world.echoes.forEach((echo, i) => {
      const u = echo.material.uniforms
      const local = u.uBase.value + (p - u.uStart.value) * ECHO_RATE
      const alive = local >= BRAIN.start && local <= BRAIN.end
      u.uThink.value = thinking(local)
      u.uOpacity.value = alive ? 0.8 : 0
      const group = echoRefs.current[i]
      if (group) group.visible = alive
    })

    // The horizon glow and its thermal flickers fill the void.
    const voidness = smoothstep(0.13, 0.18, p) * (1 - smoothstep(0.84, RECUR.done, p))
    world.horizonMaterial.uniforms.uOpacity.value = voidness
    world.horizonMaterial.uniforms.uTime.value = time
    if (horizonRef.current) horizonRef.current.visible = voidness > 0
    world.flickerMaterial.uniforms.uOpacity.value = smoothstep(0.16, 0.19, p) * (1 - smoothstep(0.82, 0.9, p))
    world.flickerMaterial.uniforms.uTime.value = time
  })

  return (
    <>
      <mesh ref={horizonRef} geometry={world.horizon} material={world.horizonMaterial} renderOrder={-10} frustumCulled={false} />
      <points geometry={world.flicker} material={world.flickerMaterial} frustumCulled={false} />
      <group ref={deepRef}>
        <DeepField galaxies={world.web} material={world.deepField} />
      </group>
      <points ref={galaxyRef} geometry={world.galaxy} material={world.galaxyMaterial} frustumCulled={false} />
      <points geometry={world.small} material={world.smallMaterial} frustumCulled={false} />
      <group ref={brainRef} visible={false}>
        <points geometry={world.brain} material={world.brainMaterial} frustumCulled={false} />
        {/* Tilted so the remembered galaxy faces the side view; the inner group spins it about its own axis. */}
        <group scale={0.5} rotation={[0.35, 0, 1.2]}>
          <group ref={memoryRef} visible={false}>
            <points geometry={world.galaxy} material={world.memory} frustumCulled={false} />
          </group>
        </group>
      </group>
      {world.echoes.map((echo, i) => (
        <group
          key={i}
          ref={(g) => {
            echoRefs.current[i] = g
          }}
          position={echo.position}
          rotation={echo.rotation}
          scale={echo.scale}
          visible={false}
        >
          <points geometry={world.brain} material={echo.material} frustumCulled={false} />
        </group>
      ))}
      <points geometry={world.star} material={world.starMaterial} frustumCulled={false} />
      <CinematicEffects />
    </>
  )
}
