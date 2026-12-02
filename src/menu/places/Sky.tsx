import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, BackSide, type Group, ShaderMaterial, SphereGeometry, Vector3 } from 'three'
import { smoothstep } from '../../engine/mapping'
import { createSkyStarsMaterial, SkyStars } from '../../engine/universe/SkyStars'
import { GALAXY } from '../cosmos'
import { noiseTexture } from '../noise'

/** The galaxy seen edge-on from inside: a band of light split by dust, brightest toward the centre. */
function createBandMaterial() {
  return new ShaderMaterial({
    uniforms: { uNoise: { value: noiseTexture() }, uCentre: { value: new Vector3() }, uOpacity: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        // Direction only: the sky turns with the camera but never comes closer.
        gl_Position = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uNoise;
      uniform vec3 uCentre;
      uniform float uOpacity;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float lat = asin(clamp(d.y, -1.0, 1.0));
        float lon = atan(d.z, d.x) / 6.2832;
        float clouds = texture2D(uNoise, vec2(lon * 3.0, lat * 0.9)).r;
        float fine = texture2D(uNoise, vec2(lon * 9.0, lat * 2.8 + 0.4)).g;
        float lanes = texture2D(uNoise, vec2(lon * 16.0, lat * 6.0 + 0.1)).b;
        float toCentre = exp(-(1.0 - dot(d, uCentre)) * 4.0);
        float width = 0.1 + 0.11 * toCentre;
        float band = exp(-lat * lat / (width * width)) * (0.25 + 0.6 * clouds + 0.5 * fine);
        // Thin lanes of dust run along the middle of the band.
        float dust = smoothstep(0.45, 0.7, lanes * 0.6 + fine * 0.4) * exp(-lat * lat / 0.006);
        vec3 col = mix(vec3(0.5, 0.6, 0.95), vec3(1.0, 0.86, 0.7), toCentre) * band * (0.45 + 1.2 * toCentre);
        col *= 1.0 - 0.8 * dust;
        gl_FragColor = vec4(col * 0.2 * uOpacity, 1.0);
      }
    `,
    side: BackSide,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: AdditiveBlending,
  })
}

const DOME = new SphereGeometry(1, 48, 24)
const POLE: [number, number, number] = [0, 1, 0]

/** The night sky from inside our galaxy. It takes over as the camera dives in among the stars. */
export function Sky() {
  const group = useRef<Group>(null)
  const stars = useMemo(() => createSkyStarsMaterial(), [])
  const band = useMemo(() => createBandMaterial(), [])
  useEffect(
    () => () => {
      stars.dispose()
      band.dispose()
    },
    [stars, band],
  )
  useFrame(() => {
    const inside = smoothstep(2.4, 3.6, Math.log10(GALAXY.size))
    stars.uniforms.uOpacity.value = inside
    band.uniforms.uOpacity.value = inside
    // From the galaxy's own centre there is no "toward the centre": this is then zero.
    band.uniforms.uCentre.value.copy(GALAXY.at).normalize()
    if (group.current) group.current.visible = inside > 0
  })
  return (
    <group ref={group}>
      <mesh geometry={DOME} material={band} frustumCulled={false} renderOrder={-1001} />
      <SkyStars seed={3} pole={POLE} material={stars} />
    </group>
  )
}
