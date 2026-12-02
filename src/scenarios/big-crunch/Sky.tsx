import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { BackSide, type Mesh, ShaderMaterial, SphereGeometry, Vector2, Vector3 } from 'three'
import { blackbodyGlsl, createBlackbodyLut } from './light'
import { simplexGlsl } from './noise'

/**
 * The background glow of the Big Bang (the CMB), blueshifted by the collapse.
 * A sphere glued to the camera, coloured as a blackbody at the sky
 * temperature. The ripples are real temperature differences (a lumpy collapse
 * heats unevenly, Rees 1969), shown through the same exposure curve as the
 * rest of the scene, so a cooler patch reads darker and redder.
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
      uFocus: { value: 0 },
      uSurge: { value: 0 },
      uIris: { value: 2 },
      uTime: { value: 0 },
      uResolution: { value: new Vector2(1, 1) },
      uForward: { value: new Vector3(0, 0, -1) },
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
      uniform float uFocus;
      uniform float uSurge;
      uniform float uIris;
      uniform float uTime;
      uniform vec2 uResolution;
      uniform vec3 uForward;
      varying vec3 vDir;
      ${simplexGlsl}
      ${blackbodyGlsl}

      // Endless zoom: four octaves whose frequencies all double as uZoom
      // rises by 1, each fading in and out, so structure keeps shrinking
      // smoothly as space collapses, with no jumps when scrubbing. Each octave
      // adds soft lumps and thin bright ridges (hot filaments).
      vec2 layered(vec3 p) {
        float fz = fract(uZoom);
        float iz = floor(uZoom);
        vec2 sum = vec2(0.0);
        float weights = 0.0;
        for (int i = 0; i < 4; i++) {
          float level = float(i) + fz;
          float w = sin(3.14159265 * level / 4.0);
          vec3 seed = vec3(17.3, 9.1, 4.7) * (float(i) - iz);
          vec3 drift = vec3(0.6, -0.4, 0.3) * uTime * 0.012 * (1.0 + float(i));
          float n = snoise(p * 2.4 * exp2(level) + seed + drift);
          float ridge = 1.0 - abs(n);
          sum += w * vec2(n, ridge * ridge * ridge * ridge);
          weights += w;
        }
        return sum / weights;
      }

      float plasma(vec3 dir) {
        // Domain warp: the glow flows in flame-like tongues rather than blobs.
        vec3 warp = vec3(
          snoise(dir * 1.6 + vec3(3.1, 0.0, uTime * 0.006)),
          snoise(dir * 1.6 + vec3(-2.3, 5.2, 0.0)),
          snoise(dir * 1.6 + vec3(0.0, -4.1, 1.7))
        );
        vec2 v = layered(dir + 0.4 * warp);
        return 1.3 * v.x + (2.2 + 1.5 * uFilaments) * (v.y - 0.22);
      }

      void main() {
        vec3 dir = normalize(vDir);
        if (uIris < 1.5) dir = normalize(mix(dir, uForward, (1.0 - uIris) * 0.85));
        float ripple = clamp(uRipple * plasma(dir), -0.6, 0.8);
        // uHue > 1 exaggerates how much the colour follows the ripples.
        float logT = uLogT + 0.4342945 * log(1.0 + ripple) * uHue;
        vec3 col = blackbody(logT) * uBrightness * pow(1.0 + ripple, uSlope);

        // Before the crush (artistic, the real collapse is the same everywhere):
        // the glow streams in toward the point ahead, which brightens, so the
        // last seconds have a centre and build into the final closing.
        if (uFocus > 0.0) {
          vec2 uv = (gl_FragCoord.xy - 0.5 * uResolution) / min(uResolution.x, uResolution.y);
          float r = length(uv);
          vec2 radial = uv / max(r, 1e-4);
          // uSurge: the rush inward speeds up, the rim of the view falls dark
          // and the point ahead burns brighter, all the way to the crush.
          float streak = 0.5 + 0.5 * snoise(vec3(radial * 6.0, log(r + 0.03) * 1.2 + uTime * 0.5 + uSurge * 16.0));
          float pull = mix(1.0, (0.45 + 1.1 * streak * streak) * (1.3 - 0.7 * smoothstep(0.1, 0.8, r)), uFocus);
          pull *= mix(1.0, 0.12 + 1.5 * exp(-r / 0.4), uSurge);
          col = col * pull + blackbody(uLogT + 0.3) * uBrightness * (1.4 + 3.0 * uSurge) * uFocus * exp(-r / (0.12 + 0.08 * uSurge));
        }

        // The final crush: the sky is drawn in toward one point ahead, the
        // edges go dark and everything left shines from that point, then nothing.
        if (uIris < 1.5) {
          float closing = 1.0 - uIris;
          vec2 uv = (gl_FragCoord.xy - 0.5 * uResolution) / min(uResolution.x, uResolution.y);
          float r = length(uv);
          float iris = max(uIris, 0.001);
          // Long streaks pointing at the centre: everything rushing inward.
          vec2 radial = uv / max(r, 1e-4);
          float streak = 0.5 + 0.5 * snoise(vec3(radial * 7.0, log(r + 0.02) * 0.8 + closing * 9.0));
          float inside = 1.0 - smoothstep(iris * 0.05, iris * 1.2, r);
          col *= inside * (1.0 + 2.5 * closing) * mix(1.0, 0.25 + 1.5 * streak * streak, closing);
          col += blackbody(9.0) * (0.4 + uBrightness) * (0.5 + closing) * exp(-r / (0.003 + iris * 0.05));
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
      camera.getWorldDirection(material.uniforms.uForward.value)
    }
  }, [material])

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
