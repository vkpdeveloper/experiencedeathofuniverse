import { useFrame } from '@react-three/fiber'
import { BlendFunction, Effect } from 'postprocessing'
import { useEffect, useMemo } from 'react'
import { Uniform } from 'three'
import { getProgress } from '../../engine/timeline'
import { DURATION_SECONDS, FREEZE } from './model'

// Film grain that belongs to the film's time, not the screen's: a new pattern
// 24 times a second while time runs, and the same one for good once it stops.
// A picture with moving grain reads as live, so the grain holding still is
// what tells the eye that this is not a pause.

const fragment = /* glsl */ `
  uniform float uFrame;
  uniform float uPixel;
  float grain(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    // One grain per CSS pixel, so it is as coarse on a phone as on a desktop.
    vec2 cell = floor(uv * resolution / uPixel);
    float n = grain(cell + uFrame * vec2(37.0, 91.0)) - 0.5;
    outputColor = vec4(inputColor.rgb * (1.0 + 0.085 * n), inputColor.a);
  }
`

export function Grain() {
  const effect = useMemo(
    () =>
      new Effect('Grain', fragment, {
        blendFunction: BlendFunction.SET,
        uniforms: new Map([
          ['uFrame', new Uniform(0)],
          ['uPixel', new Uniform(1)],
        ]),
      }),
    [],
  )
  useEffect(() => () => effect.dispose(), [effect])
  useFrame((state) => {
    const seconds = Math.min(getProgress(), FREEZE) * DURATION_SECONDS
    effect.uniforms.get('uFrame')!.value = Math.floor(seconds * 24) % 512
    effect.uniforms.get('uPixel')!.value = state.viewport.dpr
  })
  return <primitive object={effect} dispose={null} />
}
