import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, ShaderMaterial, type Group, type Texture } from 'three'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { au } from '../../engine/physics/constants'
import { createRng, deriveSeed } from '../../engine/random'
import { EARTH_PHI, frame, placeGroup, viewBand } from './frame'
import { tearUniforms, TEAR_GLSL } from './glsl'
import { logDtAt, PLANETS, unbindAt } from './physics'

// The Sun and its eight planets (units: AU). Each planet lets go when the
// time left is 0.28 of its year (CKW 2003): Neptune ~46 years before the end,
// Jupiter ~3 years, the Earth ~3 months, Mercury ~25 days. Trails are a long
// exposure of each orbit, so fast inner orbits read as rings of light.

const ORBIT_GLSL = /* glsl */ `
  attribute vec4 orbit; // radius (AU), phase, period (s), log10 release
  vec3 planetAt(float logDt) {
    if (orbit.x == 0.0) return vec3(0.0);
    float k = stretchOf(orbit.w - logDt);
    float angle = orbitAngle(orbit.y, orbit.z, orbit.w, logDt);
    return vec3(cos(angle), 0.0, sin(angle)) * orbit.x * k;
  }
  // Sunlight reaching a planet falls as 1/r², softened for display.
  float sunlight(vec3 p) { return orbit.x == 0.0 ? 1.0 : pow(orbit.x / max(length(p), 1e-6), 1.2); }
`

const bodyVertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  ${TEAR_GLSL}
  ${ORBIT_GLSL}
  attribute vec3 color;
  attribute float px;
  uniform float uPixelRatio;
  uniform float uSun;
  uniform float uPlanets;
  varying vec3 vColor;
  void main() {
    vec3 p = planetAt(uLogDt);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    #include <logdepthbuf_vertex>
    gl_PointSize = px * uPixelRatio;
    vColor = color * sunlight(p) * redshiftTint(p) * (orbit.x == 0.0 ? uSun : uPlanets);
  }
`

const bodyFragment = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  uniform float uOpacity;
  varying vec3 vColor;
  void main() {
    #include <logdepthbuf_fragment>
    vec2 d = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(d, d);
    if (r2 > 1.0) discard;
    gl_FragColor = vec4(vColor * (exp(-r2 * 4.0) + 0.15 * exp(-r2 * 1.2)) * uOpacity, 1.0);
  }
`

const trailVertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  ${TEAR_GLSL}
  ${ORBIT_GLSL}
  attribute vec3 color;
  attribute float u;
  uniform float uTrail;
  varying vec3 vColor;
  void main() {
    float dt = pow(10.0, uLogDt);
    float window = min(pow(10.0, uLogDt + uTrail) - dt, 0.985 * orbit.z);
    vec3 p = planetAt(log(dt + u * window) / 2.30258509);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    #include <logdepthbuf_vertex>
    float fade = (1.0 - u) * (1.0 - u);
    vColor = color * fade * 0.8 * sunlight(p) * redshiftTint(p);
  }
`

const trailFragment = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  uniform float uOpacity;
  varying vec3 vColor;
  void main() {
    #include <logdepthbuf_fragment>
    gl_FragColor = vec4(vColor * uOpacity, 1.0);
  }
`

const TRAIL_POINTS = 200

function linear(hex: string) {
  const c = new Color(hex)
  return [c.r, c.g, c.b]
}

export function SolarSystem({ seed, redshift }: { seed: number; redshift: Texture }) {
  const group = useRef<Group>(null)
  const { bodies, trails } = useMemo(() => {
    const rng = createRng(deriveSeed(seed, 'big-rip-planets'))
    const orbits = PLANETS.map((p) => [
      p.a,
      p.name === 'Earth' ? EARTH_PHI : rng.range(0, Math.PI * 2),
      p.period,
      Math.log10(unbindAt(p.period)),
    ])
    const sun = blackbodyRgb(5772)

    const bodies = new BufferGeometry()
    const n = PLANETS.length + 1
    const orbit = new Float32Array(n * 4)
    const color = new Float32Array(n * 3)
    const px = new Float32Array(n)
    color.set(sun.map((c) => c * 9), 0)
    px[0] = 16
    PLANETS.forEach((p, i) => {
      orbit.set(orbits[i], (i + 1) * 4)
      color.set(linear(p.color).map((c) => c * 2.2), (i + 1) * 3)
      px[i + 1] = p.px * 1.6
    })
    bodies.setAttribute('position', new BufferAttribute(new Float32Array(n * 3), 3))
    bodies.setAttribute('orbit', new BufferAttribute(orbit, 4))
    bodies.setAttribute('color', new BufferAttribute(color, 3))
    bodies.setAttribute('px', new BufferAttribute(px, 1))

    const trails = new BufferGeometry()
    const segs = PLANETS.length * (TRAIL_POINTS - 1) * 2
    const tOrbit = new Float32Array(segs * 4)
    const tColor = new Float32Array(segs * 3)
    const tU = new Float32Array(segs)
    let v = 0
    PLANETS.forEach((p, i) => {
      const c = linear(p.color)
      for (let j = 0; j < TRAIL_POINTS - 1; j++) {
        for (const k of [j, j + 1]) {
          tOrbit.set(orbits[i], v * 4)
          tColor.set(c, v * 3)
          tU[v] = k / (TRAIL_POINTS - 1)
          v++
        }
      }
    })
    trails.setAttribute('position', new BufferAttribute(new Float32Array(segs * 3), 3))
    trails.setAttribute('orbit', new BufferAttribute(tOrbit, 4))
    trails.setAttribute('color', new BufferAttribute(tColor, 3))
    trails.setAttribute('u', new BufferAttribute(tU, 1))
    return { bodies, trails }
  }, [seed])

  const materials = useMemo(() => {
    const common = { transparent: true, depthWrite: false, blending: AdditiveBlending }
    return [
      new ShaderMaterial({
        uniforms: {
          ...tearUniforms(redshift),
          uOpacity: { value: 1 },
          uPixelRatio: { value: 1 },
          uSun: { value: 1 },
          uPlanets: { value: 1 },
        },
        vertexShader: bodyVertex,
        fragmentShader: bodyFragment,
        ...common,
      }),
      new ShaderMaterial({
        uniforms: { ...tearUniforms(redshift), uOpacity: { value: 1 }, uTrail: { value: 0 } },
        vertexShader: trailVertex,
        fragmentShader: trailFragment,
        ...common,
      }),
    ]
  }, [redshift])

  useEffect(
    () => () => {
      bodies.dispose()
      trails.dispose()
      for (const m of materials) m.dispose()
    },
    [bodies, trails, materials],
  )

  useFrame((state) => {
    const g = group.current
    if (!g) return
    const fade = viewBand(9.5, 16.5, 1)
    // The Sun shows from the galaxy view on, so the dive has something to aim at.
    const sunFade = viewBand(9.5, 20, 1)
    g.visible = sunFade > 0 && frame.p > 0.48 && frame.p < 0.68
    if (!g.visible) return
    placeGroup(g, 1, au, materials)
    const [body, trail] = materials
    body.uniforms.uSun.value = sunFade
    body.uniforms.uPlanets.value = fade
    body.uniforms.uPixelRatio.value = state.viewport.dpr
    trail.uniforms.uOpacity.value = fade
    trail.uniforms.uTrail.value = Math.max(0, logDtAt(Math.max(0, frame.p - 0.012)) - frame.logDt)
  })

  return (
    <group ref={group}>
      <lineSegments geometry={trails} material={materials[1]} frustumCulled={false} />
      <points geometry={bodies} material={materials[0]} frustumCulled={false} />
    </group>
  )
}
