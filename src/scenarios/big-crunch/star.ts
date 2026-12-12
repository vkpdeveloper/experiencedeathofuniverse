import { noiseTexture } from '../../engine/universe/noise'
import { photosphere } from '../../engine/universe/photosphere'
import { AdditiveBlending, BufferAttribute, BufferGeometry, ShaderMaterial, SphereGeometry, type Texture } from 'three'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { createRng, deriveSeed } from '../../engine/random'
import { sampleStellarTemperature } from '../../engine/universe/makeGalaxy'
import { blackbodyGlsl } from './light'
import { simplexGlsl } from './noise'

/**
 * One ordinary star, seen from a few of its own radii (units: stellar radii).
 * Its disc is drawn at its surface temperature on the same exposure as the
 * sky, so when the sky passes the star's temperature the star vanishes into
 * it, and when the sky gets hotter still the star shows as a dark disc.
 */
export function createStar(lut: Texture) {
  const geometry = new SphereGeometry(1, 96, 64)
  const material = new ShaderMaterial({
    uniforms: {
      uNoise: { value: noiseTexture() },
      uLut: { value: lut },
      uLogT: { value: 3.76 },
      uBrightness: { value: 0.4 },
      uSlope: { value: 4 },
      uOpacity: { value: 1 },
      uTime: { value: 0 },
      uBoil: { value: 0 },
      uHeated: { value: 0 },
      uSkyLogT: { value: 0 },
      uSkyBrightness: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vSurface;
      varying vec3 vView;
      void main() {
        vSurface = position;
        vNormal = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vView = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uLut;
      uniform float uLogT;
      uniform float uBrightness;
      uniform float uSlope;
      uniform float uOpacity;
      uniform float uTime;
      uniform float uBoil;
      uniform float uHeated;
      uniform float uSkyLogT;
      uniform float uSkyBrightness;
      varying vec3 vNormal;
      varying vec3 vSurface;
      varying vec3 vView;
      ${photosphere}
      ${simplexGlsl}
      ${blackbodyGlsl}
      void main() {
        float mu = clamp(dot(normalize(vNormal), normalize(vView)), 0.0, 1.0);
        // Solar limb darkening (linear law, u = 0.6): the edge shows cooler, higher layers.
        float limb = 1.0 - 0.6 * (1.0 - mu);
        // Granulation: convection cells a few percent hotter or cooler. When
        // the star boils, the cells grow large and violent.
        vec3 p = normalize(vSurface);
        float cells = snoise(p * mix(26.0, 9.0, uBoil) + vec3(0.0, 0.0, uTime * 0.04));
        cells += 0.5 * snoise(p * mix(60.0, 20.0, uBoil) - vec3(uTime * 0.05));
        // Once the sky outshines it the disc is a silhouette: its cells stop reading.
        float ripple = cells * mix(0.035, 0.12, uBoil) * (1.0 - 0.9 * uHeated);
        float temp = pow(limb, 0.25) * (1.0 + ripple);
        vec3 col = blackbody(uLogT + 0.4342945 * log(temp)) * uBrightness * limb * pow(1.0 + ripple, uSlope);
        float heat;
        float light = convectionLight(p, uTime, heat);
        col *= mix(.26 + .62 * light, 1., uHeated);
        // Once the sky is hotter than the star, it cooks the star from outside:
        // the outer layers glow at nearly the sky's temperature, so the dark
        // disc gets a burning rim that boils into the sky.
        // Broad and uneven: fine detail here would read as dimples on the dark disc.
        float flare = 0.5 + 0.5 * snoise(p * 2.2 + vec3(uTime * 0.25, 0.0, 0.0));
        float rim = pow(1.0 - mu, mix(3.0, 2.2, uHeated)) * (0.7 + 0.6 * flare);
        vec3 outside = blackbody(uSkyLogT + 0.05) * uSkyBrightness * 1.6;
        col = mix(col, outside, clamp(uHeated * rim, 0.0, 1.0));
        gl_FragColor = vec4(col * uOpacity, uOpacity);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
  })
  return { geometry, material }
}

/**
 * The sea of stars that galaxies dissolve into, at infinity (directions only).
 * Uniform over the sky because by then there are no galaxies left to make a
 * band. `rank` lets more stars appear as space packs them closer.
 */
export function createStarSea(seed: number, count = 60_000) {
  const rng = createRng(deriveSeed(seed, 'star-sea'))
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const sizes = new Float32Array(count)
  const ranks = new Float32Array(count)
  const drifts = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    const [x, y, z] = rng.direction()
    positions.set([x * 100, y * 100, z * 100], i * 3)
    // Each star has its own motion across the sky (they move at thousands of
    // km/s once the galaxies have dissolved, Rees 1969).
    const [dx, dy, dz] = rng.direction()
    const speed = 100 * (0.3 + rng.next())
    drifts.set([dx * speed, dy * speed, dz * speed], i * 3)
    const [r, g, b] = blackbodyRgb(sampleStellarTemperature(rng.next))
    const flux = 0.08 + 2.4 * rng.next() ** 10
    colors.set([r * flux, g * flux, b * flux], i * 3)
    sizes[i] = 1.4 + Math.min(flux, 1.5) * 2.4
    ranks[i] = rng.next()
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('color', new BufferAttribute(colors, 3))
  geometry.setAttribute('size', new BufferAttribute(sizes, 1))
  geometry.setAttribute('rank', new BufferAttribute(ranks, 1))
  geometry.setAttribute('drift', new BufferAttribute(drifts, 3))

  const material = new ShaderMaterial({
    uniforms: {
      uOpacity: { value: 0 },
      uReveal: { value: 0 },
      uBoost: { value: 1 },
      uDrift: { value: 0 },
      uPixelRatio: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 color;
      attribute float size;
      attribute float rank;
      attribute vec3 drift;
      uniform float uDrift;
      uniform float uPixelRatio;
      uniform float uReveal;
      uniform float uBoost;
      varying vec3 vColor;
      void main() {
        gl_Position = projectionMatrix * vec4(mat3(modelViewMatrix) * (position + drift * uDrift), 1.0);
        float shown = 1.0 - smoothstep(uReveal - 0.05, uReveal, rank);
        gl_PointSize = size * uPixelRatio * shown;
        vColor = color * uBoost * shown;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying vec3 vColor;
      void main() {
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0) discard;
        gl_FragColor = vec4(vColor * exp(-r2 * 5.0) * uOpacity, 1.0);
      }
    `,
    depthTest: false,
    depthWrite: false,
    blending: AdditiveBlending,
  })
  return { geometry, material }
}
