import { useFrame } from '@react-three/fiber'
import { useMemo, useRef, type RefObject } from 'react'
import { AdditiveBlending, DoubleSide, type Group, type Mesh, ShaderMaterial } from 'three'

/** Mouth openness 0..1, written by the typewriter and read every frame. */
export type TalkLevel = { current: number }

const skinVertex = /* glsl */ `
  varying vec3 vObj;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    vObj = position;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`

// The guide's skin is a window into a starry sky: layered hashed stars that
// twinkle, a faint nebula, and a soft blue-violet rim of light.
const skinFragment = /* glsl */ `
  uniform float uTime;
  varying vec3 vObj;
  varying vec3 vNormal;
  varying vec3 vView;

  float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  vec3 hash3(vec3 p) {
    return fract(sin(vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6)))) * 43758.5453);
  }
  float noise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float stars(vec3 p, float scale, float threshold) {
    vec3 cell = floor(p * scale);
    vec3 local = fract(p * scale);
    float light = 0.0;
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
      vec3 c = cell + vec3(x, y, z);
      vec3 r = hash3(c);
      if (r.x < threshold) continue;
      vec3 d = vec3(x, y, z) + r * 0.8 + 0.1 - local;
      float twinkle = 0.65 + 0.35 * sin(uTime * (1.0 + r.y * 3.0) + r.z * 40.0);
      light += exp(-dot(d, d) * 90.0) * twinkle * (r.y * 0.8 + 0.4);
    }
    return light;
  }
  void main() {
    // Parallax: sample the sky slightly behind the surface so it feels deep.
    vec3 p = normalize(vObj) - vView * 0.25;
    float s = stars(p, 7.0, 0.55) * 1.6 + stars(p, 15.0, 0.6) + stars(p, 30.0, 0.7) * 0.6;
    float neb = noise(p * 2.5 + uTime * 0.02) * noise(p * 5.0 - uTime * 0.015);
    vec3 base = vec3(0.012, 0.012, 0.045);
    vec3 nebula = mix(vec3(0.16, 0.05, 0.32), vec3(0.03, 0.22, 0.32), noise(p * 1.7)) * neb * 0.9;
    float fres = pow(1.0 - max(dot(vNormal, vView), 0.0), 2.6);
    vec3 rim = vec3(0.45, 0.55, 1.0) * fres * 1.5;
    vec3 col = base + nebula + vec3(0.85, 0.9, 1.0) * s * 2.2 + rim;
    gl_FragColor = vec4(col, 1.0);
  }
`

const ringFragment = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  void main() {
    vec2 c = vUv - 0.5;
    float r = length(c) * 2.0;
    float a = atan(c.y, c.x);
    float band = smoothstep(0.72, 0.76, r) * (1.0 - smoothstep(0.96, 1.0, r));
    float grain = hash(floor(vec2(a * 140.0 + uTime * 0.6, r * 60.0)));
    float lanes = 0.55 + 0.45 * sin(r * 70.0);
    float glow = band * lanes * (0.35 + 0.65 * step(0.35, grain));
    gl_FragColor = vec4(vec3(0.75, 0.8, 1.0) * glow * 0.55, 1.0);
  }
