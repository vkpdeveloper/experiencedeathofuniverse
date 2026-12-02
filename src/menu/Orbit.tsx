import { useFrame, type ThreeEvent } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { type Mesh, PlaneGeometry, SRGBColorSpace, TextureLoader, Vector3, VideoTexture } from 'three'
import { BlackHole } from '../intro/BlackHole'
import { scenarios } from '../scenarios'
import { createOrbMaterial, DISC } from './orbMaterial'

/** Where the ring is turned to, in endings: `target` is wanted, `value` is shown. */
export type Spin = { target: number; value: number }

const COUNT = scenarios.length
const STEP = (Math.PI * 2) / COUNT
const RING = 4.2
const ORB = 0.62
const HALF_FOV = Math.tan(((55 / 2) * Math.PI) / 180)

const HOLE = new Vector3(0, 0, 0)
// The disk lies in the ring's plane, rolled a touch so it is not dead level.
const DISK_NORMAL = new Vector3(0, 1, 0).applyAxisAngle(new Vector3(0, 0, 1), 0.07)
const DISK_AXIS = new Vector3(1, 0, 0).applyAxisAngle(new Vector3(0, 0, 1), 0.07)
const FLARE = { value: 0 }
// Small enough that the whole disk (about 7 shadow radii) sits inside the ring.
const SHADOW = 0.52

/**
 * The twelve endings circle the black hole as small glass worlds. The one
 * at the front is the pick: it swings out toward the camera, grows, and
 * plays its preview video. The others show a still, so only one video ever
 * decodes at a time.
 */
export function Orbit({ spin, index, onPick }: { spin: Spin; index: number; onPick: (i: number) => void }) {
  const orbs = useRef<(Mesh | null)[]>([])
  const geometry = useMemo(() => new PlaneGeometry(2, 2), [])

  const stills = useMemo(() => {
    const loader = new TextureLoader()
    return scenarios.map((s) => {
      const texture = loader.load(`/previews/${s.id}.jpg`)
      texture.colorSpace = SRGBColorSpace
      return texture
    })
  }, [])
  const materials = useMemo(() => stills.map(createOrbMaterial), [stills])

  const live = useMemo(() => {
    const video = document.createElement('video')
    video.muted = true
    video.loop = true
    video.playsInline = true
    const texture = new VideoTexture(video)
    texture.colorSpace = SRGBColorSpace
    // `index` is the ending the video is showing, or -1 while it loads.
    return { video, texture, index: -1 }
  }, [])

  // Load the pick's video once the ring settles on it, not for every
  // ending that spins past.
  useEffect(() => {
    const { video } = live
    const id = window.setTimeout(() => {
      video.src = `/previews/${scenarios[index].id}.mp4`
      video.onplaying = () => {
        live.index = index
      }
      void video.play().catch(() => {})
    }, 350)
    return () => {
      window.clearTimeout(id)
      video.onplaying = null
      video.pause()
      live.index = -1
    }
  }, [index, live])

  useEffect(
    () => () => {
      live.video.removeAttribute('src')
      live.video.load()
      live.texture.dispose()
      geometry.dispose()
      for (const t of stills) t.dispose()
      for (const m of materials) m.dispose()
    },
    [live, geometry, stills, materials],
  )

  useFrame((state, dt) => {
    const t = state.clock.elapsedTime
    const { camera, size } = state
    const aspect = size.width / size.height
    const portrait = aspect < 1

    // Far enough back that the whole ring fits the width, and higher up on
    // tall screens so the ring opens into the extra height.
    const distance = Math.max(12.5, (RING + 1.1) / (HALF_FOV * aspect))
    const rise = portrait ? 0.82 : 0.42
    camera.position.set(Math.sin(t * 0.11) * 0.5, distance * Math.sin(rise), distance * Math.cos(rise))
    camera.lookAt(0, portrait ? -4.6 : -3.1, 0)

    spin.value += (spin.target - spin.value) * (1 - Math.exp(-Math.min(dt, 0.1) * 6))

    for (let i = 0; i < COUNT; i++) {
      const orb = orbs.current[i]
      if (!orb) continue
      // Signed distance from the front, in endings, wrapped to -6..6.
      const away = ((((i - spin.value + COUNT / 2) % COUNT) + COUNT) % COUNT) - COUNT / 2
      const near = Math.max(0, 1 - Math.abs(away))
      const focus = near * near * (3 - 2 * near)
      const angle = away * STEP
      const radius = RING + 1.5 * focus
      orb.position.set(
        radius * Math.sin(angle),
        -0.25 * focus + 0.08 * Math.sin(t * 0.7 + i * 1.9),
        radius * Math.cos(angle),
      )
      orb.quaternion.copy(camera.quaternion)
      orb.scale.setScalar((ORB / DISC) * (1 + 1.1 * focus))
      // The hole's quad does not write depth, so orbs on its far side are
      // drawn before it; the shadow and disk then cover them.
      orb.renderOrder = orb.position.z < 0 ? -2 : 0

      const uniforms = materials[i].uniforms
      const playing = live.index === i
      uniforms.uFocus.value = focus
      uniforms.uMap.value = playing ? live.texture : stills[i]
      uniforms.uVideo.value = playing ? 1 : 0
    }
  })

  const setCursor = (cursor: string) => {
    document.body.style.cursor = cursor
  }
  useEffect(() => () => setCursor(''), [])

  return (
    <>
      <BlackHole at={HOLE} shadow={SHADOW} normal={DISK_NORMAL} axis={DISK_AXIS} flare={FLARE} />
      {scenarios.map((s, i) => (
        <mesh
          key={s.id}
          ref={(mesh) => {
            orbs.current[i] = mesh
          }}
          geometry={geometry}
          material={materials[i]}
          onClick={(e: ThreeEvent<MouseEvent>) => {
            e.stopPropagation()
            // A drag that happens to end on an orb is not a pick.
            if (e.delta < 8) onPick(i)
          }}
          onPointerOver={() => setCursor('pointer')}
          onPointerOut={() => setCursor('')}
        />
      ))}
    </>
  )
}
