import { useFrame } from '@react-three/fiber'
import { Effect } from 'postprocessing'
import { useEffect, useMemo } from 'react'
import { Uniform, Vector2 } from 'three'
import { getProgress } from '../../engine/timeline'
import { getLook } from './look'

const fragment = /* glsl */ `
uniform float uGain;
uniform float uGrey;
uniform float uFlash;
uniform float uFlashSize;
uniform float uRing;
uniform float uRingAmp;
uniform vec2 uShake;

// Offset from the middle of the screen, in units of half the screen height.
vec2 fromCentre(vec2 uv) { return (uv - 0.5) * vec2(aspect, 1.0) * 2.0; }

void mainUv(inout vec2 uv) {
  vec2 d = fromCentre(uv);
  float r = length(d) + 1e-5;
  float x = (r - uRing) / 0.17;
  // The shock front bends the view like a lens as it passes.
  uv -= (d / r) * uRingAmp * exp(-x * x) / vec2(aspect, 1.0);
  uv += uShake;
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 col = inputColor.rgb;
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, vec3(luma), uGrey) * uGain;
  float r = length(fromCentre(uv));
  float x = (r - uRing) / 0.11;
  col *= 1.0 + 30.0 * uRingAmp * exp(-x * x);
  col += vec3(1.0, 0.97, 0.92) * uFlash * exp(-r * r / (uFlashSize * uFlashSize));
  outputColor = vec4(col, inputColor.a);
}
`

/**
 * What the bounce does to the picture itself, drawn in HDR before tone
 * mapping: colour and then light draining away in the held instant, the
 * rebound's flash growing from a single point, and its shock front crossing
 * the lens. The lattice's centre is the orbit target, so it is always the
 * middle of the screen.
 */
export function Lens() {
  const effect = useMemo(
    () =>
      new Effect('BounceLens', fragment, {
        uniforms: new Map<string, Uniform>([
          ['uGain', new Uniform(1)],
          ['uGrey', new Uniform(0)],
          ['uFlash', new Uniform(0)],
          ['uFlashSize', new Uniform(1)],
          ['uRing', new Uniform(0)],
          ['uRingAmp', new Uniform(0)],
          ['uShake', new Uniform(new Vector2())],
        ]),
      }),
    [],
  )
  useEffect(() => () => effect.dispose(), [effect])

  useFrame((state) => {
    const look = getLook(getProgress())
    const u = effect.uniforms
    u.get('uGain')!.value = look.lensGain
    u.get('uGrey')!.value = look.lensGrey
    u.get('uFlash')!.value = look.lensFlash
    u.get('uFlashSize')!.value = look.lensFlashSize
    u.get('uRing')!.value = look.lensRing
    u.get('uRingAmp')!.value = look.lensRingAmp
    // An irregular tremble: two sines per axis at unrelated rates.
    const t = state.clock.elapsedTime
    const shake: Vector2 = u.get('uShake')!.value
    shake.set(Math.sin(t * 61) + Math.sin(t * 37.3), Math.sin(t * 53) + Math.sin(t * 43.7)).multiplyScalar(look.lensShake * 0.5)
  })

  return <primitive object={effect} dispose={null} />
}
