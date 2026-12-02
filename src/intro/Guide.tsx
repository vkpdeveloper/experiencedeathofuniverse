import { useFrame } from '@react-three/fiber'
import { useMemo, useRef, type RefObject } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, type Group, type Mesh, ShaderMaterial } from 'three'

type Rgb = [number, number, number]

/** Mouth openness 0..1, written by the typewriter and read every frame. */
export type TalkLevel = { current: number }

/** A big shiny cartoon eye that blinks and follows the pointer. */
function Eye({ x, y, z, size, iris }: { x: number; y: number; z: number; size: number; iris: Rgb }) {
  const eye = useRef<Group>(null)
  const pupil = useRef<Group>(null)
  useFrame((state, dt) => {
    const t = state.clock.elapsedTime
    const cycle = t % 4.6
    const blink = cycle < 0.13 || (t % 13.8 > 9.2 && cycle > 0.3 && cycle < 0.43) ? 0.1 : 1
    if (eye.current) eye.current.scale.y += (blink - eye.current.scale.y) * Math.min(1, dt * 30)
    if (pupil.current) pupil.current.position.set(state.pointer.x * 0.04 * size * 5, -0.01 + state.pointer.y * 0.04 * size * 5, 0)
  })
  return (
    <group position={[x, y, z]} rotation={[0, x * 0.6, 0]}>
      <group ref={eye}>
        <mesh scale={[size, size * 1.22, size * 0.45]}>
          <sphereGeometry args={[1, 32, 32]} />
          <meshBasicMaterial color={[1.25, 1.3, 1.35]} toneMapped={false} />
        </mesh>
        <group ref={pupil}>
          <mesh position={[0, -size * 0.12, size * 0.33]} scale={[size * 0.66, size * 0.86, size * 0.2]}>
            <sphereGeometry args={[1, 24, 24]} />
            <meshBasicMaterial color={iris} toneMapped={false} />
          </mesh>
          <mesh position={[0, -size * 0.16, size * 0.42]} scale={[size * 0.4, size * 0.52, size * 0.12]}>
            <sphereGeometry args={[1, 24, 24]} />
            <meshBasicMaterial color="#05060c" />
          </mesh>
          <mesh position={[size * 0.24, size * 0.28, size * 0.5]} scale={size * 0.2}>
            <sphereGeometry args={[1, 12, 12]} />
            <meshBasicMaterial color={[3, 3, 3]} toneMapped={false} />
          </mesh>
          <mesh position={[-size * 0.2, -size * 0.38, size * 0.5]} scale={size * 0.09}>
            <sphereGeometry args={[1, 12, 12]} />
            <meshBasicMaterial color={[2.2, 2.2, 2.4]} toneMapped={false} />
          </mesh>
        </group>
      </group>
    </group>
  )
}

/** Eyes, blush and a mouth that opens with `talk`. Placed on a sphere of radius `r`. */
function Face({
  talk,
  r = 1,
  y = 0,
  eye = 0.21,
  spread = 0.36,
  iris,
  blush,
  lips,
}: {
  talk: TalkLevel
  r?: number
  y?: number
  eye?: number
  spread?: number
  iris: Rgb
  blush: Rgb
  lips: Rgb
}) {
  const open = useRef<Mesh>(null)
  const smile = useRef<Mesh>(null)
  const level = useRef(0)
  useFrame((_, dt) => {
    level.current += (talk.current - level.current) * Math.min(1, dt * 18)
    const o = level.current
    if (open.current) {
      open.current.scale.set(0.07 + o * 0.02, 0.012 + o * 0.06, 0.03)
      open.current.visible = o > 0.06
    }
    if (smile.current) smile.current.visible = o <= 0.06
  })
  // Depth of the body surface at (x, y), so features sit on it, not inside it.
  const front = (x: number, dy: number) => Math.sqrt(Math.max(0, r * r - dy * dy - x * x))
  return (
    <group position={[0, y, 0]}>
      <Eye x={-spread} y={0.16} z={front(spread, 0.16) + 0.01} size={eye} iris={iris} />
      <Eye x={spread} y={0.16} z={front(spread, 0.16) + 0.01} size={eye} iris={iris} />
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * spread * 1.6, -0.14, front(spread * 1.6, -0.14) + 0.01]} rotation={[0, s * 0.75, 0]} scale={[0.12, 0.065, 0.02]}>
          <sphereGeometry args={[1, 16, 16]} />
          <meshBasicMaterial color={blush} transparent opacity={0.6} toneMapped={false} />
        </mesh>
      ))}
      <mesh ref={smile} position={[0, -0.15, front(0, -0.15) + 0.02]} rotation={[0.2, 0, Math.PI]}>
        <torusGeometry args={[0.065, 0.016, 8, 24, Math.PI]} />
        <meshBasicMaterial color={lips} toneMapped={false} />
      </mesh>
      <mesh ref={open} position={[0, -0.18, front(0, -0.18) + 0.005]}>
        <sphereGeometry args={[1, 24, 24]} />
        <meshBasicMaterial color="#2a0a20" />
      </mesh>
    </group>
  )
}

