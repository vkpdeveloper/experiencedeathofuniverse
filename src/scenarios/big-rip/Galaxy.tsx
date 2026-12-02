import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Euler,
  Matrix3,
  Matrix4,
  ShaderMaterial,
  Vector3,
  type Group,
  type Texture,
} from 'three'
import { deriveSeed } from '../../engine/random'
import { makeSpiralGalaxy, type StarCloud } from '../../engine/universe/makeGalaxy'
import { frame, placeGroup, SUN_IN_GALAXY, viewBand } from './frame'
import { clusterPan } from './Galaxies'
import { STREAK_FRAGMENT, STREAK_VERTEX, tearUniforms, TEAR_GLSL } from './glsl'
import { orbitPosition } from './motion'
import { galaxyPeriod, KPC, unbindAt } from './physics'

// Our galaxy, star by star (units: kpc). Every star is released when the time
// left falls to 0.28 of its orbital period (CKW 2003), so the galaxy is
// stripped from the outside in: the rim ~150 Myr before the end, the Sun's
// orbit at 61 Myr (CKW: 60 Myr), the core last, ~8 Myr before.
//
// Two satellite galaxies like the Magellanic Clouds circle it. Their orbits
// around us let go first (~0.4 Gyr before the end), then their own stars.

const vertexShader = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  ${TEAR_GLSL}
  ${STREAK_VERTEX}
  attribute vec3 color;
  attribute float size;
  attribute float release;
  uniform float uSizeScale;
  #ifdef SATELLITE
  uniform vec3 uCenter;
  uniform vec3 uCenterBefore;
  uniform mat3 uTilt;
  uniform float uSpin;
  #endif
  varying vec3 vColor;

  vec3 starAt(float logDt, vec3 center) {
    float r = length(position.xz);
    float phi0 = atan(position.z, position.x);
    float k = stretchOf(release - logDt);
    #ifdef SATELLITE
      float angle = orbitAngle(phi0, uSpin, release, logDt);
      return center + uTilt * vec3(r * k * cos(angle), position.y * k, r * k * sin(angle));
    #else
      float angle = orbitAngle(phi0, PATTERN_PERIOD, release, logDt);
      return vec3(r * k * cos(angle), position.y * k, r * k * sin(angle));
    #endif
  }

  void main() {
    #ifdef SATELLITE
      vec3 now = starAt(uLogDt, uCenter);
      vec3 before = starAt(uLogDt + uLookback, uCenterBefore);
    #else
      vec3 now = starAt(uLogDt, vec3(0.0));
      vec3 before = starAt(uLogDt + uLookback, vec3(0.0));
    #endif
    vec4 mv = modelViewMatrix * vec4(now, 1.0);
    gl_Position = projectionMatrix * mv;
    vec4 clipBefore = projectionMatrix * modelViewMatrix * vec4(before, 1.0);
    float px = size * uSizeScale * length(modelMatrix[0].xyz) * projectionMatrix[1][1] * uResolution.y * 0.5 / max(-mv.z, 1e-6);
    // Unresolved stars keep a minimum size but lose brightness (conserves flux).
    float minPx = 1.3 * uPixelRatio;
    float dim = clamp(px / minPx, 0.0, 1.0);
    float spread = setStreak(gl_Position, clipBefore, max(px, minPx));
    #include <logdepthbuf_vertex>
    vColor = color * redshiftTint(now) * dim * dim * spread;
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

function toGeometry(cloud: StarCloud, releaseOf: (i: number) => number) {
  const release = new Float32Array(cloud.count)
  for (let i = 0; i < cloud.count; i++) release[i] = releaseOf(i)
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(cloud.positions, 3))
  g.setAttribute('color', new BufferAttribute(cloud.colors, 3))
  g.setAttribute('size', new BufferAttribute(cloud.sizes, 1))
  g.setAttribute('release', new BufferAttribute(release, 1))
  return g
}

