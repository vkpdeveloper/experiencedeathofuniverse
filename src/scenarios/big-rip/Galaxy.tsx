import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, ShaderMaterial, type Group, type Texture } from 'three'
import { deriveSeed } from '../../engine/random'
import { makeSpiralGalaxy } from '../../engine/universe/makeGalaxy'
import { frame, placeGroup, SUN_IN_GALAXY, viewBand } from './frame'
import { STREAK_FRAGMENT, STREAK_VERTEX, tearUniforms, TEAR_GLSL } from './glsl'
import { galaxyPeriod, KPC, unbindAt } from './physics'

// Our galaxy, star by star (units: kpc). Every star is released when the time
// left falls to 0.28 of its orbital period (CKW 2003), so the galaxy is
// stripped from the outside in: the rim ~150 Myr before the end, the Sun's
// orbit at 61 Myr (CKW: 60 Myr), the core last, ~8 Myr before.

const vertexShader = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  ${TEAR_GLSL}
  ${STREAK_VERTEX}
  attribute vec3 color;
  attribute float size;
  attribute float release;
  uniform float uSizeScale;
  varying vec3 vColor;

  vec3 starAt(float logDt) {
    float r = length(position.xz);
    float phi0 = atan(position.z, position.x);
    float k = stretchOf(release - logDt);
    float angle = orbitAngle(phi0, PATTERN_PERIOD, release, logDt);
    return vec3(r * k * cos(angle), position.y * k, r * k * sin(angle));
  }

  void main() {
    vec3 now = starAt(uLogDt);
    vec4 mv = modelViewMatrix * vec4(now, 1.0);
    gl_Position = projectionMatrix * mv;
    vec4 clipBefore = projectionMatrix * modelViewMatrix * vec4(starAt(uLogDt + uLookback), 1.0);
    float px = size * uSizeScale * length(modelMatrix[0].xyz) * projectionMatrix[1][1] * uResolution.y * 0.5 / max(-mv.z, 1e-6);
    // Unresolved stars keep a minimum size but lose brightness (conserves flux).
    float dim = clamp(px / 1.3, 0.0, 1.0);
    float spread = setStreak(gl_Position, clipBefore, max(px, 1.3));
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

const STARS = 150_000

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
    const release = new Float32Array(cloud.count)
    for (let i = 0; i < cloud.count; i++) {
      const p = cloud.positions
      const r = i === 0 ? radius : Math.hypot(p[i * 3], p[i * 3 + 1], p[i * 3 + 2])
      release[i] = Math.log10(unbindAt(galaxyPeriod(r)))
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(cloud.positions, 3))
    g.setAttribute('color', new BufferAttribute(cloud.colors, 3))
    g.setAttribute('size', new BufferAttribute(cloud.sizes, 1))
    g.setAttribute('release', new BufferAttribute(release, 1))
    return g
  }, [seed])

  const material = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: { ...tearUniforms(redshift), uOpacity: { value: 1 }, uSizeScale: { value: 2.6 } },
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
    const fade = viewBand(16.5, 30)
    g.visible = fade > 0 && frame.p < 0.56
    if (!g.visible) return
    placeGroup(g, 0, KPC, [material])
    material.uniforms.uOpacity.value = fade
  })

  return (
    <group ref={group}>
      <points geometry={geometry} material={material} frustumCulled={false} />
    </group>
  )
}