/**
 * A glowing arm with a little mitten hand. Pivots at the
 * shoulder; one arm waves while `waving`.
 */
function Arm({
  side,
  at,
  length = 0.38,
  color,
  waving,
}: {
  side: 1 | -1
  at: [number, number, number]
  length?: number
  color: Rgb
  waving: boolean
}) {
  const pivot = useRef<Group>(null)
  const hand = useRef<Group>(null)
  useFrame((state) => {
    const t = state.clock.elapsedTime
    const wave = waving && side === 1
    if (pivot.current) {
      pivot.current.rotation.z = wave ? 2.35 + Math.sin(t * 8) * 0.42 : side * (0.55 + Math.sin(t * 1.3 + side) * 0.1)
      pivot.current.rotation.x = wave ? -0.25 : 0
    }
    if (hand.current) hand.current.rotation.z = wave ? Math.sin(t * 8 + 0.8) * 0.35 : 0
  })
  // Arms hang down (-y) and point outward by side.
  return (
    <group position={at}>
      <group ref={pivot} rotation={[0, 0, side * 0.55]}>
        {/* Soft noodle arm that widens into the hand, so it reads as one limb. */}
        <mesh position={[0, -length / 2, 0]}>
          <cylinderGeometry args={[0.06, 0.085, length, 16]} />
          <meshBasicMaterial color={color} toneMapped={false} />
        </mesh>
        <group ref={hand} position={[0, -length - 0.1, 0]}>
          {/* Mitten: palm, three little finger bumps and a thumb. */}
          <mesh scale={[0.14, 0.15, 0.08]}>
            <sphereGeometry args={[1, 20, 20]} />
            <meshBasicMaterial color={color} toneMapped={false} />
          </mesh>
          {[-0.065, 0, 0.065].map((fx) => (
            <mesh key={fx} position={[fx, -0.13, 0]} scale={[0.045, 0.06, 0.05]}>
              <sphereGeometry args={[1, 12, 12]} />
              <meshBasicMaterial color={color} toneMapped={false} />
            </mesh>
          ))}
          <mesh position={[side * -0.14, 0.01, 0.02]} rotation={[0, 0, side * 0.9]} scale={[0.045, 0.08, 0.045]}>
            <sphereGeometry args={[1, 12, 12]} />
            <meshBasicMaterial color={color} toneMapped={false} />
          </mesh>
        </group>
      </group>
    </group>
  )
}

/** Floating bob plus a gentle turn toward the pointer. */
function useFloat(root: RefObject<Group | null>) {
  useFrame((state, dt) => {
    const g = root.current
    if (!g) return
    const t = state.clock.elapsedTime
    g.position.y = Math.sin(t * 1.3) * 0.07
    g.rotation.y += (state.pointer.x * 0.45 - g.rotation.y) * Math.min(1, dt * 3)
    g.rotation.x += (-state.pointer.y * 0.22 - g.rotation.x) * Math.min(1, dt * 3)
    g.rotation.z = Math.sin(t * 0.9) * 0.04
  })
}

const noiseGlsl = /* glsl */ `
  float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float noise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) { return noise(p) * 0.55 + noise(p * 2.1) * 0.3 + noise(p * 4.3) * 0.15; }
`

const surfaceVertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec3 vObj;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    vObj = position;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
    #include <logdepthbuf_vertex>
  }
`

const iceFragment = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  uniform float uTime;
  varying vec3 vObj;
  varying vec3 vNormal;
  varying vec3 vView;
  ${noiseGlsl}
  void main() {
    #include <logdepthbuf_fragment>
    float facing = max(dot(vNormal, vView), 0.0);
    float frost = fbm(vObj * 5.0);
    float sparkle = pow(hash(floor(vObj * 60.0 + floor(uTime * 2.0))), 80.0) * 3.0;
    vec3 ice = mix(vec3(0.015, 0.04, 0.12), vec3(0.08, 0.16, 0.32), frost) * (0.3 + 0.7 * facing);
    vec3 rim = vec3(0.5, 0.8, 1.6) * pow(1.0 - facing, 3.0) * 1.6;
    gl_FragColor = vec4(ice + rim + sparkle, 1.0);
  }
`

