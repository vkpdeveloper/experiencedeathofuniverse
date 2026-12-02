import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, BackSide, type Data3DTexture, type Mesh, ShaderMaterial, SphereGeometry, Vector3 } from 'three'
import { createRng, deriveSeed } from '../../engine/random'
import { getProgress } from '../../engine/timeline'
import { nebulaAt, yearsAt } from './physics'

// The planetary nebula our white dwarf threw off 5,000 years ago, seen from
// inside. Inner gas is ionised harder and glows teal in doubly ionised oxygen
// (500.7 nm); the cooler outer shell glows red in hydrogen-alpha and nitrogen
// (656 nm), as in the Helix and Ring nebulae. Its true size is ~1e9 white
// dwarf radii; here it is ~60, so the star and its nebula fit in one view.

/** Nebula radius today, in scene units (white dwarf radius = 1). */
const RADIUS = 60
const GEOMETRY = new SphereGeometry(1, 48, 32)

export function Nebula({ seed, center, noise }: { seed: number; center: [number, number, number]; noise: Data3DTexture }) {
  const mesh = useRef<Mesh>(null)
  const { material, axes } = useMemo(() => {
    const rng = createRng(deriveSeed(seed, 'nebula'))
    // Most planetary nebulae are elliptical or bipolar.
    const axes = new Vector3(1, rng.range(0.75, 0.9), rng.range(1.15, 1.4))
    const material = new ShaderMaterial({
      uniforms: {
        uNoise: { value: noise },
        uCamera: { value: new Vector3() },
        uBrightness: { value: 1 },
        uOffset: { value: new Vector3(rng.next(), rng.next(), rng.next()) },
      },
      vertexShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        varying vec3 vLocal;
        void main() {
          vLocal = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          #include <logdepthbuf_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp sampler3D;
        #include <common>
        #include <logdepthbuf_pars_fragment>
        uniform sampler3D uNoise;
        uniform vec3 uCamera;
        uniform float uBrightness;
        uniform vec3 uOffset;
        varying vec3 vLocal;
        const int STEPS = 28;
        void main() {
          #include <logdepthbuf_fragment>
          // March from the camera (inside the unit sphere, in the nebula's own
          // stretched space) out to the shell's far edge.
          vec3 rd = normalize(vLocal - uCamera);
          float b = dot(uCamera, rd);
          float c = dot(uCamera, uCamera) - 1.0;
          float t1 = -b + sqrt(max(b * b - c, 0.0));
          float t0 = max(0.0, -b - sqrt(max(b * b - c, 0.0)));
          float dt = (t1 - t0) / float(STEPS);
          float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
          vec3 oxygen = vec3(0.0, 0.75, 0.62);
          vec3 hydrogen = vec3(1.0, 0.16, 0.12);
          vec3 col = vec3(0.0);
          for (int i = 0; i < STEPS; i++) {
            vec3 q = uCamera + rd * (t0 + (float(i) + jitter) * dt);
            float r = length(q);
            float big = texture(uNoise, q * 0.55 + uOffset).r;
            float mid = texture(uNoise, q * 1.4 - uOffset).r;
            float fine = texture(uNoise, q * 3.7 + uOffset.yzx).r;
            float rr = r + 0.22 * (big - 0.5);
            float shell = smoothstep(0.45, 0.78, rr) * (1.0 - smoothstep(0.86, 1.0, rr));
            // Clumps, thin bright filaments and small knots.
            float ridge = pow(1.0 - abs(2.0 * mid - 1.0), 9.0);
            float gas = shell * (0.5 * pow(big, 5.0) + 2.6 * ridge * big * big + 1.4 * pow(fine, 6.0));
            float inner = 1.0 - smoothstep(0.55, 0.8, rr + 0.2 * (fine - 0.5));
            // A faint hot bubble around the star.
            float core = 0.12 * exp(-r * 5.0);
            col += (gas * mix(hydrogen, oxygen, inner) + core * oxygen) * dt;
          }
          gl_FragColor = vec4(col * uBrightness, 1.0);
        }
      `,
      side: BackSide,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    })
    return { material, axes }
  }, [seed, noise])
  useEffect(() => () => material.dispose(), [material])

  useFrame(({ camera }) => {
    const { scale, brightness } = nebulaAt(yearsAt(getProgress()))
    const m = mesh.current
    if (!m) return
    m.visible = brightness > 0.002
    m.scale.copy(axes).multiplyScalar(RADIUS * scale)
    m.updateMatrixWorld()
    material.uniforms.uCamera.value.copy(camera.position)
    m.worldToLocal(material.uniforms.uCamera.value)
    material.uniforms.uBrightness.value = 1.9 * brightness
  })

  return <mesh ref={mesh} geometry={GEOMETRY} material={material} position={center} frustumCulled={false} />
}
