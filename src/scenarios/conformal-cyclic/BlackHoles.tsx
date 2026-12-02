import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import {
  AdditiveBlending,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  PlaneGeometry,
  ShaderMaterial,
} from 'three'
import { BB_GLSL, createBlackbodyTexture } from './blackbodyLut'
import { blackHoles, BhKind, lastHole } from './catalog'
import { frame } from './director'

// Every black hole in this patch, drawn at its comoving position (the growth of
// space divided out, as in Penrose's diagrams). Real horizons would be far
// below a pixel, so each is shown as a small ring of light. As a hole shrinks
// its Hawking temperature rises (T ~ 1/M), so the ring tightens and warms from
// red to blue in its last few decades of time, then ends in a burst. What is
// left is a Hawking point: in CCC all of its energy lands on one point of the
// crossover. The very last hole is drawn larger: the camera goes to watch it.

export const FOLD_RADIUS = 400

function buildGeometry() {
  const n = blackHoles.length
  const offsets = new Float32Array(n * 3)
  const sizes = new Float32Array(n)
  const taus = new Float32Array(n)
  const kinds = new Float32Array(n)
  blackHoles.forEach((b, i) => {
    offsets.set(b.position, i * 3)
    taus[i] = b.logTau
    kinds[i] = b.kind
    sizes[i] =
      b === lastHole
        ? 16
        : b.kind === BhKind.Cluster
          ? 9
          : b.kind === BhKind.Stellar
            ? 1.4
            : 2 + 2.5 * Math.max(0, (b.logMass - 6) / 3.5)
  })
  const g = new InstancedBufferGeometry()
  const quad = new PlaneGeometry(1, 1)
  g.index = quad.index
  g.setAttribute('position', quad.getAttribute('position'))
  g.setAttribute('uv', quad.getAttribute('uv'))
  g.setAttribute('offset', new InstancedBufferAttribute(offsets, 3))
  g.setAttribute('bhSize', new InstancedBufferAttribute(sizes, 1))
  g.setAttribute('tau', new InstancedBufferAttribute(taus, 1))
  g.setAttribute('kind', new InstancedBufferAttribute(kinds, 1))
  g.instanceCount = n
  quad.dispose()
  return g
}

function createMaterial() {
  return new ShaderMaterial({
    uniforms: {
      uBlackbody: { value: createBlackbodyTexture() },
      uLogT: { value: 10 },
      uReveal: { value: 0 },
      uHomeReveal: { value: 0 },
      uHomeGrow: { value: 0 },
      uFold: { value: 0 },
      uHandover: { value: 1 },
      uMemory: { value: 1 },
      uHideHome: { value: 0 },
      uFoldRadius: { value: FOLD_RADIUS },
      uViewportHeight: { value: 1000 },
      uPixelRatio: { value: 1 },
    },
    vertexShader: /* glsl */ `
      ${BB_GLSL}
      attribute vec3 offset;
      attribute float bhSize;
      attribute float tau;
      attribute float kind;
      uniform float uLogT;
      uniform float uReveal;
      uniform float uHomeReveal;
      uniform float uHomeGrow;
      uniform float uFold;
      uniform float uHandover;
      uniform float uMemory;
      uniform float uHideHome;
      uniform float uFoldRadius;
      uniform float uViewportHeight;
      uniform float uPixelRatio;
      varying vec2 vUv;
      varying vec3 vRing;
      varying vec3 vFlash;
      varying vec3 vEmber;
      void main() {
        bool home = kind > 2.5;
        bool stellar = kind > 1.5 && kind < 2.5;
        float reveal = home ? max(uHomeReveal, uReveal) : uReveal;
        float x = uLogT - tau;
        float alive = 1.0 - step(0.0, x);
        bool cluster = kind > 0.5 && kind < 1.5;
        float heat = smoothstep(cluster ? -4.0 : -2.5, 0.0, x) * alive;
        float flash = x >= 0.0 ? exp(-x / (stellar ? 0.15 : 0.5)) : 0.0;
        float after = x >= 0.0 ? smoothstep(0.0, 0.8, x) : 0.0;

        vRing = blackbody(mix(3.0, 4.6, heat)) * (stellar ? 0.35 + 1.2 * heat : 1.3 + 2.2 * heat * heat) * alive * reveal;
        vFlash = blackbody(4.8) * (stellar ? 1.6 : 4.0) * flash * reveal;
        vEmber = stellar ? vec3(0.0) : blackbody(3.6) * 2.0 * after * uHandover * uMemory * (home ? 1.0 - uHideHome : 1.0) * reveal;

        float worldSize = home ? mix(0.0024, 2.2, uHomeGrow) : bhSize;
        // A hole shrinks as it evaporates, then the burst spreads from it.
        worldSize *= (1.0 - 0.6 * heat * heat) * (1.0 + 3.5 * flash);
        vec3 dir = dot(offset, offset) > 1e-8 ? normalize(offset) : vec3(0.0);
        vec3 center = mix(offset, dir * uFoldRadius, uFold);

        vec4 mv = modelViewMatrix * vec4(center, 1.0);
        float px = worldSize * projectionMatrix[1][1] * uViewportHeight * 0.5 / max(-mv.z, 1e-6);
        // At least 3 CSS px, so phones (dpr 3) show the same rings as desktops.
        float minPx = 3.0 * uPixelRatio;
        float flux = clamp(px / minPx, 0.0, 1.0);
        float scale = max(px, minPx) / max(px, 1e-6);
        vRing *= flux;
        vEmber *= sqrt(flux);
        vFlash *= sqrt(flux);
        mv.xy += position.xy * worldSize * scale;
        gl_Position = projectionMatrix * mv;
        if (mv.z > 0.0 || reveal < 0.001) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        vUv = uv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vRing;
      varying vec3 vFlash;
      varying vec3 vEmber;
      void main() {
        vec2 d = vUv * 2.0 - 1.0;
        float r = length(d);
        if (r > 1.0) discard;
        // A razor-thin rim around a black disc, inside a corona that falls
        // away fast: an eclipse, not a drawn ring.
        float rim = exp(-pow((r - 0.3) / 0.022, 2.0));
        float corona = 0.34 * pow(0.3 / max(r, 0.3), 3.2) * (1.0 - smoothstep(0.6, 1.0, r));
        float ring = (0.9 * rim + corona) * smoothstep(0.25, 0.3, r);
        float flash = exp(-r * r * 9.0) + 0.2 * exp(-r * r * 2.5) * (1.0 - r);
        float ember = exp(-r * r * 16.0) + 0.25 * exp(-r * r * 4.0);
        gl_FragColor = vec4(vRing * ring + vFlash * flash + vEmber * ember, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: AdditiveBlending,
  })
}

export function BlackHoles() {
  const geometry = useMemo(() => buildGeometry(), [])
  const material = useMemo(() => createMaterial(), [])
  useEffect(
    () => () => {
      geometry.dispose()
      material.uniforms.uBlackbody.value.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useFrame((state) => {
    const u = material.uniforms
    u.uLogT.value = frame.logAge
    u.uReveal.value = frame.reveal
    u.uHomeReveal.value = frame.homeReveal
    u.uHomeGrow.value = frame.homeGrow
    u.uFold.value = frame.fold
    u.uHandover.value = frame.handover
    u.uMemory.value = frame.memory
    u.uHideHome.value = frame.hideHome
    u.uViewportHeight.value = state.size.height * state.viewport.dpr
    u.uPixelRatio.value = state.viewport.dpr
  })

  return <mesh geometry={geometry} material={material} frustumCulled={false} />
}
