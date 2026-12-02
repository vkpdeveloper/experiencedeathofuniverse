import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, BufferAttribute, BufferGeometry, Group, ShaderMaterial, Vector3 } from 'three'
import { createRng, deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import { stageTransition } from './escape'
import {
  escapeFactor,
  h2Omega,
  heliumOmega1,
  heliumOmega2,
  hydrogenOmega,
  progressAt,
  releaseTime,
  stretchK,
  timeAt,
} from './model'

// Stage D, in Bohr radii (5.3e-11 m): what is left of the star has cooled into
// hydrogen molecules and helium atoms. Around 24.7 trillion years the H2 bond
// lets go, at 26.0 the hydrogen electrons, at 26.2 and 26.5 the two helium
// electrons. The pull is the same in every direction, so a freed electron's
// cloud does not fly off to one side: it balloons outward as a thinning shell.

export const ATOMS_WINDOW = [0.628, 0.645, 0.762, 0.776] as const

const PER_ELECTRON = 11000
const H2_CENTER = new Vector3(-3.4, 0.9, -1.8)
/** Half the H2 bond length (0.74 angstrom = 1.40 Bohr radii). */
const HALF_BOND = 0.7

const release = (omega: number) => progressAt(releaseTime(omega))
const RELEASE = {
  bond: release(h2Omega),
  hydrogen: release(hydrogenOmega),
  helium1: release(heliumOmega1),
  helium2: release(heliumOmega2),
}

/** Radius sampled from a 1s orbital, density ~ exp(-2 Z r): a Gamma(3) distribution. */
function sample1s(rng: ReturnType<typeof createRng>, z: number) {
  const r = -(Math.log(1 - rng.next()) + Math.log(1 - rng.next()) + Math.log(1 - rng.next())) / (2 * z)
  const [dx, dy, dz] = rng.direction()
  return [dx * r, dy * r, dz * r]
}

function makeElectrons(seed: number) {
  const rng = createRng(deriveSeed(seed, 'electrons'))
  // [group, anchor, effective charge]: groups 0 = hydrogen electrons, 1/2 = helium's first/second.
  const electrons: [number, number, number][] = [
    [0, 1, 1.1],
    [0, 2, 1.1],
    [1, 0, 1.69],
    [2, 0, 1.69],
  ]
  const n = electrons.length * PER_ELECTRON
  const positions = new Float32Array(n * 3)
  const group = new Float32Array(n)
  const anchor = new Float32Array(n)
  const shade = new Float32Array(n)
  let i = 0
  for (const [g, a, z] of electrons) {
    for (let k = 0; k < PER_ELECTRON; k++, i++) {
      positions.set(sample1s(rng, z), i * 3)
      group[i] = g
      anchor[i] = a
      shade[i] = rng.range(0.6, 1.4)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('aGroup', new BufferAttribute(group, 1))
  geometry.setAttribute('aAnchor', new BufferAttribute(anchor, 1))
  geometry.setAttribute('aShade', new BufferAttribute(shade, 1))
  return geometry
}

function createElectronMaterial() {
  return new ShaderMaterial({
    uniforms: {
      uAnchor: { value: [new Vector3(), new Vector3(), new Vector3()] },
      uF: { value: [1, 1, 1] },
      uDim: { value: [1, 1, 1] },
      uOpacity: { value: 1 },
      uViewportHeight: { value: 1000 },
      uPixelRatio: { value: 1 },
      uSpin: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute float aGroup;
      attribute float aAnchor;
      attribute float aShade;
      uniform vec3 uAnchor[3];
      uniform float uF[3];
      uniform float uDim[3];
      uniform float uViewportHeight;
      uniform float uPixelRatio;
      uniform float uSpin;
      varying float vLight;
      void main() {
        int g = int(aGroup + 0.5);
        // An orbital is a standing wave, not a moving thing; the slow churn
        // (each sample circling at its own rate) keeps the cloud alive on screen
        // without changing its density.
        float a = uSpin * (aShade - 1.0) * 2.5;
        vec3 q = vec3(cos(a) * position.x - sin(a) * position.z, position.y, sin(a) * position.x + cos(a) * position.z);
        vec3 p = uAnchor[int(aAnchor + 0.5)] + q * uF[g];
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float px = 0.05 * projectionMatrix[1][1] * uViewportHeight * 0.5 / max(-mv.z, 1e-6);
        float minPx = 1.5 * uPixelRatio;
        gl_PointSize = max(px, minPx);
        vLight = aShade * uDim[g] * min(1.0, px / minPx);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying float vLight;
      void main() {
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0) discard;
        // Electrons have no colour of their own; a cool neutral reads as "charge cloud".
        gl_FragColor = vec4(vec3(0.42, 0.6, 1.0) * 0.11 * vLight * exp(-r2 * 3.0) * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

/** Bright, warm points for the nuclei, far smaller than a pixel at this scale. */
export function createNucleusPointMaterial(px = 9) {
  return new ShaderMaterial({
    uniforms: { uOpacity: { value: 1 }, uPx: { value: px }, uPixelRatio: { value: 1 } },
    vertexShader: /* glsl */ `
      uniform float uPx;
      uniform float uPixelRatio;
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = uPx * uPixelRatio;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      void main() {
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0) discard;
        gl_FragColor = vec4(vec3(1.0, 0.78, 0.52) * (2.2 * exp(-r2 * 9.0) + 0.25 * exp(-r2 * 2.5)) * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

export function Atoms() {
  const group = useRef<Group>(null)
  const res = useMemo(() => {
    const rng = createRng(deriveSeed(sessionSeed, 'h2-axis'))
    const nuclei = new BufferGeometry()
    nuclei.setAttribute('position', new BufferAttribute(new Float32Array(9), 3))
    return {
      electrons: makeElectrons(sessionSeed),
      electronMaterial: createElectronMaterial(),
      nuclei,
      nucleusMaterial: createNucleusPointMaterial(),
      axis: new Vector3(...rng.direction()).add(new Vector3(0, 0, 1.2)).normalize(),
    }
  }, [])

  useEffect(
    () => () => {
      res.electrons.dispose()
      res.electronMaterial.dispose()
      res.nuclei.dispose()
      res.nucleusMaterial.dispose()
    },
    [res],
  )

  useFrame((state) => {
    const p = getProgress()
    const g = group.current
    if (!g) return
    const stage = stageTransition(p, ...ATOMS_WINDOW)
    g.visible = stage.visible
    if (!stage.visible) return
    g.scale.setScalar(stage.scale)
    const t = timeAt(p)
    const k = stretchK(p)
    const folds = (from: number) => (p >= from ? k - stretchK(from) : 0)

    const bond = escapeFactor(p, t, h2Omega, RELEASE.bond)
    const [heAnchor, ha, hb] = res.electronMaterial.uniforms.uAnchor.value as Vector3[]
    heAnchor.set(0, 0, 0)
    ha.copy(H2_CENTER).addScaledVector(res.axis, HALF_BOND * bond)
    hb.copy(H2_CENTER).addScaledVector(res.axis, -HALF_BOND * bond)

    const f = res.electronMaterial.uniforms.uF.value as number[]
    const dim = res.electronMaterial.uniforms.uDim.value as number[]
    f[0] = escapeFactor(p, t, hydrogenOmega, RELEASE.hydrogen)
    f[1] = escapeFactor(p, t, heliumOmega1, RELEASE.helium1)
    // With one electron gone, the second feels the full Z = 2 and its cloud tightens by 1.69/2.
    const tighten = 1 - (1 - 1.69 / 2) * (1 - Math.exp(-2 * folds(RELEASE.helium1)))
    f[2] = escapeFactor(p, t, heliumOmega2, RELEASE.helium2) * tighten
    // A ballooning cloud spreads its charge over a growing shell, so it fades.
    dim[0] = Math.exp(-0.5 * folds(RELEASE.hydrogen))
    dim[1] = Math.exp(-0.5 * folds(RELEASE.helium1))
    dim[2] = Math.exp(-0.5 * folds(RELEASE.helium2))
    res.electronMaterial.uniforms.uOpacity.value = stage.opacity
    res.electronMaterial.uniforms.uViewportHeight.value = state.size.height * state.viewport.dpr
    res.electronMaterial.uniforms.uPixelRatio.value = state.viewport.dpr
    res.electronMaterial.uniforms.uSpin.value = p * 60

    const pos = res.nuclei.getAttribute('position') as BufferAttribute
    pos.setXYZ(0, heAnchor.x, heAnchor.y, heAnchor.z)
    pos.setXYZ(1, ha.x, ha.y, ha.z)
    pos.setXYZ(2, hb.x, hb.y, hb.z)
    pos.needsUpdate = true
    res.nucleusMaterial.uniforms.uOpacity.value = stage.opacity
    res.nucleusMaterial.uniforms.uPixelRatio.value = state.viewport.dpr
  })

  return (
    <group ref={group}>
      <points geometry={res.electrons} material={res.electronMaterial} frustumCulled={false} />
      <points geometry={res.nuclei} material={res.nucleusMaterial} frustumCulled={false} />
    </group>
  )
}
