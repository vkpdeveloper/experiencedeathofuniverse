import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, type Group, Quaternion, ShaderMaterial, Vector3 } from 'three'
import { clamp, lerp, smoothstep } from '../engine/mapping'
import { BlackHole } from './BlackHole'
import { Star, type StarLook } from './Star'
import { act, DIVE_AT, DURATION, FALL_AT, fallAt, HORIZON_AT, STARTS, talkAt } from './story'

// Where things sit (world units). The hole is far behind her and enormous.
const HOLE = new Vector3(0, 6.5, -22)
const SHADOW = 4
const RS = SHADOW / (Math.sqrt(27) / 2)
// The disk is seen nearly edge-on and rolled a little.
const TILT = Math.atan2(6.5, 32) + 0.045
const ROLL = -0.06
const Z = new Vector3(0, 0, 1)
const DISK_NORMAL = new Vector3(0, Math.cos(TILT), Math.sin(TILT)).applyAxisAngle(Z, ROLL)
const DISK_X = new Vector3(1, 0, 0).applyAxisAngle(Z, ROLL)
const DISK_Z = new Vector3().crossVectors(DISK_X, DISK_NORMAL)

/** Where she starts. Her path runs from here to the hole's centre. */
const HOME = new Vector3(-0.3, -1, 4.6)
/** How far along it she has drifted by her last word. */
const DRIFT = 0.42
/** Path fraction where she reaches the edge of the shadow. */
const HORIZON = 1 - SHADOW / HOLE.distanceTo(HOME)

function pathAt(s: number, out: Vector3) {
  out.copy(HOME).lerp(HOLE, s)
  out.x += Math.sin(s * Math.PI) * 0.7
  return out
}

// Gas pulled off her tip, arcing over and spiralling down into the disk.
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
  varying float vAlong;
  void main() {
    float k = fract(seed.x + uTime * 0.16);
    float ang = 4.4 - k * 6.0 + seed.y * 0.3;
    float orbit = mix(14.0, 3.2, k) * ${RS.toFixed(4)};
    vec3 onDisk = uTo + (uAxisX * cos(ang) + uAxisZ * sin(ang)) * orbit;
    vec3 p = mix(uFrom, onDisk, smoothstep(0.0, 0.6, k));
    p += (seed - 0.5) * (0.06 + 0.8 * k);
    vFade = smoothstep(0.0, 0.03, k) * (1.0 - smoothstep(0.45, 0.78, k));
    vAlong = k;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = max(2.0, (26.0 + seed.z * 34.0) / -mv.z) * uPixelRatio;
    gl_Position = projectionMatrix * mv;
    #include <logdepthbuf_vertex>
  }
`

const streamFragment = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  uniform float uAmount;
  varying float vFade;
  varying float vAlong;
  void main() {
    #include <logdepthbuf_fragment>
    float d = length(gl_PointCoord - 0.5);
    // Her orange, heating to the disk's cream as it falls.
    vec3 color = mix(vec3(1.0, 0.3, 0.06), vec3(0.8, 0.6, 0.4), smoothstep(0.1, 0.6, vAlong));
    gl_FragColor = vec4(color * exp(-d * d * 16.0) * vFade * uAmount * (0.9 - 0.7 * smoothstep(0.0, 0.5, vAlong)), 1.0);
  }
`

/** Points whose positions are computed on the GPU from a random seed each. */
function seededPoints(count: number) {
  const seeds = new Float32Array(count * 3)
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random()
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3))
  geometry.setAttribute('seed', new BufferAttribute(seeds, 3))
  return geometry
}

/**
 * The intro as a film, drawn from story time. We meet the star close up.
 * The camera drops to show the black hole behind her, then stays with her
 * as she drifts in and the hole grows. On her last word she lets go, is
 * drawn out to a thread and swallowed, and we follow her into the dark.
 */
