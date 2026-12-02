import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, ShaderMaterial, type Points } from 'three'
import { keyframes } from '../../engine/mapping'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { createRng, deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { makeSpiralGalaxy } from '../../engine/universe/makeGalaxy'
import { frame } from './director'
import { AGE_NOW_YEARS } from './physics'

// Our galaxy (units: Mpc, so 0.0035 = 3.5 kpc disk scale length). Each star
// carries the cosmic age at which it dies: hot stars burn out fast, red dwarfs
// last up to ~10^13-10^14 years (Laughlin, Bodenheimer & Adams 1997; Dyson 1979).
// Dead stars become fading remnants; from ~10^15 years close encounters fling
// most of them out of the galaxy and drop the rest into the central black hole
// (~10^19 years, Dyson 1979). Meanwhile, rare collisions still make light:
// brown dwarfs merging into new red dwarfs and white dwarfs merging into
// supernovae (Adams & Laughlin 1997). Their rate here is hugely exaggerated so
// the dark, dissolving galaxy keeps sparkling.

/** log10 main-sequence lifetime (years) against surface temperature (K). */
const logLifetime = keyframes([
  [2600, 13.9],
  [3400, 13.0],
  [3900, 11.8],
  [4500, 11.0],
  [5200, 10.4],
  [5772, 10.0],
  [6500, 9.6],
  [8000, 9.1],
  [10000, 8.6],
  [30000, 6.8],
])

// Invert colour -> temperature via the blue/red ratio of the blackbody colour.
const ratioTable = Array.from({ length: 200 }, (_, i) => {
  const t = 2500 + i * 25
  const [r, , b] = blackbodyRgb(t)
  return [b / r, t] as const
})
const temperatureFromColor = (r: number, b: number) => {
  const ratio = b / Math.max(r, 1e-6)
  let best = ratioTable[0]
  for (const row of ratioTable) if (Math.abs(row[0] - ratio) < Math.abs(best[0] - ratio)) best = row
  return best[1]
}

function buildGalaxy() {
  const cloud = makeSpiralGalaxy({ seed: deriveSeed(sessionSeed, 'ccc-home'), stars: 90_000, scaleLength: 0.0035 })
  const rng = createRng(deriveSeed(sessionSeed, 'ccc-home-fates'))
  const death = new Float32Array(cloud.count)
  const fate = new Float32Array(cloud.count)
  // (log10 age of a collision flare, 1 = new red dwarf / 2 = supernova), or 0.
  const flare = new Float32Array(cloud.count * 2)
  for (let i = 0; i < cloud.count; i++) {
    let remaining: number
    if (cloud.kinds[i] === 0) {
      const life = 10 ** logLifetime(temperatureFromColor(cloud.colors[i * 3], cloud.colors[i * 3 + 2]))
      remaining = Math.max(1e7, life - rng.next() * Math.min(life, 1.2e10))
    } else {
      // Young arm stars stand in for ongoing star formation, which dims as the
      // gas runs out over the next ~10^10-10^12 years.
      remaining = 10 ** rng.range(9.2, 11.6)
    }
    death[i] = Math.log10(AGE_NOW_YEARS + remaining)
    // ~90% evaporate out of the galaxy, the rest sink into the centre.
    fate[i] = rng.next() < 0.9 ? rng.range(2, 14) : -1
    if (rng.next() < 0.14) {
      flare[i * 2] = rng.range(14.1, 19.4)
      flare[i * 2 + 1] = rng.next() < 0.12 ? 2 : 1
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(cloud.positions, 3))
  g.setAttribute('color', new BufferAttribute(cloud.colors, 3))
  g.setAttribute('size', new BufferAttribute(cloud.sizes, 1))
  g.setAttribute('death', new BufferAttribute(death, 1))
  g.setAttribute('fate', new BufferAttribute(fate, 1))
  g.setAttribute('flare', new BufferAttribute(flare, 2))
  return g
}

function createMaterial() {
  return new ShaderMaterial({
    uniforms: {
      uLogT: { value: 10 },
      uViewportHeight: { value: 1000 },
      uPixelRatio: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute float size;
      attribute vec3 color;
      attribute float death;
      attribute float fate;
      attribute vec2 flare;
      uniform float uLogT;
      uniform float uViewportHeight;
      uniform float uPixelRatio;
      varying vec3 vColor;
      varying float vDim;
      void main() {
        float dead = step(death, uLogT);
        // Swelling into a red giant just before the end.
        float giant = smoothstep(death - 0.04, death, uLogT) * (1.0 - dead);
        float peak = max(max(color.r, color.g), color.b);
        vec3 alive = mix(color * 1.5, vec3(1.0, 0.5, 0.22) * peak * 3.2, giant);
        // White dwarf remnant, cooling toward black. Real black dwarfs are
        // invisible; these embers are kept far brighter so the dissolve reads.
        float cool = clamp((uLogT - death) / 2.5, 0.0, 1.0);
        vec3 remnant = mix(vec3(0.62, 0.7, 1.0) * 1.3, vec3(1.0, 0.3, 0.08) * 2.4, cool);
        remnant *= 1.0 - smoothstep(19.2, 19.9, uLogT);
        vColor = mix(alive, remnant, dead);
        float f = flare.y > 0.0 ? exp(-abs(uLogT - flare.x) / 0.09) : 0.0;
        vColor += (flare.y > 1.5 ? vec3(0.75, 0.85, 1.0) * 14.0 : vec3(1.0, 0.42, 0.12) * 5.0) * f;

        float s = smoothstep(14.5, 19.5, uLogT);
        vec3 p = fate > 0.0 ? position * (1.0 + fate * s * s) : position * (1.0 - s);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float px = size * projectionMatrix[1][1] * uViewportHeight * 0.5 / -mv.z;
        // Minimum 1.2 CSS px; smaller stars dim instead of growing (flux conserved).
        // Dead stars keep a larger minimum (exaggerated) so the dispersing cloud reads.
        float minPx = (1.2 + 1.0 * dead) * uPixelRatio;
        vDim = clamp(px / minPx, 0.0, 1.0);
        vDim *= vDim;
        gl_PointSize = max(px, minPx) * (1.0 + (flare.y > 1.5 ? 5.0 : 2.0) * f);
        vDim = max(vDim, f);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vDim;
      void main() {
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0) discard;
        float core = exp(-r2 * 7.0) + 0.12 * exp(-r2 * 2.0);
        gl_FragColor = vec4(vColor * core * vDim, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

export function HomeGalaxy() {
  const geometry = useMemo(() => buildGalaxy(), [])
  const material = useMemo(() => createMaterial(), [])
  const points = useRef<Points>(null)
  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useFrame((state) => {
    material.uniforms.uLogT.value = frame.logAge
    material.uniforms.uViewportHeight.value = state.size.height * state.viewport.dpr
    material.uniforms.uPixelRatio.value = state.viewport.dpr
    const m = points.current
    if (!m) return
    m.visible = frame.logAge < 19.9
    // A slow, steady spin so the disc is never still. The real galaxy turns
    // once per ~230 Myr, far too fast to show at these time steps.
    m.rotation.y = -7 * frame.p
  })

  return (
    <group rotation={[0.35, 0.4, 0.1]}>
      <points geometry={geometry} material={material} ref={points} frustumCulled={false} />
    </group>
  )
}
