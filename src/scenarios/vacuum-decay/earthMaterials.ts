import { AdditiveBlending, Color, FrontSide, ShaderMaterial, Vector3 } from 'three'
import { blackbodyRgb } from '../../engine/physics/blackbody'

// Earth, its atmosphere, the Sun and the night sky for the last chapter.
// These meshes share the depth buffer, so their shaders use three's
// logarithmic-depth chunks to match the engine's log depth buffer.

const NOISE_GLSL = /* glsl */ `
  float hash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float noise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }
  float fbm(vec3 p) {
    float a = 0.5;
    float s = 0.0;
    for (int i = 0; i < 6; i++) {
      s += a * noise(p);
      p = p * 2.03 + vec3(1.7, 9.2, 3.1);
      a *= 0.5;
    }
    return s;
  }
`

/** Procedural Earth: continents, ice caps, clouds, sun glint, city lights. */
export function createEarthMaterial(sunDirection: Vector3) {
  return new ShaderMaterial({
    uniforms: { uSunDir: { value: sunDirection }, uSeed: { value: new Vector3(3.1, 7.4, 1.3) } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vObj;
      varying vec3 vNormal;
      varying vec3 vWorld;
      void main() {
        vObj = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uSunDir;
      uniform vec3 uSeed;
      varying vec3 vObj;
      varying vec3 vNormal;
      varying vec3 vWorld;
      ${NOISE_GLSL}
      void main() {
        #include <logdepthbuf_fragment>
        vec3 p = vObj;
        vec3 n = normalize(vNormal);
        vec3 v = normalize(cameraPosition - vWorld);
        float lat = abs(p.y);

        vec3 q = p * 1.7 + uSeed;
        float warp = fbm(q * 1.3);
        float cont = fbm(q + warp * 0.9);
        float land = smoothstep(0.545, 0.56, cont);
        float coast = smoothstep(0.50, 0.545, cont) * (1.0 - land);

        float dry = fbm(p * 3.0 + 11.0);
        float ridge = fbm(p * 9.0 + 5.0);
        vec3 forest = vec3(0.035, 0.07, 0.025);
        vec3 grass = vec3(0.09, 0.11, 0.04);
        vec3 desert = vec3(0.36, 0.26, 0.14);
        vec3 ground = mix(forest, grass, smoothstep(0.4, 0.6, ridge));
        ground = mix(ground, desert, smoothstep(0.5, 0.62, dry) * (1.0 - smoothstep(0.55, 0.75, lat)));
        vec3 ocean = mix(vec3(0.004, 0.016, 0.05), vec3(0.01, 0.06, 0.1), coast);
        vec3 surface = mix(ocean, ground, land);
        float ice = smoothstep(0.82, 0.88, lat + (fbm(p * 6.0) - 0.5) * 0.12);
        surface = mix(surface, vec3(0.75, 0.78, 0.82), ice);

        vec3 cq = p * 2.6 + vec3(0.0, 4.0, 0.0);
        float clouds = fbm(cq + fbm(cq * 1.8) * 1.2);
        clouds = smoothstep(0.47, 0.7, clouds) * (0.75 + 0.25 * smoothstep(0.2, 0.6, lat));
        surface = mix(surface, vec3(0.82), clouds);

        float ndl = dot(n, uSunDir);
        float day = max(ndl, 0.0);
        // Warm the terminator, where sunlight crosses the most air.
        vec3 sunColor = mix(vec3(1.0, 0.55, 0.3), vec3(1.0), smoothstep(0.0, 0.25, ndl));
        vec3 col = surface * day * sunColor * 2.6;

        vec3 h = normalize(uSunDir + v);
        float glint = pow(max(dot(n, h), 0.0), 220.0) * (1.0 - land) * (1.0 - clouds) * step(0.0, ndl);
        col += vec3(1.0, 0.9, 0.75) * glint * 0.7;

        // City lights: fine specks, clustered, mostly near coasts.
        float inland = smoothstep(0.56, 0.62, cont);
        float city = smoothstep(0.72, 0.9, noise(p * 260.0)) * smoothstep(0.45, 0.75, fbm(p * 18.0 + 2.0)) * (1.0 - 0.7 * inland);
        float night = smoothstep(0.05, -0.15, ndl);
        col += vec3(1.0, 0.6, 0.25) * city * land * (1.0 - ice) * (1.0 - clouds * 0.9) * night * 0.4;

        float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
        col += vec3(0.12, 0.28, 0.7) * fres * smoothstep(-0.2, 0.4, ndl) * 0.9;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })
}

/** Thin blue limb of scattered sunlight around the Earth. */
export function createAtmosphereMaterial(sunDirection: Vector3) {
  return new ShaderMaterial({
    uniforms: { uSunDir: { value: sunDirection } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vNormal;
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uSunDir;
      varying vec3 vNormal;
      varying vec3 vWorld;
      void main() {
        #include <logdepthbuf_fragment>
        vec3 n = normalize(vNormal);
        vec3 v = normalize(cameraPosition - vWorld);
        float mu = max(dot(n, v), 0.0);
        float limb = pow(1.0 - mu, 4.0);
        float lit = smoothstep(-0.35, 0.45, dot(n, uSunDir));
        // Forward scattering brightens the limb near the Sun.
        float forward = pow(max(dot(-v, uSunDir), 0.0), 6.0);
        vec3 col = vec3(0.22, 0.45, 1.0) * limb * lit * (1.4 + 2.5 * forward);
        col += vec3(1.0, 0.5, 0.25) * limb * smoothstep(-0.2, 0.0, dot(n, uSunDir)) * smoothstep(0.2, 0.0, dot(n, uSunDir)) * 0.5;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: FrontSide,
  })
}

const SUN_TEMPERATURE = 5772 // K, IAU 2015 nominal solar effective temperature

/** The Sun's photosphere: blackbody colour with limb darkening. */
export function createSunMaterial() {
  const [r, g, b] = blackbodyRgb(SUN_TEMPERATURE)
  return new ShaderMaterial({
    uniforms: { uColor: { value: new Color(r, g, b).multiplyScalar(14) } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vNormal;
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uColor;
      varying vec3 vNormal;
      varying vec3 vWorld;
      void main() {
        #include <logdepthbuf_fragment>
        float mu = max(dot(normalize(vNormal), normalize(cameraPosition - vWorld)), 0.0);
        gl_FragColor = vec4(uColor * (0.4 + 0.6 * mu), 1.0);
      }
    `,
  })
}

/** Soft glare around the Sun: a camera-facing quad, hidden by Earth via depth. */
export function createGlowMaterial(size: number) {
  const [r, g, b] = blackbodyRgb(SUN_TEMPERATURE)
  return new ShaderMaterial({
    uniforms: { uColor: { value: new Color(r, g, b) }, uSize: { value: size } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      uniform float uSize;
      varying vec2 vUv;
      void main() {
        vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        mv.xy += position.xy * uSize;
        vUv = position.xy * 2.0;
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uColor;
      varying vec2 vUv;
      void main() {
        #include <logdepthbuf_fragment>
        float r = length(vUv);
        float g = 0.5 * exp(-r * 9.0) + 0.06 * exp(-r * 3.0);
        gl_FragColor = vec4(uColor * g * (1.0 - smoothstep(0.85, 1.0, r)), 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

/** Engine sky stars, but depth-tested so Earth hides the stars behind it. */
export function createEarthSkyMaterial() {
  return new ShaderMaterial({
    uniforms: { uOpacity: { value: 1 }, uPixelRatio: { value: 1 } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec3 color;
      attribute float size;
      uniform float uPixelRatio;
      varying vec3 vColor;
      void main() {
        gl_Position = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0);
        gl_PointSize = size * uPixelRatio;
        vColor = color;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      uniform float uOpacity;
      varying vec3 vColor;
      void main() {
        #include <logdepthbuf_fragment>
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0) discard;
        gl_FragColor = vec4(vColor * exp(-r2 * 5.0) * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}
