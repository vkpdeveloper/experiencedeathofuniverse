import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  type Data3DTexture,
  type Group,
  type Mesh,
  PlaneGeometry,
  type Points,
  SphereGeometry,
  Vector3,
} from 'three'
import { createRng, deriveSeed } from '../../engine/random'
import { getProgress } from '../../engine/timeline'
import { emberColor } from './physics'
import {
  type BodyKind,
  createBodyMaterial,
  createBurstMaterial,
  createFlashMaterial,
  createGlowMaterial,
  createShedMaterial,
} from './shaders'

/** What a body looks like at one moment. Filled in by a pure function of progress. */
export type BodyState = {
  /** Display radius in scene units; 0 once the body is gone. */
  radius: number
  /** Colour temperature of the ember, in units of EMBER_K. */
  heat: number
  /** Brightness of the curvature glow. */
  glow: number
  /** Fraction of the particle stream shown (0..1). */
  shed: number
  /** 0..1 while the final burst plays, otherwise outside that range. */
  burst: number
  /** How far the body has cracked open (0..1). */
  stress: number
  /** Ordinary heat glow (linear RGB times brightness), for the young white dwarf. */
  thermal: Color
}

type Props = {
  kind: BodyKind
  seed: number
  position: [number, number, number]
  /** Shared noise texture for the glow's wisps. */
  noise: Data3DTexture
  /** Writes the state at progress p into `s`. Must be pure in p. */
  frame: (p: number, s: BodyState) => void
  keyDir?: [number, number, number]
  keyLight?: number
  /** Glow profile around the outline, in body radii (see createGlowMaterial). `thermal` scales a hot star's own halo. */
  glowProfile?: { core: number; falloff: number; haze: number; edge?: number; edgeWidth?: number; wisps?: number; flow?: number; thermal?: number }
  shed?: { count: number; inward?: number; spawn?: number; reach?: number; rate?: number; ease?: number; size?: number; brightness?: number }
  burstStyle?: { count: number; reach: number; color: [number, number, number]; brightness: number; flash: number; ring: number; size: number }
  /** Faces the body's +z towards this point (the helmet visor). */
  faceTowards?: [number, number, number]
  /** Light from a glowing neighbour: direction and colour written each frame. */
  backLight?: (p: number, dir: Vector3, color: Color) => void
  /** Extra meshes that share the body's scale (unit-radius space). */
  children?: ReactNode
}

const QUAD = new PlaneGeometry(1, 1)
const UNIT_SPHERE = new SphereGeometry(1, 96, 64)

function useShedGeometry(seed: number, count: number, inward: number) {
  return useMemo(() => {
    const rng = createRng(deriveSeed(seed, 'shed'))
    const dirs = new Float32Array(count * 3)
    const seeds = new Float32Array(count)
    const inwards = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      dirs.set(rng.direction(), i * 3)
      seeds[i] = rng.next()
      inwards[i] = rng.next() < inward ? 1 : 0
    }
    const g = new BufferGeometry()
    // `position` is unused by the shader but three needs it for the draw count.
    g.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3))
    g.setAttribute('dir', new BufferAttribute(dirs, 3))
    g.setAttribute('seed', new BufferAttribute(seeds, 1))
    g.setAttribute('inward', new BufferAttribute(inwards, 1))
    return g
  }, [seed, count, inward])
}

function useBurstGeometry(seed: number, count: number) {
  return useMemo(() => {
    const rng = createRng(deriveSeed(seed, 'burst'))
    const dirs = new Float32Array(count * 3)
    const speeds = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      dirs.set(rng.direction(), i * 3)
      speeds[i] = 0.25 + 0.75 * rng.next() ** 0.6
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3))
    g.setAttribute('dir', new BufferAttribute(dirs, 3))
    g.setAttribute('speed', new BufferAttribute(speeds, 1))
    return g
  }, [seed, count])
}

/**
 * One evaporating object: its surface, the glow hugging it, a stream of
 * created particles leaving it, and the burst at its end.
 */