const comaFragment = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  varying vec3 vObj;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    #include <logdepthbuf_fragment>
    float facing = abs(dot(vNormal, vView));
    gl_FragColor = vec4(vec3(0.35, 0.6, 1.2) * pow(facing, 3.0) * 0.18, 1.0);
  }
`

// Each particle loops along its tail: born at the head, drifting back and
// widening, fading out. Position is computed on the GPU from its seed.
const tailVertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  uniform float uTime;
  uniform float uCurve;
  uniform float uSpeed;
  uniform float uPixelRatio;
  attribute vec3 seed;
  varying float vFade;
  void main() {
    float k = fract(seed.x + uTime * uSpeed);
    float along = k * 3.4;
    vec3 dir = normalize(vec3(-0.9, 0.5, -0.7));
    vec3 side = normalize(cross(dir, vec3(0.0, 0.0, 1.0)));
    vec3 up = cross(side, dir);
    float spread = 0.25 + k * 0.9;
    float wob = sin(uTime * 1.5 + seed.y * 30.0 + k * 6.0) * 0.06 * k;
    vec3 p = dir * along + side * ((seed.y - 0.5) * spread + uCurve * k * k * 1.6 + wob) + up * (seed.z - 0.5) * spread * 0.7;
    vFade = (1.0 - k) * smoothstep(0.0, 0.06, k);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = (70.0 + seed.z * 110.0) * (1.0 - k * 0.4) * uPixelRatio / -mv.z;
    gl_Position = projectionMatrix * mv;
    #include <logdepthbuf_vertex>
  }
`

const tailFragment = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  uniform vec3 uColor;
  varying float vFade;
  void main() {
    #include <logdepthbuf_fragment>
    float d = length(gl_PointCoord - 0.5);
    float a = exp(-d * d * 18.0);
    gl_FragColor = vec4(uColor * a * vFade, 1.0);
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

function Tail({ count, color, curve, speed }: { count: number; color: [number, number, number]; curve: number; speed: number }) {
  const { geometry, material } = useMemo(() => {
    const geometry = seededPoints(count)
    const material = new ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uCurve: { value: curve },
        uSpeed: { value: speed },
        uColor: { value: color },
        uPixelRatio: { value: 1 },
      },
      vertexShader: tailVertex,
      fragmentShader: tailFragment,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    })
    return { geometry, material }
  }, [count, color, curve, speed])
  useFrame((state) => {
    material.uniforms.uTime.value = state.clock.elapsedTime
    material.uniforms.uPixelRatio.value = state.gl.getPixelRatio()
  })
  return <points geometry={geometry} material={material} frustumCulled={false} />
}

/**
 * The guide: a little comet. A frosty ice nucleus with a soft coma, big eyes
 * that blink and follow the pointer, glowing mitten hands, and two tails
 * streaming back like ponytails (a blue ion tail and a gold dust tail).
 */
export function Guide({ talk, waving }: { talk: TalkLevel; waving: boolean }) {
  const root = useRef<Group>(null)
  useFloat(root)
  const mats = useMemo(
    () => ({
      ice: new ShaderMaterial({ uniforms: { uTime: { value: 0 } }, vertexShader: surfaceVertex, fragmentShader: iceFragment }),
      coma: new ShaderMaterial({
        vertexShader: surfaceVertex,
        fragmentShader: comaFragment,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    }),
    [],
  )
  useFrame((state) => {
    mats.ice.uniforms.uTime.value = state.clock.elapsedTime
  })
  const ion = useMemo<[number, number, number]>(() => [0.22, 0.42, 1.2], [])
  const dust = useMemo<[number, number, number]>(() => [1.0, 0.62, 0.26], [])
  const hands: [number, number, number] = [0.8, 1.4, 2.4]

  return (
    <group ref={root}>
      <group position={[-0.3, 0.45, -0.5]}>
        <Tail count={2600} color={ion} curve={-0.1} speed={0.22} />
        <Tail count={2200} color={dust} curve={1.0} speed={0.12} />
      </group>
      <mesh material={mats.coma} scale={1.55}>
        <sphereGeometry args={[1, 48, 48]} />
      </mesh>
      <mesh material={mats.ice}>
        <sphereGeometry args={[1, 96, 96]} />
      </mesh>
      <Face talk={talk} iris={[0.3, 0.7, 1.6]} blush={[1.6, 0.6, 0.9]} lips={[0.3, 0.5, 1.2]} />
      <Arm side={1} at={[0.86, -0.25, 0.25]} color={hands} waving={waving} />
      <Arm side={-1} at={[-0.86, -0.25, 0.25]} color={hands} waving={waving} />
    </group>
  )
}
