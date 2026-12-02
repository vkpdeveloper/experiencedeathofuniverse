import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { BackSide, type Mesh, ShaderMaterial, SphereGeometry, Vector2 } from 'three'
import { blackbodyGlsl, createBlackbodyLut } from './light'
import { simplexGlsl } from './noise'

/**
 * The background glow of the Big Bang (the CMB), blueshifted by the collapse.
 * A sphere glued to the camera, coloured as a blackbody at the sky
 * temperature. The ripples are real temperature differences (a lumpy collapse
 * heats unevenly, Rees 1969), shown through the same exposure curve as the
 * rest of the scene, so a cooler patch reads darker and redder. Their shapes
 * are a look, not a simulation: glowing veins while the sky smoulders,
 * boiling cells like a star's surface once it is as hot as one, and torn
 * threads streaming into the point ahead at the end.
 */
export function createSkyMaterial() {
  return new ShaderMaterial({
    uniforms: {
      uLut: { value: createBlackbodyLut() },
      uLogT: { value: 0 },
      uBrightness: { value: 0 },
      uSlope: { value: 0 },
      uRipple: { value: 0.1 },
      uHue: { value: 1 },
      uZoom: { value: 0 },
      uFilaments: { value: 0 },
      uBoil: { value: 0 },
      uFlow: { value: 0 },
      uInfall: { value: 0 },
      uFall: { value: 0 },
      uSurge: { value: 0 },
      uIris: { value: 2 },
      uPoint: { value: 0 },
      uResolution: { value: new Vector2(1, 1) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uLut;
      uniform float uLogT;
      uniform float uBrightness;
      uniform float uSlope;
      uniform float uRipple;
      uniform float uHue;
      uniform float uZoom;
      uniform float uFilaments;
      uniform float uBoil;
      uniform float uFlow;
      uniform float uInfall;
      uniform float uFall;
      uniform float uSurge;
      uniform float uIris;
      uniform float uPoint;
      uniform vec2 uResolution;
      varying vec3 vDir;
      ${simplexGlsl}
      ${blackbodyGlsl}

      // Endless zoom: four octaves whose frequencies all double as uZoom
      // rises by 1, each fading in and out, so structure keeps shrinking
      // smoothly as space collapses, with no jumps when scrubbing. Returns
      // soft lumps, thin bright ridges and puffy cells with dark creases.
      vec3 layered(vec3 p) {
        float fz = fract(uZoom);
        float iz = floor(uZoom);
        vec3 sum = vec3(0.0);
        float weights = 0.0;
        // Fine ridges grow along coarser ones, so they branch like lightning
        // and leave calm gaps instead of covering the sky evenly.
        float branch = 1.0;
        for (int i = 0; i < 4; i++) {
          float level = float(i) + fz;
          float w = sin(3.14159265 * level / 4.0);
          vec3 seed = vec3(17.3, 9.1, 4.7) * (float(i) - iz);
          vec3 drift = vec3(0.6, -0.4, 0.3) * uFlow * (1.0 + float(i));
          float n = snoise(p * 2.4 * exp2(level) + seed + drift);
          float a = abs(n);
          float ridge = 1.0 - a;
          ridge *= ridge;
          ridge *= ridge;
          sum += w * vec3(n, ridge * branch, sqrt(a));
          weights += w;
          branch = mix(1.0, 0.3 + 1.5 * ridge, w);
        }
        return sum / weights;
      }

      float plasma(vec3 p) {
        // Domain warp: the glow flows in flame-like tongues rather than blobs.
        vec3 warp = vec3(
          snoise(p * 1.3 + vec3(3.1, 0.0, uFlow * 0.5)),
          snoise(p * 1.3 + vec3(-2.3, 5.2, uFlow * 0.4)),
          snoise(p * 1.3 + vec3(0.0, -4.1, 1.7 - uFlow * 0.45))
        );
        vec3 v = layered(p + 0.32 * warp);
        // Whole provinces of the sky run hotter and busier than others.
        float province = 0.7 * warp.x + 0.5 * warp.y;
        float busy = smoothstep(-0.7, 0.6, province);
        float threads = (2.2 + 1.5 * uFilaments) * (v.y - 0.2) * mix(0.3, 1.3, busy);
        float cells = 2.7 * (v.z - 0.56);
        return 0.7 * province + 1.1 * v.x * (1.0 - 0.5 * uBoil) + mix(threads, cells, uBoil);
      }

      void main() {
        vec2 uv = (gl_FragCoord.xy - 0.5 * uResolution) / min(uResolution.x, uResolution.y);
        float r = length(uv);

        float heat = 0.0;
        if (uInfall < 1.0) heat = plasma(normalize(vDir));
        // At the end (artistic, the real collapse is the same everywhere) the
        // glow streams into the point ahead, in a slow spiral like water down
        // a drain: the same pattern, drawn along the way in and fed by uFall.
        if (uInfall > 0.0) {
          float lr = log(r + 0.02);
          // The whirl winds tighter as the end comes.
          float twist = (0.5 + 0.9 * uSurge) * lr;
          vec2 spun = mat2(cos(twist), -sin(twist), sin(twist), cos(twist)) * (uv / max(r, 1e-4));
          heat = mix(heat, plasma(vec3(spun * 1.1, -0.3 * lr - uFall)), uInfall);
        }

        float ripple = clamp(uRipple * heat, -0.6, 0.8);
        // uHue > 1 exaggerates how much the colour follows the ripples.
        float logT = uLogT + 0.4342945 * log(1.0 + ripple) * uHue;
        vec3 col = blackbody(logT) * uBrightness * pow(1.0 + ripple, uSlope);

        // uSurge: the rim of the view falls dark and the point ahead burns
        // brighter, all the way to the crush.
        if (uInfall > 0.0) {
          float rim = mix(1.25 - 0.6 * smoothstep(0.1, 0.9, r), 0.03 + 2.0 * exp(-r / 0.3), uSurge);
          float core = exp(-r / (0.1 + 0.08 * uSurge));
          col = col * mix(1.0, rim, uInfall) + blackbody(uLogT + 0.3) * uBrightness * (1.2 + 3.0 * uSurge) * uInfall * core;
        }

        // The crush: what is left of the sky is one disc, shrinking and
        // brightening, with nothing outside it.
        if (uIris < 1.5) {
          float disc = 1.6 * uIris;
          float inside = 1.0 - smoothstep(0.72 * disc, disc, r);
          float front = exp(-pow((r - 0.8 * disc) / (0.1 * disc + 0.003), 2.0));
          float closing = 1.0 - uIris;
          col = col * inside * (1.0 + 1.2 * closing)
            + blackbody(9.0) * closing * (2.5 * front + 2.0 * inside * exp(-r / (0.004 + 0.25 * disc)));
        }

        // The last light: one point, drawn as a lens draws any point of light
        // (a hard core, a faint halo and a thin streak).
        if (uPoint > 0.0) {
          float core = exp(-r * r / 1.2e-5);
          float halo = 0.06 * exp(-r / 0.035);
          float streak = 0.3 * exp(-abs(uv.y) / 0.0035) * exp(-abs(uv.x) / 0.22);
          col += blackbody(9.0) * uPoint * (8.0 * core + halo + streak);
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: BackSide,
    depthTest: false,
    depthWrite: false,
  })
}

/** Renders before everything else and always surrounds the camera. */
export function Sky({ material }: { material: ShaderMaterial }) {
  const mesh = useRef<Mesh>(null)
  const geometry = useMemo(() => new SphereGeometry(1, 48, 24), [])
  useEffect(
    () => () => {
      geometry.dispose()
      material.uniforms.uLut.value.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  // Follow the camera at render time, after every frame callback (camera
  // glides included) has moved it, so the camera never leaves the sphere.
  useEffect(() => {
    const m = mesh.current
    if (!m) return
    m.onBeforeRender = (_renderer, _scene, camera) => {
      m.position.copy(camera.position)
      m.updateMatrixWorld()
    }
  }, [])

  useFrame((state) => {
    const m = mesh.current
    if (!m) return
    // The sphere sits between the near plane and the scene; depth is ignored.
    m.scale.setScalar(state.camera.near * 50)
    material.uniforms.uResolution.value.set(
      state.size.width * state.viewport.dpr,
      state.size.height * state.viewport.dpr,
    )
  })

  return <mesh ref={mesh} geometry={geometry} material={material} frustumCulled={false} renderOrder={-1000} />
}
