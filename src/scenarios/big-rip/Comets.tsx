import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, ShaderMaterial, type Group, type Texture } from 'three'
import { au } from '../../engine/physics/constants'
import { createRng, deriveSeed } from '../../engine/random'
import { frame, placeGroup, viewBand } from './frame'
import { STREAK_FRAGMENT, STREAK_VERTEX, tearUniforms, TEAR_GLSL } from './glsl'
import { unbindAt, YEAR } from './physics'

// The Sun's small bodies (units: AU): the Oort cloud, a shell from ~2,000 to
// 50,000 AU, the scattered disc and detached objects (Sedna) between it and
// the Kuiper belt at 30-50 AU, the asteroid belt and the zodiacal
// dust. Their orbits are Keplerian (period = r^1.5 years), so the rip strips
// them from the outside in: the outer Oort cloud ~3 million years before the
// end, its inner edge ~25,000 years, the Kuiper belt ~70 years, the asteroids
// ~1.5 years, the innermost dust ~3 days.
//
// Exaggerated for visibility: comets and asteroids are a few km across and
// could never be seen from this far. Each point stands for many of them.

const vertexShader = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  ${TEAR_GLSL}
  ${STREAK_VERTEX}
  attribute vec3 axis;
  attribute vec2 orbit; // period (s), log10 release
  attribute vec3 color;
  varying vec3 vColor;

  vec3 rotateAbout(vec3 v, vec3 k, float a) {
    return v * cos(a) + cross(k, v) * sin(a) + k * dot(k, v) * (1.0 - cos(a));
  }
  vec3 cometAt(float logDt) {
    float angle = orbitAngle(0.0, orbit.x, orbit.y, logDt);
    return rotateAbout(position, axis, angle) * stretchOf(orbit.y - logDt);
  }

  void main() {
    vec3 now = cometAt(uLogDt);
    vec4 mv = modelViewMatrix * vec4(now, 1.0);
    gl_Position = projectionMatrix * mv;
    vec4 clipBefore = projectionMatrix * modelViewMatrix * vec4(cometAt(uLogDt + uLookback), 1.0);
    float spread = setStreak(gl_Position, clipBefore, 1.5 * uPixelRatio);
    #include <logdepthbuf_vertex>
    vColor = color * redshiftTint(now) * spread;
  }
`

const fragmentShader = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  ${STREAK_FRAGMENT}
  uniform float uOpacity;
  varying vec3 vColor;
  void main() {
    #include <logdepthbuf_fragment>
    float shape = streakShape();
    if (shape <= 0.0) discard;
    gl_FragColor = vec4(vColor * shape * uOpacity, 1.0);
  }
`

type Population = {
  count: number
  /** Distance from the Sun (AU) for a uniform random u. */
  radius: (u: number) => number
  /** Thickness of the disc as a fraction of r; omit for a sphere. */
  thickness?: number
  color: [number, number, number]
  light: number
}

const POPULATIONS: Population[] = [
  // Oort cloud: roughly r^-3.5 between 2,000 and 50,000 AU, isotropic.
  { count: 12_000, radius: (u) => 2000 * (1 - u * (1 - (2000 / 50000) ** 2.5)) ** (-1 / 2.5), color: [0.62, 0.78, 1], light: 0.5 },
  // Scattered disc and detached objects: thick, from the Kuiper belt out to the Oort cloud.
  { count: 6_000, radius: (u) => 50 * 40 ** u, thickness: 0.3, color: [0.62, 0.78, 1], light: 0.6 },
  // Kuiper belt.
  { count: 4_000, radius: (u) => 30 + 20 * u, thickness: 0.08, color: [0.62, 0.78, 1], light: 0.8 },
  // Asteroid belt, between Mars and Jupiter.
  { count: 4_000, radius: (u) => 2.1 + 1.2 * u, thickness: 0.05, color: [0.9, 0.8, 0.66], light: 0.7 },
  // Zodiacal dust, the sunlit haze inside the Earth's orbit.
  { count: 6_000, radius: (u) => 0.12 + 1.1 * u ** 0.7, thickness: 0.1, color: [1, 0.86, 0.66], light: 0.55 },
]

function makeComets(seed: number) {
  const rng = createRng(deriveSeed(seed, 'big-rip-comets'))
  const count = POPULATIONS.reduce((n, pop) => n + pop.count, 0)
  const position = new Float32Array(count * 3)
  const axis = new Float32Array(count * 3)
  const orbit = new Float32Array(count * 2)
  const color = new Float32Array(count * 3)
  let i = 0
  for (const pop of POPULATIONS) {
    for (let j = 0; j < pop.count; j++, i++) {
      const r = pop.radius(rng.next())
      let x: number, y: number, z: number
      if (pop.thickness === undefined) {
        ;[x, y, z] = rng.direction().map((d) => d * r)
      } else {
        const phi = rng.range(0, Math.PI * 2)
        ;[x, y, z] = [r * Math.cos(phi), r * rng.normal() * pop.thickness, r * Math.sin(phi)]
      }
      position.set([x, y, z], i * 3)
      // Disc populations circle the way the planets do; Oort comets any way.
      const d = Math.hypot(x, y, z)
      const [ux, uy, uz] = pop.thickness === undefined ? rng.direction() : [0, -1, 0]
      // Make the axis perpendicular to the radius so each orbit keeps its distance.
      const dot = (ux * x + uy * y + uz * z) / d
      const ax = ux - (dot * x) / d
      const ay = uy - (dot * y) / d
      const az = uz - (dot * z) / d
      const l = Math.hypot(ax, ay, az) || 1
      axis.set([ax / l, ay / l, az / l], i * 3)
      const period = d ** 1.5 * YEAR
      orbit.set([period, Math.log10(unbindAt(period))], i * 2)
      const light = pop.light * Math.exp(rng.normal() * 0.5)
      color.set(pop.color.map((c) => c * light), i * 3)
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(position, 3))
  g.setAttribute('axis', new BufferAttribute(axis, 3))
  g.setAttribute('orbit', new BufferAttribute(orbit, 2))
  g.setAttribute('color', new BufferAttribute(color, 3))
  return g
}

export function Comets({ seed, redshift }: { seed: number; redshift: Texture }) {
  const group = useRef<Group>(null)
  const geometry = useMemo(() => makeComets(seed), [seed])
  const material = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: { ...tearUniforms(redshift), uOpacity: { value: 1 } },
        vertexShader,
        fragmentShader,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
      }),
    [redshift],
  )
  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useFrame(() => {
    const g = group.current
    if (!g) return
    const fade = viewBand(9.2, 17, 0.8)
    g.visible = fade > 0 && frame.p > 0.5 && frame.p < 0.632
    if (!g.visible) return
    placeGroup(g, 1, au, [material])
    material.uniforms.uOpacity.value = fade
  })

  return (
    <group ref={group}>
      <points geometry={geometry} material={material} frustumCulled={false} />
    </group>
  )
}
