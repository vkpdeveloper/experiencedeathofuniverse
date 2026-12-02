import { useFrame } from '@react-three/fiber'
import { Effect, EffectAttribute } from 'postprocessing'
import { useEffect, useMemo } from 'react'
import { Uniform } from 'three'
import { invLerp, smoothstep } from '../../engine/mapping'
import { frame } from './frame'
import { PLUNGES, S_RIP, S_SILENCE, secondsAt, shockAt } from './moments'

// The picture itself is stretched, the way space is. Light is smeared outward
// from the centre of the frame, red further than blue: barely at first, a
// little more as the expansion runs away, and in a jolt each time something
// is torn loose (the same moments as the sound, see moments.ts). At the very
// end the last point of light is pulled across the whole frame, and then
// there is nothing: no light, no space, no time. (The scene must also draw
// nothing then: bloom is added after this effect and would bring it back.)
//
// This is an illustration of the stretching, not what an eye would see.

const TAPS = 6

const fragmentShader = /* glsl */ `
  uniform float uStretch; // outward smear, as a fraction of the distance from the centre
  uniform float uFringe;  // extra smear of red over blue
  uniform float uFlash;   // the horizon shutting on the last quark
  uniform float uRip;     // 0..1: the last light pulled across the frame
  uniform float uBlack;

  float hash2(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  // Smooth noise around the circle of directions (no seam, unlike an angle).
  float streak(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x), f.y);
  }

  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    vec3 col = inputColor.rgb;
    vec2 d = uv - 0.5;
    if (uStretch + uFringe > 0.0004) {
      // Smear only the scene: the bloom may be merged in before or after this effect.
      vec3 here = texture2D(inputBuffer, uv).rgb;
      // A different offset per pixel turns the steps between taps into fine grain.
      float jitter = hash2(uv * resolution + fract(time) * 61.0);
      vec3 sum = vec3(0.0);
      for (int i = 0; i < ${TAPS}; i++) {
        float t = (float(i) + jitter) / ${TAPS}.0;
        vec3 k = 1.0 - t * (uStretch + uFringe * vec3(1.0, 0.45, 0.0));
        sum.r += texture2D(inputBuffer, 0.5 + d * k.r).r;
        sum.g += texture2D(inputBuffer, 0.5 + d * k.g).g;
        sum.b += texture2D(inputBuffer, 0.5 + d * k.b).b;
      }
      col += sum / ${TAPS}.0 - here;
    }

    vec2 q = d * vec2(aspect, 1.0);
    float r = length(q);
    col += uFlash * vec3(1.0, 0.72, 0.6) * (exp(-r * r * 60.0) * 5.0 + exp(-r * r * 4.0) * 0.1);

    if (uRip > 0.0) {
      // Light racing outward ever faster until it covers everything: soft
      // streaks of unequal reach, red at their tips like everything that leaves.
      vec2 dir = q / max(r, 1e-5);
      float reach = 0.7 + 0.12 * streak(dir * 6.0) + 0.14 * streak(dir * 37.0 + 5.0) + 0.2 * streak(dir * 150.0 + 9.0) + 0.16 * streak(dir * 420.0 + 2.0);
      float front = 1.8 * uRip * uRip * uRip * reach + 0.003;
      float light = smoothstep(front, front * 0.3, r);
      vec3 tint = mix(vec3(1.0, 0.16, 0.04), vec3(1.0, 0.95, 0.9), smoothstep(0.0, 0.5, light));
      col += tint * light * light * (1.5 + 40.0 * uRip * uRip);
      col += vec3(60.0) * smoothstep(0.82, 1.0, uRip);
    }

    outputColor = vec4(col * (1.0 - uBlack), inputColor.a);
  }
`

class StretchEffect extends Effect {
  constructor() {
    super('StretchEffect', fragmentShader, {
      attributes: EffectAttribute.CONVOLUTION,
      uniforms: new Map([
        ['uStretch', new Uniform(0)],
        ['uFringe', new Uniform(0)],
        ['uFlash', new Uniform(0)],
        ['uRip', new Uniform(0)],
        ['uBlack', new Uniform(0)],
      ]),
    })
  }
}

/** 0..1..0 across a plunge through many scales. */
function plungeAt(s: number) {
  for (const [from, to] of PLUNGES) {
    if (s > from && s < to) return Math.sin(Math.PI * invLerp(from, to, s)) ** 2
  }
  return 0
}

export function Stretch() {
  const effect = useMemo(() => new StretchEffect(), [])
  useEffect(() => () => effect.dispose(), [effect])

  useFrame(() => {
    const s = frame.p
    const u = effect.uniforms
    const set = (name: string, value: number) => {
      const uniform = u.get(name)
      if (uniform) uniform.value = value
    }
    const shock = shockAt(s)
    const closing = smoothstep(0.972, S_SILENCE, s)
    // After the horizon shuts, the picture holds perfectly still until the rip.
    const live = s < S_SILENCE ? 1 : 0
    set('uStretch', live * (0.07 * shock + 0.3 * plungeAt(s) + 0.1 * closing ** 3))
    set('uFringe', live * (0.006 * smoothstep(0.07, 0.9, s) + 0.03 * shock + 0.035 * closing ** 2))
    const sinceShut = secondsAt(s) - secondsAt(S_SILENCE)
    set('uFlash', sinceShut >= 0 && s < 1 ? Math.exp(-sinceShut / 0.12) : 0)
    set('uRip', invLerp(S_RIP, 1, s))
    set('uBlack', s >= 1 ? 1 : 0)
  })

  return <primitive object={effect} dispose={null} />
}