function createMaterial(redshift: Texture, satellite: boolean, sizeScale: number) {
  return new ShaderMaterial({
    defines: satellite ? { SATELLITE: '' } : {},
    uniforms: {
      ...tearUniforms(redshift),
      uOpacity: { value: 1 },
      uSizeScale: { value: sizeScale },
      uCenter: { value: new Vector3() },
      uCenterBefore: { value: new Vector3() },
      uTilt: { value: new Matrix3() },
      uSpin: { value: 1 },
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

const STARS = 110_000

/**
 * Magellanic-Cloud-like satellites: distance from us (kpc), disc scale
 * length, and the rotation speed of their own disc (LMC ~90 km/s at 4 kpc,
 * van der Marel 2014; SMC ~50 km/s). Their orbits around us are drawn as
 * circles in our flat rotation curve: the real ones are poorly known.
 */
const SATELLITES = [
  { name: 'large', distance: 50, phi: 3.7, y: -18, scaleLength: 1.4, stars: 13_000, spinKms: 90, spinKpc: 4, tilt: [0.9, 0.3, 0.5] },
  { name: 'small', distance: 61, phi: 3.25, y: -26, scaleLength: 0.8, stars: 5_000, spinKms: 50, spinKpc: 2, tilt: [-0.4, 1.1, 0.2] },
] as const

const tmp = new Vector3()

export function Galaxy({ seed, redshift }: { seed: number; redshift: Texture }) {
  const group = useRef<Group>(null)
  const geometry = useMemo(() => {
    // Milky Way-like: disc scale length 2.6 kpc (Bland-Hawthorn & Gerhard 2016).
    const cloud = makeSpiralGalaxy({ seed: deriveSeed(seed, 'big-rip-home'), stars: STARS, scaleLength: 2.6, arms: 2, pitch: 12 })
    // Star 0 sits where the Sun is but is left dark: the Solar System view
    // draws the Sun itself, and fades it in as we dive toward it.
    const { radius, phi, y } = SUN_IN_GALAXY
    cloud.positions.set([radius * Math.cos(phi), y, radius * Math.sin(phi)], 0)
    cloud.colors.set([0, 0, 0], 0)
    const p = cloud.positions
    return toGeometry(cloud, (i) => Math.log10(unbindAt(galaxyPeriod(Math.hypot(p[i * 3], p[i * 3 + 1], p[i * 3 + 2])))))
  }, [seed])
  const material = useMemo(() => createMaterial(redshift, false, 2.6), [redshift])

  const satellites = useMemo(
    () =>
      SATELLITES.map((s) => {
        const cloud = makeSpiralGalaxy({
          seed: deriveSeed(seed, `big-rip-${s.name}-cloud`),
          stars: s.stars,
          scaleLength: s.scaleLength,
          arms: 1,
          pitch: 25,
          bulgeFraction: s.name === 'large' ? 0.3 : 0.55,
        })
        const spin = (2 * Math.PI * s.spinKpc * KPC) / (s.spinKms * 1e3)
        // A dwarf's own stars: flat rotation at spinKms beyond ~1 scale length.
        const p = cloud.positions
        const geometry = toGeometry(cloud, (i) => {
          const r = Math.max(Math.hypot(p[i * 3], p[i * 3 + 2]), 0.2)
          const period = (2 * Math.PI * r * KPC) / (s.spinKms * 1e3 * (1 - Math.exp(-r / s.scaleLength)))
          return Math.log10(unbindAt(period))
        })
        const material = createMaterial(redshift, true, 2.2)
        material.uniforms.uSpin.value = spin
        material.uniforms.uTilt.value.setFromMatrix4(new Matrix4().makeRotationFromEuler(new Euler(...s.tilt)))
        return {
          ...s,
          geometry,
          material,
          /** Radius in our disc plane; s.y is the height above it. */
          planar: Math.sqrt(s.distance ** 2 - s.y ** 2),
          period: galaxyPeriod(s.distance),
          release: Math.log10(unbindAt(galaxyPeriod(s.distance))),
        }
      }),
    [seed, redshift],
  )

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
      for (const s of satellites) {
        s.geometry.dispose()
        s.material.dispose()
      }
    },
    [geometry, material, satellites],
  )

  useFrame(() => {
    const g = group.current
    if (!g) return
    const fade = viewBand(16.5, 30)
    g.visible = fade > 0 && frame.p < 0.56
    if (!g.visible) return
    placeGroup(g, 0, KPC, [material, ...satellites.map((s) => s.material)])
    g.position.add(clusterPan)
    material.uniforms.uOpacity.value = fade
    for (const s of satellites) {
      const u = s.material.uniforms
      orbitPosition(s.planar, s.phi, s.period, s.release, frame.logDt, u.uCenter.value, s.y)
      orbitPosition(s.planar, s.phi, s.period, s.release, frame.logDt + frame.lookback, tmp, s.y)
      u.uCenterBefore.value.copy(tmp)
      u.uOpacity.value = fade
    }
  })

  return (
    <group ref={group}>
      <points geometry={geometry} material={material} frustumCulled={false} />
      {satellites.map((s) => (
        <points key={s.name} geometry={s.geometry} material={s.material} frustumCulled={false} />
      ))}
    </group>
  )
}