export function Scene({ story }: { story: { t: number } }) {
  const body = useRef<Group>(null)
  const stretch = useRef<Group>(null)
  const unrotate = useRef<Group>(null)
  const flare = useMemo(() => ({ value: 0 }), [])
  const look = useMemo<StarLook>(() => ({ gazeX: 0, gazeY: 0, open: 0, smile: 0, speak: 0, redshift: 0, tide: new Vector3() }), [])
  const stream = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uFrom: { value: new Vector3() },
          uTo: { value: HOLE },
          uAxisX: { value: DISK_X },
          uAxisZ: { value: DISK_Z },
          uPixelRatio: { value: 1 },
          uAmount: { value: 0 },
        },
        vertexShader: streamVertex,
        fragmentShader: streamFragment,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    [],
  )
  const streamGeometry = useMemo(() => seededPoints(14000), [])
  useEffect(
    () => () => {
      stream.dispose()
      streamGeometry.dispose()
    },
    [stream, streamGeometry],
  )
  // Smoothed twice, so a tap (a jump in story time) becomes a glide with a soft start.
  const soft = useRef({ started: false, talk: [0, 0], pos: [new Vector3(), new Vector3()], aim: [new Vector3(), new Vector3()] }).current
  const scratch = useMemo(
    () => ({
      star: new Vector3(),
      anchor: new Vector3(),
      pos: new Vector3(),
      aim: new Vector3(),
      near: new Vector3(),
      dir: new Vector3(),
      view: new Vector3(),
      q: new Quaternion(),
      up: new Vector3(0, 1, 0),
    }),
    [],
  )

  useFrame((state, delta) => {
    const t = story.t
    const clock = state.clock.elapsedTime
    const ease = soft.started ? 1 - Math.exp(-Math.min(delta, 0.1) * 4.5) : 1
    soft.started = true

    soft.talk[0] += (talkAt(t) - soft.talk[0]) * ease
    soft.talk[1] += (soft.talk[0] - soft.talk[1]) * ease
    const talk = soft.talk[1]
    const fall = fallAt(t)
    const drift = DRIFT * talk ** 1.4
    const star = pathAt(drift + (HORIZON - drift) * fall ** 2.2, scratch.star)
    // The camera stays with where she was when she let go.
    const anchor = pathAt(drift, scratch.anchor)

    // Tall screens are narrow: stand further back so she and the hole fit.
    const aspect = state.size.width / state.size.height
    const fit = clamp(0.6 / aspect, 1, 1.35)
    const wide = t >= STARTS[1]
    // Close and above her to say hello, then low and back, looking up past her at the hole.
    const distance = (wide ? lerp(8.2, 7, talk) : 4.7) * fit
    const height = wide ? 0.04 : 0.52
    const around = (wide ? 0.24 - 0.44 * talk : 0.1) * Math.min(1, aspect) + Math.sin(clock * 0.23) * 0.025 + state.pointer.x * 0.04
    const pos = scratch.pos
      .set(Math.sin(around) * Math.cos(height), Math.sin(height), Math.cos(around) * Math.cos(height))
      .multiplyScalar(distance)
      .add(anchor)
    // Aim a little above her, so she sits below the middle with the hole over her.
    const aim = scratch.aim.copy(anchor)
    aim.y += (wide ? 0.07 : -0.05) * distance
    // Stay just above the plane of the disk as we close in, so it stays a
    // thin blade of light and does not spread under the words.
    if (wide) {
      const above = scratch.near.copy(pos).sub(HOLE)
      pos.addScaledVector(DISK_NORMAL, above.length() * 0.042 - above.dot(DISK_NORMAL))
    }
    // As she falls we look up after her.
    aim.lerp(HOLE, 0.5 * smoothstep(FALL_AT, FALL_AT + 2.2, t))

    soft.pos[0].lerp(pos, ease)
    soft.pos[1].lerp(soft.pos[0], ease)
    soft.aim[0].lerp(aim, ease)
    soft.aim[1].lerp(soft.aim[0], ease)
    // Then we go in after her: faster and faster, up over the disk and down
    // into the shadow, until it is all there is.
    const dive = clamp((t - DIVE_AT) / (DURATION - DIVE_AT)) ** 1.6
    scratch.near.copy(soft.pos[1]).sub(HOLE).normalize().addScaledVector(DISK_NORMAL, 0.7).setLength(SHADOW * 1.15).add(HOLE)
    state.camera.position.copy(soft.pos[1]).lerp(scratch.near, dive)
    state.camera.lookAt(scratch.aim.copy(soft.aim[1]).lerp(HOLE, Math.min(1, dive * 3)))

    // The disk flares as it swallows her, then settles.
    const since = t - HORIZON_AT
    flare.value = 1.3 * (since < 0 ? Math.exp(-((since / 0.3) ** 2)) : Math.exp(-since * 1.3))

    // Tides. Falling, she is pulled out long and thin toward the hole
    // (tides go as 1/r³), never past its centre, reddens, and is gone at
    // the horizon.
    const toHole = scratch.dir.copy(HOLE).sub(star)
    const along = Math.min(1 + 9 * fall ** 3, toHole.length() * 0.9)
    const across = along ** -0.7 * (1 - smoothstep(0.85, 1, fall))
    scratch.q.setFromUnitVectors(scratch.up, toHole.normalize())
    // While she talks she is drawn into a teardrop. Its tip points at the
    // hole as seen on screen, so it reads even though the hole is behind her.
    scratch.view.copy(star).sub(state.camera.position).normalize()
    scratch.dir.addScaledVector(scratch.view, -scratch.dir.dot(scratch.view)).normalize()
    look.tide.copy(scratch.dir).multiplyScalar((0.12 + 0.6 * talk) * (1 - fall))
    if (body.current) {
      body.current.position.copy(star)
      body.current.visible = fall < 1
    }
    stretch.current?.quaternion.copy(scratch.q)
    stretch.current?.scale.set(across, along, across)
    unrotate.current?.quaternion.copy(scratch.q).invert()

    const acting = act(t)
    look.gazeX = acting.gazeX
    look.gazeY = acting.gazeY
    look.open = acting.open
    look.smile = acting.smile
    look.speak = acting.speak
    look.redshift = smoothstep(0.35, 1, fall)

    stream.uniforms.uTime.value = clock
    stream.uniforms.uPixelRatio.value = state.gl.getPixelRatio()
    stream.uniforms.uFrom.value.copy(star).addScaledVector(scratch.dir, 0.85 + look.tide.length())
    stream.uniforms.uAmount.value = (0.35 + 0.65 * talk) * (1 - smoothstep(0.1, 0.6, fall))
  })

  return (
    <>
      <BlackHole at={HOLE} shadow={SHADOW} normal={DISK_NORMAL} axis={DISK_X} flare={flare} />
      <points geometry={streamGeometry} material={stream} frustumCulled={false} />
      <group ref={body}>
        <group ref={stretch}>
          <group ref={unrotate}>
            <Star look={look} />
          </group>
        </group>
      </group>
    </>
  )
}