export function Body({
  kind,
  seed,
  position,
  noise,
  frame,
  keyDir = [0.5, 0.6, 0.6],
  keyLight = 0.3,
  glowProfile = { core: 0.55, falloff: 0.25, haze: 0.1 },
  shed = { count: 2500 },
  burstStyle,
  faceTowards,
  backLight,
  children,
}: Props) {
  const surface = useMemo(() => createBodyMaterial(kind, seed), [kind, seed])
  const glow = useMemo(() => createGlowMaterial(noise), [noise])
  const flash = useMemo(() => createFlashMaterial(), [])
  const shedMat = useMemo(() => createShedMaterial(), [])
  const burstMat = useMemo(() => createBurstMaterial(), [])
  const shedGeo = useShedGeometry(seed, shed.count, shed.inward ?? 0)
  const burstGeo = useBurstGeometry(seed, burstStyle?.count ?? 1)

  const root = useRef<Group>(null)
  const scaled = useRef<Group>(null)
  const glowMesh = useRef<Mesh>(null)
  const flashMesh = useRef<Mesh>(null)
  const shedPoints = useRef<Points>(null)
  const burstPoints = useRef<Points>(null)
  const state = useMemo<BodyState>(
    () => ({ radius: 1, heat: 1, glow: 0, shed: 0, burst: -1, stress: 0, thermal: new Color(0, 0, 0) }),
    [],
  )
  const ember = useMemo(() => new Color(), [])
  const centre = useMemo(() => new Vector3(...position), [position])

  useEffect(() => {
    surface.uniforms.uKeyDir.value.set(...keyDir).normalize()
    surface.uniforms.uKey.value = keyLight
  }, [surface, keyDir, keyLight])

  useEffect(() => {
    const u = glow.uniforms
    u.uCore.value = glowProfile.core
    u.uFalloff.value = glowProfile.falloff
    u.uHaze.value = glowProfile.haze
    u.uEdge.value = glowProfile.edge ?? 0
    u.uEdgeWidth.value = glowProfile.edgeWidth ?? 0.015
    u.uWisps.value = glowProfile.wisps ?? 0.6
    u.uFlow.value = glowProfile.flow ?? 0.05
    u.uExtent.value = 5
    const s = shedMat.uniforms
    s.uSpawn.value = shed.spawn ?? 1.02
    s.uReach.value = shed.reach ?? 2.5
    s.uRate.value = shed.rate ?? 0.07
    s.uEase.value = shed.ease ?? 1.3
    s.uShadow.value = kind === 'black-hole' ? 1 : 0
    s.uSize.value = shed.size ?? 0.025
    if (burstStyle) {
      burstMat.uniforms.uReach.value = burstStyle.reach
      burstMat.uniforms.uSize.value = burstStyle.size
      burstMat.uniforms.uColor.value.setRGB(...burstStyle.color)
      burstMat.uniforms.uBrightness.value = burstStyle.brightness
      flash.uniforms.uColor.value.setRGB(...burstStyle.color)
      flash.uniforms.uReach.value = burstStyle.reach
      flash.uniforms.uFlash.value = burstStyle.flash
      flash.uniforms.uRing.value = burstStyle.ring
    }
  }, [kind, glow, flash, shedMat, burstMat, glowProfile, shed, burstStyle])

  useEffect(() => {
    if (faceTowards && root.current) root.current.lookAt(...faceTowards)
  }, [faceTowards])

  useEffect(
    () => () => {
      for (const m of [surface, glow, flash, shedMat, burstMat]) m.dispose()
      shedGeo.dispose()
      burstGeo.dispose()
    },
    [surface, glow, flash, shedMat, burstMat, shedGeo, burstGeo],
  )

  useFrame((three) => {
    const p = getProgress()
    frame(p, state)
    const alive = state.radius > 0
    const viewport = three.size.height * three.viewport.dpr

    if (scaled.current) {
      scaled.current.visible = alive
      scaled.current.scale.setScalar(Math.max(state.radius, 1e-6))
    }
    emberColor(state.heat, ember, state.glow)
    surface.uniforms.uEmber.value.copy(ember)
    surface.uniforms.uThermal.value.copy(state.thermal)
    surface.uniforms.uStress.value = state.stress
    if (backLight) backLight(p, surface.uniforms.uBackDir.value, surface.uniforms.uBack.value)

    // The glow is ember light plus, for a hot white dwarf, its own heat glow.
    if (glowMesh.current) glowMesh.current.visible = alive
    glow.uniforms.uRadius.value = state.radius
    // A sphere's outline is a little wider than its radius when seen close up.
    const ratio = Math.min(state.radius / three.camera.position.distanceTo(centre), 0.95)
    glow.uniforms.uLimb.value = 1 / Math.sqrt(1 - ratio * ratio)
    glow.uniforms.uTime.value = three.clock.elapsedTime
    const halo = glowProfile.thermal ?? 1
    glow.uniforms.uColor.value.setRGB(
      ember.r + state.thermal.r * halo,
      ember.g + state.thermal.g * halo,
      ember.b + state.thermal.b * halo,
    )

    if (shedPoints.current) shedPoints.current.visible = alive && state.shed > 0 && state.glow > 0
    shedMat.uniforms.uTime.value = three.clock.elapsedTime
    shedMat.uniforms.uRadius.value = state.radius
    shedMat.uniforms.uDensity.value = state.shed
    shedMat.uniforms.uColor.value.copy(ember).multiplyScalar(shed.brightness ?? 1.6)
    shedMat.uniforms.uViewportHeight.value = viewport
    shedMat.uniforms.uPixelRatio.value = three.viewport.dpr

    const bursting = burstStyle !== undefined && state.burst >= 0 && state.burst <= 1
    if (burstPoints.current) burstPoints.current.visible = bursting
    if (flashMesh.current) flashMesh.current.visible = bursting
    if (bursting) {
      const age = state.burst
      burstMat.uniforms.uAge.value = age
      burstMat.uniforms.uViewportHeight.value = viewport
      burstMat.uniforms.uPixelRatio.value = three.viewport.dpr
      flash.uniforms.uAge.value = age
    }
  })

  return (
    <group ref={root} position={position}>
      <group ref={scaled}>
        <mesh geometry={UNIT_SPHERE} material={surface} />
        {children}
      </group>
      <mesh ref={glowMesh} geometry={QUAD} material={glow} frustumCulled={false} />
      <points ref={shedPoints} geometry={shedGeo} material={shedMat} frustumCulled={false} />
      {burstStyle && (
        <>
          <points ref={burstPoints} geometry={burstGeo} material={burstMat} frustumCulled={false} visible={false} />
          <mesh ref={flashMesh} geometry={QUAD} material={flash} frustumCulled={false} visible={false} />
        </>
      )}
    </group>
  )
}
