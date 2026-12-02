import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, type Group, Quaternion, ShaderMaterial, Vector3 } from 'three'
import { BlackHole } from './BlackHole'

// Where things sit in the intro (world units, camera at z = 10 on desktop).
// The hole is far behind her and enormous, like an ultramassive quasar.
const HOLE = new Vector3(0, 6.5, -22)
const SHADOW = 4
// The disk is seen nearly edge-on (camera ~2.5° above its plane) and rolled
// a little, like the classic Interstellar shot.
const TILT = Math.atan2(6.5, 32) + 0.045
const ROLL = -0.06
const Z = new Vector3(0, 0, 1)
const DISK_NORMAL = new Vector3(0, Math.cos(TILT), Math.sin(TILT)).applyAxisAngle(Z, ROLL)
const DISK_X = new Vector3(1, 0, 0).applyAxisAngle(Z, ROLL)
const DISK_Z = new Vector3().crossVectors(DISK_X, DISK_NORMAL)
const HOME = new Vector3(-0.45, -1.0, 4.6)
const RS = SHADOW / (Math.sqrt(27) / 2)

// Light stripped off the guide, spiralling down into the disk.
const streamVertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  uniform float uTime;
  uniform vec3 uFrom;
  uniform vec3 uTo;
  uniform vec3 uAxisX;
  uniform vec3 uAxisZ;
  uniform float uPixelRatio;
  attribute vec3 seed;
  varying float vFade;
  void main() {
    float k = fract(seed.x + uTime * 0.18);
    float ang = 4.4 - k * 6.0 + seed.y * 0.4;
    float orbit = mix(14.0, 3.2, k) * ${RS.toFixed(4)};
    vec3 onDisk = uTo + (uAxisX * cos(ang) + uAxisZ * sin(ang)) * orbit;
    vec3 p = mix(uFrom, onDisk, smoothstep(0.0, 0.6, k));
    p += (seed - 0.5) * 0.16 * (1.0 - k);
    vFade = smoothstep(0.0, 0.08, k) * (1.0 - smoothstep(0.7, 1.0, k));
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = (40.0 + seed.z * 60.0) * uPixelRatio / -mv.z;
    gl_Position = projectionMatrix * mv;
    #include <logdepthbuf_vertex>
  }
`

const streamFragment = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  uniform vec3 uColor;
  uniform float uAmount;
  varying float vFade;
  void main() {
    #include <logdepthbuf_fragment>
    float d = length(gl_PointCoord - 0.5);
    gl_FragColor = vec4(uColor * exp(-d * d * 20.0) * vFade * uAmount, 1.0);
  }
`

/**
 * Pulls the camera back on narrow (phone) screens so she and the hole both
 * fit: keeps at least ~2.3 units of width either side of her.
 */
function FitCamera() {
  const camera = useThree((s) => s.camera)
  const aspect = useThree((s) => s.size.width / s.size.height)
  useEffect(() => {
    const halfFov = Math.tan(((55 / 2) * Math.PI) / 180)
    camera.position.set(0, 0, HOME.z + Math.max(5.4, 2.3 / (halfFov * aspect)))
  }, [camera, aspect])
  return null
}

/** Seconds from her last word to gone. */
const FALL_SECONDS = 2.4

/** Points whose positions are computed on the GPU from a random seed each. */
function seededPoints(count: number) {
  const seeds = new Float32Array(count * 3)
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random()
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3))
  geometry.setAttribute('seed', new BufferAttribute(seeds, 3))
  return geometry
}

/** Path fraction where she reaches the edge of the shadow. */
const HORIZON = 1 - SHADOW / HOLE.distanceTo(HOME)

/**
 * The intro's black hole and the guide being slowly pulled into it:
 * stretched toward it (tidal force), losing a stream of light to its disk,
 * and at the end swallowed.
 */
