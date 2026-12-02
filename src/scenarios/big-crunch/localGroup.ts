import { AdditiveBlending, BufferAttribute, BufferGeometry, Euler, Matrix4, ShaderMaterial, Vector3 } from 'three'
import { smoothstep } from '../../engine/mapping'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { createRng, deriveSeed } from '../../engine/random'
import { makeSpiralGalaxy } from '../../engine/universe/makeGalaxy'
import { ANDROMEDA } from './model'

// Our home: the Milky Way and Andromeda (units: Mpc). They fall together,
// pass close, swing back and merge into one red elliptical galaxy, as in
// van der Marel et al. 2012. Every star knows its place in both the disk it
// starts in and the merged galaxy, and blends between them, so the merger is
// a pure function of time and scrubs backwards cleanly.

export function buildLocalGroup(seed: number) {
  const rng = createRng(deriveSeed(seed, 'local-group'))
  // Disk scale lengths: Milky Way ~2.9 kpc, Andromeda ~5.3 kpc (Courteau et al. 2011).
  const milkyWay = makeSpiralGalaxy({ seed: deriveSeed(seed, 'milky-way'), stars: 60_000, scaleLength: 0.0029, pitch: 12 })
  const andromeda = makeSpiralGalaxy({
    seed: deriveSeed(seed, 'andromeda'),
    stars: 70_000,
    scaleLength: 0.0053,
    pitch: 14,
    bulgeFraction: 0.25,
  })

  // Andromeda arrives from a direction roughly across the line of sight of
  // the opening shot, tilted by a random amount.
  const angle = rng.range(-0.5, 0.5)
  const direction = new Vector3(Math.cos(angle), rng.range(-0.15, 0.2), -Math.sin(angle) - 0.4).normalize()
  const side = new Vector3().crossVectors(direction, new Vector3(0, 1, 0)).normalize()
  const tilt = new Matrix4().makeRotationFromEuler(
    new Euler(rng.range(0.6, 1.3), rng.range(0, Math.PI), rng.range(-0.4, 0.4)),
  )

  const count = milkyWay.count + andromeda.count
  const positions = new Float32Array(count * 3)
  const merged = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const oldColors = new Float32Array(count * 3)
  const sizes = new Float32Array(count)
  const hosts = new Float32Array(count)
  const delays = new Float32Array(count)
  const v = new Vector3()

  // Hernquist profile for the merged elliptical (scale radius ~4 kpc).
  const hernquist = 0.004
  for (let i = 0; i < count; i++) {
    const fromM31 = i >= milkyWay.count
    const cloud = fromM31 ? andromeda : milkyWay
    const j = fromM31 ? i - milkyWay.count : i
    v.fromArray(cloud.positions, j * 3)
    if (fromM31) v.applyMatrix4(tilt)
    v.toArray(positions, i * 3)
    colors.set(cloud.colors.subarray(j * 3, j * 3 + 3), i * 3)
    sizes[i] = cloud.sizes[j]
    hosts[i] = fromM31 ? 1 : 0
    delays[i] = rng.next()

    const s = Math.sqrt(Math.min(rng.next(), 0.985))
    const r = (hernquist * s) / (1 - s)
    const [dx, dy, dz] = rng.direction()
    merged.set([dx * r, dy * r * 0.7, dz * r], i * 3)
    // Star formation has stopped: only old, cool stars are left.
    const [cr, cg, cb] = blackbodyRgb(rng.range(3600, 5300))
    const light = rng.range(0.35, 0.95) * Math.exp(-r / 0.02)
    oldColors.set([cr * light, cg * light, cb * light], i * 3)
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('merged', new BufferAttribute(merged, 3))
  geometry.setAttribute('color', new BufferAttribute(colors, 3))
  geometry.setAttribute('oldColor', new BufferAttribute(oldColors, 3))
  geometry.setAttribute('size', new BufferAttribute(sizes, 1))
  geometry.setAttribute('host', new BufferAttribute(hosts, 1))
  geometry.setAttribute('delay', new BufferAttribute(delays, 1))

  const material = new ShaderMaterial({
    uniforms: {
      uCentre: { value: new Vector3() },
      uMerge: { value: 0 },
      uOpacity: { value: 1 },
      uMinPixels: { value: 1.2 },
      uViewportHeight: { value: 1000 },
      uPixelRatio: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 merged;
      attribute vec3 color;
      attribute vec3 oldColor;
      attribute float size;
      attribute float host;
      attribute float delay;
      uniform vec3 uCentre;
      uniform float uMerge;
      uniform float uMinPixels;
      uniform float uViewportHeight;
      uniform float uPixelRatio;
      varying vec3 vColor;
      varying float vDim;
      void main() {
        // Stars are pulled off their disks at different moments (tidal stripping).
        float m = smoothstep(delay * 0.55, delay * 0.55 + 0.45, uMerge);
        vec3 p = mix(position + host * uCentre, merged, m);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float px = size * projectionMatrix[1][1] * uViewportHeight * 0.5 / -mv.z;
        float minPx = uMinPixels * uPixelRatio; // CSS pixels
        // Unresolved stars dim with their size, on a gentle curve so a whole
        // galaxy seen from afar still glows.
        vDim = pow(clamp(px / minPx, 0.0, 1.0), 0.8);
        gl_PointSize = max(px, minPx);
        vColor = mix(color, oldColor, m);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying vec3 vColor;
      varying float vDim;
      void main() {
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0) discard;
        float core = exp(-r2 * 7.0);
        float halo = 0.12 * exp(-r2 * 2.0);
        gl_FragColor = vec4(vColor * (core + halo) * vDim * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })

  const centre = material.uniforms.uCentre.value as Vector3
  const { pericentreYears, mergedYears, distanceMpc } = ANDROMEDA

  /** Places Andromeda on its orbit at a time from now (years). */
  const update = (years: number) => {
    let r: number
    let phase: number
    if (years < pericentreYears) {
      // Radial infall that speeds up as the two fall together.
      const f = years / pericentreYears
      r = Math.max(distanceMpc * Math.cbrt(1 - f * f) ** 2, 0.03)
      phase = 1.2 * f ** 4
    } else {
      // Swing out after the first pass, then fall back in and merge.
      const f = Math.min((years - pericentreYears) / (mergedYears - pericentreYears), 1)
      r = 0.03 + 0.11 * Math.sin(Math.PI * f) * (1 - f * 0.3)
      phase = 1.2 + 2.6 * f
    }
    centre
      .copy(direction)
      .multiplyScalar(r * Math.cos(phase))
      .addScaledVector(side, r * Math.sin(phase))
    material.uniforms.uMerge.value = smoothstep(pericentreYears * 0.92, mergedYears * 1.05, years)
  }

  const dispose = () => {
    geometry.dispose()
    material.dispose()
  }

  return { geometry, material, update, dispose, direction, side, centre }
}