`

function Eye({ x, eyes }: { x: number; eyes: RefObject<Group[]> }) {
  return (
    <group
      position={[x, 0.2, 0.83]}
      rotation={[0, x * 0.5, 0]}
      ref={(g) => {
        if (g && !eyes.current.includes(g)) eyes.current.push(g)
      }}
    >
      <mesh scale={[0.2, 0.26, 0.09]}>
        <sphereGeometry args={[1, 32, 32]} />
        <meshBasicMaterial color={[0.8 * 1.6, 1.0 * 1.6, 0.95 * 1.6]} toneMapped={false} />
      </mesh>
      <mesh name="pupil" position={[0, -0.02, 0.07]} scale={[0.1, 0.14, 0.04]}>
        <sphereGeometry args={[1, 24, 24]} />
        <meshBasicMaterial color="#071018" />
      </mesh>
      <mesh position={[0.05, 0.08, 0.11]} scale={0.035}>
        <sphereGeometry args={[1, 12, 12]} />
        <meshBasicMaterial color={[3, 3, 3]} toneMapped={false} />
      </mesh>
    </group>
  )
}

function Antenna({ side }: { side: 1 | -1 }) {
  const ref = useRef<Group>(null)
  useFrame((state) => {
    const t = state.clock.elapsedTime
    if (ref.current) ref.current.rotation.z = side * (0.35 + Math.sin(t * 2.1 + side) * 0.08)
  })
  return (
    <group ref={ref} position={[side * 0.32, 0.92, 0]}>
      <mesh position={[0, 0.22, 0]}>
        <cylinderGeometry args={[0.018, 0.028, 0.44, 8]} />
        <meshBasicMaterial color="#1b1f3a" />
      </mesh>
      <mesh position={[0, 0.48, 0]} scale={0.085}>
        <sphereGeometry args={[1, 16, 16]} />
        <meshBasicMaterial color={[2.6, 2.1, 1.1]} toneMapped={false} />
      </mesh>
    </group>
  )
}

/**
 * The guide: a small, round, original cosmic creature. Its body shows the
 * night sky, it looks toward the pointer, blinks, waves, and opens its mouth
 * while `talk.current` is high.
 */
export function Guide({ talk, waving }: { talk: TalkLevel; waving: boolean }) {
  const root = useRef<Group>(null)
  const ring = useRef<Mesh>(null)
  const mouthOpen = useRef<Mesh>(null)
  const smile = useRef<Mesh>(null)
  const armRight = useRef<Group>(null)
  const armLeft = useRef<Group>(null)
  const eyes = useRef<Group[]>([])
  const mouth = useRef(0)

  const skin = useMemo(
    () => new ShaderMaterial({ uniforms: { uTime: { value: 0 } }, vertexShader: skinVertex, fragmentShader: skinFragment }),
    [],
  )
  const ringMaterial = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: { uTime: { value: 0 } },
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: ringFragment,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        side: DoubleSide,
      }),
    [],
  )

  useFrame((state, dt) => {
    const t = state.clock.elapsedTime
    skin.uniforms.uTime.value = t
    ringMaterial.uniforms.uTime.value = t
    const g = root.current
    if (!g) return
    g.position.y = Math.sin(t * 1.3) * 0.07
    g.rotation.y += (state.pointer.x * 0.45 - g.rotation.y) * Math.min(1, dt * 3)
    g.rotation.x += (-state.pointer.y * 0.22 - g.rotation.x) * Math.min(1, dt * 3)
    g.rotation.z = Math.sin(t * 0.9) * 0.04
    if (ring.current) ring.current.rotation.z = t * 0.15

    // Blink every few seconds, sometimes twice.
    const cycle = t % 4.6
    const blink = cycle < 0.13 || (t % 13.8 > 9.2 && cycle > 0.3 && cycle < 0.43) ? 0.12 : 1
    for (const eye of eyes.current) {
      eye.scale.y += (blink - eye.scale.y) * Math.min(1, dt * 30)
      const pupil = eye.getObjectByName('pupil')
      if (pupil) pupil.position.set(state.pointer.x * 0.05, -0.02 + state.pointer.y * 0.05, 0.07)
    }

    mouth.current += (talk.current - mouth.current) * Math.min(1, dt * 18)
    const open = mouth.current
    if (mouthOpen.current) {
      mouthOpen.current.scale.set(0.085 + open * 0.02, 0.012 + open * 0.07, 0.04)
      mouthOpen.current.visible = open > 0.06
    }
    if (smile.current) smile.current.visible = open <= 0.06

    if (armRight.current) {
      armRight.current.rotation.z = waving ? -2.3 + Math.sin(t * 9) * 0.45 : -0.5 + Math.sin(t * 1.3) * 0.08
    }
    if (armLeft.current) armLeft.current.rotation.z = 0.5 - Math.sin(t * 1.3 + 1) * 0.08
  })

  return (
    <group ref={root}>
      <mesh material={skin} scale={[1, 1.06, 0.94]}>
        <sphereGeometry args={[1, 96, 96]} />
      </mesh>

      <Eye x={-0.34} eyes={eyes} />
      <Eye x={0.34} eyes={eyes} />

      {[-0.6, 0.6].map((x) => (
        <mesh key={x} position={[x, -0.08, 0.72]} rotation={[0, x * 0.9, 0]} scale={[0.13, 0.07, 0.02]}>
          <sphereGeometry args={[1, 16, 16]} />
          <meshBasicMaterial color={[1.3, 0.45, 0.7]} transparent opacity={0.45} toneMapped={false} />
        </mesh>
      ))}

      <mesh ref={smile} position={[0, -0.12, 0.91]} rotation={[0.25, 0, Math.PI]}>
        <torusGeometry args={[0.08, 0.017, 8, 24, Math.PI]} />
        <meshBasicMaterial color={[1.6, 1.7, 2.0]} toneMapped={false} />
      </mesh>
      <mesh ref={mouthOpen} position={[0, -0.15, 0.9]}>
        <sphereGeometry args={[1, 24, 24]} />
        <meshBasicMaterial color="#2a0d24" />
      </mesh>

      <Antenna side={-1} />
      <Antenna side={1} />

      <group ref={armRight} position={[0.9, -0.15, 0.1]}>
        <mesh position={[0, -0.2, 0]}>
          <capsuleGeometry args={[0.09, 0.22, 6, 12]} />
          <primitive object={skin} attach="material" />
        </mesh>
      </group>
      <group ref={armLeft} position={[-0.9, -0.15, 0.1]}>
        <mesh position={[0, -0.2, 0]}>
          <capsuleGeometry args={[0.09, 0.22, 6, 12]} />
          <primitive object={skin} attach="material" />
        </mesh>
      </group>

      <mesh ref={ring} rotation={[Math.PI / 2.35, 0.25, 0]} material={ringMaterial}>
        <planeGeometry args={[3.4, 3.4]} />
      </mesh>
    </group>
  )
}
