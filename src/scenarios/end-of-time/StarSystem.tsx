import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Euler,
  type Group,
  type Mesh,
  Quaternion,
  RingGeometry,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three'
import { blackbodyRgb } from '../../engine/physics/blackbody'
import { createRng, deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { getProgress } from '../../engine/timeline'
import { cutUniforms, CUT_GLSL, EDGE_GLSL } from './cut'
import { NOISE_GLSL, RIM_GLSL } from './glsl'
import {
  AU_IN_KPC,
  orbitFraction,
  planetPeriodYears,
  smear,
  starLuminosity,
  SYSTEM,
  systemPosition,
  yearsAt,
} from './model'

// A Sun-like star with a giant planet, its rings and moons, seen from the
// planet's own frame (the planet stays put and the star drifts around it, as
// it would for a camera travelling with the planet). Units inside the group
// are AU; the group is scaled to kpc. Sizes and orbits of the planet, rings
// and moons are true to scale relative to each other.

const R_P = SYSTEM.radiusAu
const SOLAR_RADIUS_AU = 6.957e8 / 1.495978707e11
const SUN_TEFF = 5772 // K, IAU 2015 nominal

/** Orientation of the system's orbital plane within the galaxy. */
export const systemQuaternion = (() => {
  const rng = createRng(deriveSeed(sessionSeed, 'end-of-time-orientation'))
  return new Quaternion().setFromEuler(new Euler(rng.range(-1.1, 1.1), rng.range(0, Math.PI * 2), rng.range(-0.6, 0.6)))
})()
/** The planet's equator (and ring plane), tilted from its orbit by the obliquity. */
export const equatorQuaternion = new Quaternion().setFromEuler(new Euler(SYSTEM.obliquity, SYSTEM.ringTilt, 0, 'YXZ'))
const equatorWorld = systemQuaternion.clone().multiply(equatorQuaternion)
const equatorWorldInverse = equatorWorld.clone().invert()
const equatorInverse = equatorQuaternion.clone().invert()

/** Star position relative to the planet, AU, in the system frame. */
function starLocal(years: number, out: Vector3) {
  const phi = 2 * Math.PI * orbitFraction(years, planetPeriodYears, SYSTEM.orbitPhase / (2 * Math.PI))
  return out.set(-Math.cos(phi), 0, -Math.sin(phi)).multiplyScalar(SYSTEM.orbitAu)
}

/**
 * A camera spot near the planet. `azimuth` is measured in the ring plane from
 * the direction of the star (0° = fully lit, 180° = night side), `elevation`
 * above the ring plane, distance in planet radii.
 */
export function planetShot(years: number, azimuthDeg: number, elevationDeg: number, radii: number) {
  const toStar = starLocal(years, new Vector3()).normalize().applyQuaternion(systemQuaternion)
  const pole = new Vector3(0, 1, 0).applyQuaternion(equatorWorld)
  const sunward = toStar.clone().addScaledVector(pole, -pole.dot(toStar)).normalize()
  const across = pole.clone().cross(sunward)
  const az = (azimuthDeg * Math.PI) / 180
  const el = (elevationDeg * Math.PI) / 180
  const dir = sunward
    .multiplyScalar(Math.cos(az) * Math.cos(el))
    .addScaledVector(across, Math.sin(az) * Math.cos(el))
    .addScaledVector(pole, Math.sin(el))
  const center = new Vector3(...systemPosition(years))
  return { center, dir, position: center.clone().addScaledVector(dir, radii * R_P * AU_IN_KPC) }
}

export const PLANET_RADIUS_KPC = R_P * AU_IN_KPC

const RING_GLSL = /* glsl */ `
  uniform float uRingBrightness;
  float ringDensity(float r) {
    float d = 0.0;
    d += 0.12 * smoothstep(1.24, 1.26, r) * (1.0 - smoothstep(1.51, 1.53, r)); // C ring
    d += 0.85 * smoothstep(1.52, 1.56, r) * (1.0 - smoothstep(1.93, 1.95, r)); // B ring
    d += 0.05 * smoothstep(1.95, 1.96, r) * (1.0 - smoothstep(2.02, 2.03, r)); // Cassini division
    d += 0.55 * smoothstep(2.02, 2.03, r) * (1.0 - smoothstep(2.26, 2.27, r)); // A ring
    d *= 1.0 - 0.9 * smoothstep(2.207, 2.211, r) * (1.0 - smoothstep(2.217, 2.221, r)); // Encke gap
    // Ringlets, faded out where they would be finer than a pixel.
    float fine = 1.0 - clamp(fwidth(r) * 60.0, 0.0, 1.0);
    d *= 1.0 - 0.25 * fine * (0.5 + 0.5 * sin(r * 97.0 + 1.3)) - 0.15 * (0.5 + 0.5 * sin(r * 23.0));
    return clamp(d * uRingBrightness, 0.0, 1.0);
  }
`

const sharedPlanetUniforms = {
  ...cutUniforms,
  uLight: { value: new Vector3(1, 0, 0) },
  uOrbitAxis: { value: new Vector3(0, 1, 0) },
  uLightSmear: { value: 0 },
  uFlux: { value: 1 },
  uRimWidth: { value: PLANET_RADIUS_KPC * 0.012 },
}

function createPlanetMaterial() {
  const c = SYSTEM.palette
  return new ShaderMaterial({
    uniforms: {
      ...sharedPlanetUniforms,
      uSpin: { value: 0 },
      uDetail: { value: 1 },
      uRingBrightness: { value: SYSTEM.ringBrightness },
      uC0: { value: new Vector3(...c[0]) },
      uC1: { value: new Vector3(...c[1]) },
      uC2: { value: new Vector3(...c[2]) },
      uC3: { value: new Vector3(...c[3]) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vView;
      varying vec3 vNormalView;
      void main() {
        vN = normalize(position);
        vNormalView = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vView = mv.xyz;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      ${CUT_GLSL}
      ${EDGE_GLSL}
      ${NOISE_GLSL}
      ${RIM_GLSL}
      ${RING_GLSL}
      uniform vec3 uLight;
      uniform vec3 uOrbitAxis;
      uniform float uLightSmear;
      uniform float uFlux;
      uniform float uRimWidth;
      uniform float uSpin;
      uniform float uDetail;
      uniform vec3 uC0, uC1, uC2, uC3;
      varying vec3 vN;
      varying vec3 vView;
      varying vec3 vNormalView;
      void main() {
        float side = cutSide(vView);
        if (side > 0.0) discard;
        if (!gl_FrontFacing) {
          gl_FragColor = vec4(EDGE_COLOR, 1.0);
          return;
        }
        vec3 n = normalize(vN);
        float cs = cos(uSpin), sn = sin(uSpin);
        vec3 q = vec3(cs * n.x - sn * n.z, n.y, sn * n.x + cs * n.z);

        // Belts and zones, with turbulent edges that turn with the planet.
        float warp = (fbm(q * vec3(2.2, 8.0, 2.2) + 3.0) - 0.5) * uDetail;
        float lat = n.y + warp * 0.07;
        float t1 = 0.5 + 0.5 * sin(lat * 22.0 + 1.0);
        float t2 = 0.5 + 0.5 * sin(lat * 51.0 + 2.0 + warp * 4.0);
        vec3 albedo = mix(uC0, uC1, t1);
        albedo = mix(albedo, uC2, smoothstep(0.55, 0.95, t2) * 0.6);
        albedo = mix(albedo, uC3, smoothstep(0.7, 0.98, abs(n.y)) * 0.7);
        float fine = mix(0.5, fbm(q * vec3(5.0, 34.0, 5.0)), uDetail);
        albedo *= 0.8 + 0.4 * fine;
        albedo = mix(vec3(dot(albedo, vec3(0.3, 0.55, 0.15))), albedo, 1.3);

        // Starlight, with the rings' shadow.
        float ndl = dot(n, uLight);
        float direct = max(ndl, 0.0);
        float shade = 1.0;
        if (abs(uLight.y) > 1e-4) {
          float t = -n.y / uLight.y;
          if (t > 0.0) {
            vec3 h = n + t * uLight;
            shade = 1.0 - 0.85 * ringDensity(length(h.xz));
          }
        }
        // Smeared: the star has circled many times during this frame.
        float along = dot(n, uOrbitAxis);
        float around = sqrt(max(1.0 - along * along, 0.0)) / 3.14159;
        float light = mix(direct * shade, around, uLightSmear);
        float mu = max(dot(normalize(vNormalView), normalize(-vView)), 0.0);
        light *= 0.5 + 0.5 * sqrt(mu);

        vec3 col = albedo * light * uFlux;
        col = mix(col, vec3(0.5), edgeRim(side, uRimWidth));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: DoubleSide,
  })
}

function createRingMaterial() {
  return new ShaderMaterial({
    uniforms: {
      ...sharedPlanetUniforms,
      uRingBrightness: { value: SYSTEM.ringBrightness },
      uCamSide: { value: 1 },
      uRingColor: { value: new Vector3(0.86, 0.78, 0.64) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vP;
      varying vec3 vView;
      void main() {
        vP = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vView = mv.xyz;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      ${CUT_GLSL}
      ${RIM_GLSL}
      ${RING_GLSL}
      uniform vec3 uLight;
      uniform float uLightSmear;
      uniform float uFlux;
      uniform float uRimWidth;
      uniform float uCamSide;
      uniform vec3 uRingColor;
      varying vec3 vP;
      varying vec3 vView;
      void main() {
        float side = cutSide(vView);
        if (side > 0.0) discard;
        float r = length(vP.xz);
        float dens = ringDensity(r);
        if (dens < 0.004) discard;
        // Shadow of the planet (radius 1) on the rings.
        float b = dot(vP, uLight);
        float c = dot(vP, vP) - 1.0;
        float shadow = (b < 0.0 && b * b - c > 0.0) ? 0.04 : 1.0;
        shadow = mix(shadow, 1.0, uLightSmear);
        // Sunlit face, or light diffusing through to the unlit face.
        bool sunlitFace = sign(uLight.y) == uCamSide;
        float lit = (sunlitFace ? 1.0 : 0.35 * (1.0 - dens)) * mix(sqrt(abs(uLight.y)), 0.5, uLightSmear);
        vec3 col = uRingColor * lit * shadow * uFlux * 1.3;
        float alpha = clamp(dens * 1.1, 0.0, 0.95);
        float rim = edgeRim(side, uRimWidth);
        col = mix(col, vec3(0.5), rim);
        alpha = max(alpha, rim * 0.8);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  })
}

function createMoonMaterial(color: readonly [number, number, number], seed: number) {
  return new ShaderMaterial({
    uniforms: {
      ...sharedPlanetUniforms,
      uColor: { value: new Vector3(...color) },
      uEclipse: { value: 1 },
      uSeed: { value: seed },
      uRimWidth: { value: PLANET_RADIUS_KPC * 0.003 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vView;
      void main() {
        vN = normalize(position);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vView = mv.xyz;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      ${CUT_GLSL}
      ${EDGE_GLSL}
      ${NOISE_GLSL}
      ${RIM_GLSL}
      uniform vec3 uLight;
      uniform float uFlux;
      uniform float uRimWidth;
      uniform vec3 uColor;
      uniform float uEclipse;
      uniform float uSeed;
      varying vec3 vN;
      varying vec3 vView;
      void main() {
        float side = cutSide(vView);
        if (side > 0.0) discard;
        if (!gl_FrontFacing) {
          gl_FragColor = vec4(EDGE_COLOR, 1.0);
          return;
        }
        vec3 n = normalize(vN);
        vec3 albedo = uColor * (0.7 + 0.6 * fbm(n * 5.0 + uSeed));
        float light = max(dot(n, uLight), 0.0) * uEclipse;
        vec3 col = albedo * light * uFlux * 1.2;
        col = mix(col, vec3(0.5), edgeRim(side, uRimWidth));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: DoubleSide,
  })
}

/** The star as a glowing point: a true-size disk plus the glare around it. */
function createStarMaterial() {
  const [r, g, b] = blackbodyRgb(SUN_TEFF)
  return new ShaderMaterial({
    uniforms: {
      ...cutUniforms,
      uColor: { value: new Vector3(r, g, b) },
      uRadius: { value: SOLAR_RADIUS_AU * AU_IN_KPC },
      uIntensity: { value: 1 },
      uViewportHeight: { value: 1000 },
      uPixelRatio: { value: 1 },
    },
    vertexShader: /* glsl */ `
      ${CUT_GLSL}
      uniform float uRadius;
      uniform float uViewportHeight;
      uniform float uPixelRatio;
      varying float vPx;
      varying float vSize;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        // Everything below is in CSS pixels, so the glare looks the same on any screen.
        vPx = uRadius * projectionMatrix[1][1] * uViewportHeight * 0.5 / max(-mv.z, 1e-12) / uPixelRatio;
        vSize = clamp(vPx * 40.0, 90.0, 500.0);
        gl_PointSize = vSize * uPixelRatio;
        if (cutSide(mv.xyz) > 0.0 || mv.z > 0.0) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          gl_PointSize = 0.0;
        }
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uIntensity;
      varying float vPx;
      varying float vSize;
      void main() {
        float r = length(gl_PointCoord - 0.5) * vSize;
        float radius = max(vPx, 0.8);
        // Keep the disk's total light constant when it is smaller than a pixel.
        float disk = (1.0 - smoothstep(radius - 0.6, radius + 0.6, r)) * min(1.0, vPx * vPx / 0.64 + 0.15);
        float glare = 0.5 * exp(-r / (radius * 1.6 + 1.5)) + 0.05 * exp(-r / (radius * 7.0 + 10.0));
        float fade = 1.0 - smoothstep(0.4, 0.5, length(gl_PointCoord - 0.5));
        gl_FragColor = vec4(uColor * uIntensity * (disk * 6.0 + glare) * fade, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

/** Thin additive loop, used for long-exposure orbit trails. */
function createTrailMaterial(color: [number, number, number]) {
  return new ShaderMaterial({
    uniforms: { ...cutUniforms, uColor: { value: new Vector3(...color) }, uOpacity: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec3 vView;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vView = mv.xyz;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      ${CUT_GLSL}
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec3 vView;
      void main() {
        if (cutSide(vView) > 0.0) discard;
        gl_FragColor = vec4(uColor * uOpacity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

function circleGeometry(segments = 256) {
  const positions = new Float32Array(segments * 3)
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2
    positions.set([Math.cos(a), 0, Math.sin(a)], i * 3)
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(positions, 3))
  return g
}

const ROTATION_PERIOD_YEARS = (createRng(deriveSeed(sessionSeed, 'end-of-time-spin')).range(9.9, 16) / 24) / 365.25

const tmpStar = new Vector3()
const tmpCam = new Vector3()

export function StarSystem() {
  const system = useRef<Group>(null)
  const moonMeshes = useRef<(Mesh | null)[]>([])
  const assets = useMemo(() => {
    const sphere = new SphereGeometry(1, 128, 96)
    const moonSphere = new SphereGeometry(1, 48, 32)
    const ring = new RingGeometry(1.2, 2.3, 384, 4).rotateX(-Math.PI / 2)
    const circle = circleGeometry()
    const star = new BufferGeometry()
    star.setAttribute('position', new BufferAttribute(new Float32Array(3), 3))
    const starRgb = blackbodyRgb(SUN_TEFF)
    return {
      sphere,
      moonSphere,
      ring,
      circle,
      star,
      planet: createPlanetMaterial(),
      ringMaterial: createRingMaterial(),
      starMaterial: createStarMaterial(),
      starTrail: createTrailMaterial([starRgb[0] * 2, starRgb[1] * 2, starRgb[2] * 2]),
      moons: SYSTEM.moons.map((m, i) => ({
        material: createMoonMaterial(m.color, i * 7.31),
        trail: createTrailMaterial([0.5, 0.48, 0.44]),
      })),
    }
  }, [])

  useEffect(
    () => () => {
      for (const g of [assets.sphere, assets.moonSphere, assets.ring, assets.circle, assets.star]) g.dispose()
      for (const m of [assets.planet, assets.ringMaterial, assets.starMaterial, assets.starTrail]) m.dispose()
      for (const m of assets.moons) {
        m.material.dispose()
        m.trail.dispose()
      }
    },
    [assets],
  )

  useFrame((state) => {
    const group = system.current
    if (!group) return
    const p = getProgress()
    const years = yearsAt(p)
    const [x, y, z] = systemPosition(years)
    group.position.set(x, y, z)
    // Skip all of this when the camera is far away (it would be sub-pixel).
    group.visible = state.camera.position.distanceTo(group.position) < 0.2
    if (!group.visible) return

    const luminosity = starLuminosity(years)
    const star = starLocal(years, tmpStar)
    assets.star.attributes.position.setXYZ(0, star.x, star.y, star.z)
    assets.star.attributes.position.needsUpdate = true
    assets.starMaterial.uniforms.uRadius.value = SOLAR_RADIUS_AU * Math.sqrt(luminosity) * AU_IN_KPC
    assets.starMaterial.uniforms.uIntensity.value = 2.2 * luminosity
    assets.starMaterial.uniforms.uViewportHeight.value = state.size.height * state.viewport.dpr
    assets.starMaterial.uniforms.uPixelRatio.value = state.viewport.dpr

    const orbitSmear = smear(p, planetPeriodYears)
    assets.starTrail.uniforms.uOpacity.value = orbitSmear * 0.5
    assets.starMaterial.uniforms.uIntensity.value *= 1 - orbitSmear

    const u = sharedPlanetUniforms
    u.uLight.value.copy(star).normalize().applyQuaternion(equatorInverse)
    u.uOrbitAxis.value.set(0, 1, 0).applyQuaternion(equatorInverse)
    u.uLightSmear.value = orbitSmear
    u.uFlux.value = 0.8 * luminosity

    const spinSmear = smear(p, ROTATION_PERIOD_YEARS)
    assets.planet.uniforms.uSpin.value = 2 * Math.PI * orbitFraction(years, ROTATION_PERIOD_YEARS)
    assets.planet.uniforms.uDetail.value = 1 - spinSmear

    // Which face of the rings the camera sees.
    tmpCam.copy(state.camera.position).sub(group.position).applyQuaternion(equatorWorldInverse)
    assets.ringMaterial.uniforms.uCamSide.value = tmpCam.y >= 0 ? 1 : -1

    const light = u.uLight.value
    SYSTEM.moons.forEach((moon, i) => {
      const mesh = moonMeshes.current[i]
      if (!mesh) return
      const a = 2 * Math.PI * orbitFraction(years, moon.periodYears, moon.phase)
      const mx = Math.cos(a) * moon.distance
      const mz = -Math.sin(a) * moon.distance
      mesh.position.set(mx * R_P, 0, mz * R_P)
      // True moons are a pixel or two across from here; keep them at least
      // ~2.5 px in radius so their motion (and its stopping) can be seen.
      const distance = state.camera.position.distanceTo(mesh.getWorldPosition(tmpCam))
      const minRadius = (distance * 2.5 * 2) / (state.camera.projectionMatrix.elements[5] * state.size.height)
      mesh.scale.setScalar(Math.max(moon.radius * R_P, minRadius / AU_IN_KPC))
      const s = smear(p, moon.periodYears)
      mesh.visible = s < 0.5
      assets.moons[i].trail.uniforms.uOpacity.value = s * 0.35
      // In the planet's shadow? (ray from the moon toward the star hits the planet)
      const b = mx * light.x + mz * light.z
      const miss = Math.sqrt(Math.max(moon.distance ** 2 - b * b, 0))
      assets.moons[i].material.uniforms.uEclipse.value = b < 0 ? Math.min(1, Math.max(0, (miss - 0.97) / 0.06)) : 1
    })
  })

  return (
    <group ref={system} quaternion={systemQuaternion} scale={AU_IN_KPC}>
      <points geometry={assets.star} material={assets.starMaterial} frustumCulled={false} />
      <lineLoop geometry={assets.circle} material={assets.starTrail} scale={SYSTEM.orbitAu} frustumCulled={false} />
      <group quaternion={equatorQuaternion}>
        <mesh geometry={assets.sphere} material={assets.planet} scale={R_P} />
        <mesh geometry={assets.ring} material={assets.ringMaterial} scale={R_P} renderOrder={1} />
        {SYSTEM.moons.map((moon, i) => (
          <group key={i}>
            <mesh
              ref={(m) => {
                moonMeshes.current[i] = m
              }}
              geometry={assets.moonSphere}
              material={assets.moons[i].material}
              scale={moon.radius * R_P}
            />
            <lineLoop geometry={assets.circle} material={assets.moons[i].trail} scale={moon.distance * R_P} renderOrder={2} />
          </group>
        ))}
      </group>
    </group>
  )
}