export function Devour({
  pull,
  falling,
  onGone,
  children,
}: {
  /** 0..1 through the conversation: she is pulled in a little more each line. */
  pull: number
  /** Set once she stops talking: she falls the rest of the way. */
  falling: boolean
  onGone: () => void
  children: ReactNode
}) {
  const latest = useRef({ pull, falling, onGone })
  latest.current = { pull, falling, onGone }
  const eased = useRef(0)
  const plungeRef = useRef(0)
  const body = useRef<Group>(null)
  const stretch = useRef<Group>(null)
  const unrotate = useRef<Group>(null)
  const flare = useMemo(() => ({ value: 0 }), [])
  const stream = useMemo(() => {
    return new ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uFrom: { value: new Vector3() },
        uTo: { value: HOLE },
        uAxisX: { value: DISK_X },
        uAxisZ: { value: DISK_Z },
        uPixelRatio: { value: 1 },
        uColor: { value: [0.5, 0.9, 2.2] },
        uAmount: { value: 0 },
      },
      vertexShader: streamVertex,
      fragmentShader: streamFragment,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    })
  }, [])
  const streamGeometry = useMemo(() => seededPoints(1400), [])
  const scratch = useMemo(
    () => ({ dir: new Vector3(), pos: new Vector3(), view: new Vector3(), q: new Quaternion(), up: new Vector3(0, 1, 0) }),
    [],
  )

  useFrame((state, dt) => {
    const now = latest.current
    // Ease toward the conversation's progress so each line's pull glides in.
    eased.current += (now.pull - eased.current) * Math.min(1, dt * 1.2)
    const pull = eased.current
    if (now.falling && plungeRef.current < 1) {
      plungeRef.current = Math.min(1, plungeRef.current + Math.min(dt, 0.1) / FALL_SECONDS)
      if (plungeRef.current === 1) now.onGone()
    }
    const plunge = plungeRef.current
    stream.uniforms.uTime.value = state.clock.elapsedTime
    stream.uniforms.uPixelRatio.value = state.gl.getPixelRatio()

    // While she talks she drifts in, slowly then faster. When she stops,
    // she falls the rest of the way (free fall: faster and faster).
    const talked = 0.42 * pull ** 1.8
    const s = talked + (1 - talked) * plunge ** 2.2
    // The disk flares as it swallows her.
    flare.value = Math.exp(-(((s - HORIZON) / 0.05) ** 2)) * 0.8

    const pos = scratch.pos.copy(HOME).lerp(HOLE, s)
    pos.x += Math.sin(s * Math.PI) * 1.6
    body.current?.position.copy(pos)

    // Tidal stretch, growing steeply as she nears the hole (tides go as
    // 1/r³): long toward it, thin across. Past the horizon she thins to a
    // thread and is gone. The axis is the hole's direction as seen on
    // screen, so the stretch reads even though she falls away from us.
    const near = s / HORIZON
    const gone = Math.min(1, Math.max(0, (s - HORIZON + 0.05) / (1 - HORIZON + 0.05)))
    const along = (1 + 0.25 * near + 4 * near ** 6) * (1 - gone * 0.6)
    const across = (1 / Math.sqrt(along)) * (1 - gone) ** 1.5
    scratch.view.copy(pos).sub(state.camera.position).normalize()
    scratch.dir.copy(HOLE).sub(pos).normalize()
    scratch.dir.addScaledVector(scratch.view, -scratch.dir.dot(scratch.view)).normalize()
    scratch.q.setFromUnitVectors(scratch.up, scratch.dir)
    stretch.current?.quaternion.copy(scratch.q)
    stretch.current?.scale.set(across, along, across)
    unrotate.current?.quaternion.copy(scratch.q).invert()

    stream.uniforms.uFrom.value.copy(pos).addScaledVector(scratch.dir, 0.7 * along)
    stream.uniforms.uAmount.value = Math.min(1, 0.2 + pull * 0.8) * (1 - Math.min(1, near))
  })

  return (
    <>
      <FitCamera />
      <BlackHole at={HOLE} shadow={SHADOW} normal={DISK_NORMAL} axis={DISK_X} flare={flare} />
      <points geometry={streamGeometry} material={stream} frustumCulled={false} />
      <group ref={body}>
        <group ref={stretch}>
          <group ref={unrotate}>
            <group scale={0.95}>{children}</group>
          </group>
        </group>
      </group>
    </>
  )
}
