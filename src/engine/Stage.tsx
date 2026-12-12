import { FlightCamera } from './FlightCamera'
import { OrbitControls } from '@react-three/drei'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { useEffect, type ReactNode } from 'react'
import { useTimeline } from './timeline'

/** Advances the timeline while playing. Runs before scene code each frame. */
function Clock() {
  useFrame((_, dt) => {
    const s = useTimeline.getState()
    if (!s.playing) return
    const next = Math.min(1, s.progress + (Math.min(dt, 0.1) * s.speed) / s.duration)
    s.setProgress(next)
    if (next >= 1) s.pause()
  }, -100)
  return null
}

/** While paused the canvas renders on demand; scrubbing must still redraw. */
function RedrawOnScrub() {
  const invalidate = useThree((s) => s.invalidate)
  useEffect(() => useTimeline.subscribe(() => invalidate()), [invalidate])
  return null
}

/**
 * The shared 3D canvas. Logarithmic depth lets one scene span atoms to
 * gigaparsecs. Orbit controls are the default controls: drag to look around,
 * scroll or pinch to zoom. While playing, the camera slowly drifts around its
 * target so the view is never still; a scene can change or stop that with
 * `useThree((s) => s.controls)` and `autoRotateSpeed` (e.g. 0 to freeze).
 */
export function Stage({
  children,
  interactive = true,
  flying = false,
}: {
  children: ReactNode
  interactive?: boolean
  flying?: boolean
}) {
  const playing = useTimeline((s) => s.playing)
  return (
    <Canvas
      className="!fixed inset-0"
      frameloop={playing || !interactive ? 'always' : 'demand'}
      dpr={[1, 1.6]}
      camera={{ fov: 55, near: 1e-6, far: 1e9, position: [0, 0, 10] }}
      gl={{ antialias: false, logarithmicDepthBuffer: true, powerPreference: 'high-performance' }}
      onCreated={({ gl }) => gl.setClearColor('#000000')}
    >
      <Clock />
      <RedrawOnScrub />
      {interactive && (
        <OrbitControls
          makeDefault
          enableDamping
          dampingFactor={0.08}
          zoomSpeed={0.7}
          rotateSpeed={0.5}
          enablePan={false}
          enabled={!flying}
          autoRotate={playing && !flying}
          autoRotateSpeed={0.25}
        />
      )}
      {children}
      {flying && <FlightCamera directed={interactive} />}
    </Canvas>
  )
}
