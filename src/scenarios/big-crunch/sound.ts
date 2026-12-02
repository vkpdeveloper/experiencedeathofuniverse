import { crossed, db, glide, impact, noise, oscillator, reverb } from '../../engine/audio/synth'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { clamp, smoothstep } from '../../engine/mapping'
import { cosmicState } from './model'
import { at, CRUSH_START } from './moments'

// The universe catching fire. A calm, wide chord while space still grows,
// which sinks in pitch as everything stretches (like the light reddening),
// then turns dissonant when the galaxies come back. From then on the chord
// rises with the blueshift and is buried under a growing roar (the heated
// sky), fire-like flutter and a bright hiss, to an overwhelming crescendo
// that is cut to silence at the crunch.

/** The moment the sound stops dead. */
const SILENCE = 0.996

export const soundtrack: SoundtrackFactory = (ctx, out) => {
  const sources: AudioScheduledSourceNode[] = []
  const keep = <T extends AudioScheduledSourceNode>(node: T) => {
    sources.push(node)
    return node
  }

  // Everything, reverb tail included, goes through `cut` so the end is true silence.
  const cut = ctx.createGain()
  cut.connect(out)
  const bus = ctx.createGain()
  bus.connect(cut)
  const space = reverb(ctx, 7, 2.5)
  const wet = ctx.createGain()
  wet.gain.value = 0.45
  space.connect(wet).connect(cut)

  // The chord: A and E in low octaves, one voice slightly off so it slowly beats.
  const padFilter = ctx.createBiquadFilter()
  padFilter.type = 'lowpass'
  padFilter.Q.value = 0.7
  const pad = ctx.createGain()
  pad.gain.value = 0
  padFilter.connect(pad)
  pad.connect(bus)
  pad.connect(space)
  const voices = (
    [
      ['sine', 55, 0, 1],
      ['triangle', 82.41, 4, 0.5],
      ['sine', 110, -5, 0.6],
      ['sine', 110.4, 0, 0.45],
      ['triangle', 164.81, 6, 0.25],
    ] as const
  ).map(([type, frequency, detune, level]) => {
    const osc = keep(oscillator(ctx, type, frequency, detune))
    const g = ctx.createGain()
    g.gain.value = level
    osc.connect(g).connect(padFilter)
    return { osc, detune }
  })

  // Faint high glitter of starlight, only in the reverb.
  const shimmerFilter = ctx.createBiquadFilter()
  shimmerFilter.type = 'bandpass'
  shimmerFilter.frequency.value = 4200
  shimmerFilter.Q.value = 3
  const shimmer = ctx.createGain()
  shimmer.gain.value = 0
  keep(noise(ctx, 'pink')).connect(shimmerFilter).connect(shimmer).connect(space)

  // The ominous turn: a flat second and a tritone against the chord.
  const dissFilter = ctx.createBiquadFilter()
  dissFilter.type = 'lowpass'
  dissFilter.frequency.value = 420
  const diss = ctx.createGain()
  diss.gain.value = 0
  dissFilter.connect(diss)
  diss.connect(bus)
  diss.connect(space)
  const dissonant = [keep(oscillator(ctx, 'sawtooth', 58.27)), keep(oscillator(ctx, 'triangle', 77.78))]
  for (const osc of dissonant) osc.connect(dissFilter)

  // The roar of the sky heating up: brown noise that opens as it gets hotter.
  const roarFilter = ctx.createBiquadFilter()
  roarFilter.type = 'lowpass'
  roarFilter.Q.value = 0.9
  const roar = ctx.createGain()
  roar.gain.value = 0
  keep(noise(ctx, 'brown')).connect(roarFilter).connect(roar).connect(bus)

  // Flames: band-passed noise fluttering at two unrelated rates.
  const flickerFilter = ctx.createBiquadFilter()
  flickerFilter.type = 'bandpass'
  flickerFilter.frequency.value = 900
  flickerFilter.Q.value = 1.2
  const flicker = ctx.createGain()
  flicker.gain.value = 0
  keep(noise(ctx, 'pink')).connect(flickerFilter).connect(flicker).connect(bus)
  const flutter = [6.3, 2.1].map((rate) => {
    const depth = ctx.createGain()
    depth.gain.value = 0
    keep(oscillator(ctx, 'sine', rate)).connect(depth).connect(flicker.gain)
    return depth
  })

  // The hiss of plasma.
  const hissFilter = ctx.createBiquadFilter()
  hissFilter.type = 'highpass'
  hissFilter.frequency.value = 3500
  const hiss = ctx.createGain()
  hiss.gain.value = 0
  keep(noise(ctx, 'white')).connect(hissFilter).connect(hiss)
  hiss.connect(bus)
  hiss.connect(space)

  // A sub-bass weight under the collapse.
  const subOsc = keep(oscillator(ctx, 'sine', 31))
  const sub = ctx.createGain()
  sub.gain.value = 0
  subOsc.connect(sub).connect(bus)

  // One-shots go through the reverb too.
  const hits = ctx.createGain()
  hits.gain.value = 0.7
  hits.connect(bus)
  hits.connect(space)
  const moments = [
    { at: at.turnaround, gain: 0.35, pitch: 38, decay: 7, noiseAmount: 0.15, brightness: 400 },
    { at: at.fallingBack, gain: 0.5, pitch: 32, decay: 6, noiseAmount: 0.3, brightness: 600 },
    { at: at.clustersMerge, gain: 0.6, pitch: 40, decay: 5, noiseAmount: 0.6, brightness: 1500 },
    { at: at.freezing, gain: 0.3, pitch: 44, decay: 5, noiseAmount: 0.3, brightness: 900 },
    { at: at.sunSurface, gain: 0.7, pitch: 45, decay: 6, noiseAmount: 0.8, brightness: 3000 },
    { at: at.starsIgnite, gain: 0.9, pitch: 50, decay: 5, noiseAmount: 1, brightness: 5000 },
    { at: at.quarks, gain: 0.9, pitch: 36, decay: 4, noiseAmount: 1, brightness: 6000 },
    { at: CRUSH_START, gain: 1, pitch: 28, decay: 2, noiseAmount: 1, brightness: 8000 },
  ]

  let prev = 0
  const update = (p: number) => {
    const s = cosmicState(Math.min(p, 1))
    // 0 today, 1 by the last chapter (log of how much hotter the sky is).
    const heat = clamp(Math.log10(s.temperature / 2.7255) / 14.85, 0, 1)
    // Pitch follows the stretching of light: down while space grows, then up
    // and up as it collapses (compressed so it stays musical).
    const semis = s.a >= 1 ? -7 * Math.log2(s.a) : 30 * (1 - Math.exp(-Math.log2(1 / s.a) / 22))
    const crush = smoothstep(CRUSH_START, SILENCE, p)
    const fadeIn = smoothstep(0, 0.02, p)

    for (const v of voices) glide(ctx, v.osc.detune, v.detune + semis * 100, 0.3)
    for (const osc of dissonant) glide(ctx, osc.detune, semis * 100, 0.3)
    glide(ctx, pad.gain, db(-27) * fadeIn * (1 - 0.4 * smoothstep(0.6, 0.95, p)), 0.4)
    glide(ctx, padFilter.frequency, 500 + 2800 * heat, 0.3)
    glide(ctx, shimmer.gain, db(-30) * fadeIn * (1 - smoothstep(0.25, 0.42, p)), 0.4)
    glide(
      ctx,
      diss.gain,
      db(-29) * smoothstep(at.turnaround + 0.01, at.fallingBack + 0.03, p) * (1 - smoothstep(0.55, 0.7, p)),
      0.4,
    )

    // Rises steadily in decibels from the first warmth of the sky to the end.
    glide(ctx, roar.gain, db(-22 + 18 * smoothstep(0.38, 0.97, p)) * smoothstep(0.28, 0.4, p), 0.3)
    glide(ctx, roarFilter.frequency, 80 * 2 ** (heat * 7), 0.3)
    const fire = db(1) * smoothstep(0.45, 0.52, p) * (1 - 0.5 * smoothstep(0.75, 0.95, p))
    glide(ctx, flicker.gain, fire * 0.6, 0.3)
    for (const depth of flutter) glide(ctx, depth.gain, fire * 0.4, 0.3)
    glide(ctx, flickerFilter.frequency, 700 + 1600 * heat, 0.3)
    glide(ctx, hiss.gain, db(-11) * smoothstep(0.46, 0.98, p) ** 1.3, 0.3)
    glide(ctx, hissFilter.frequency, 5000 - 2500 * heat, 0.3)
    glide(ctx, sub.gain, db(-19) * smoothstep(0.3, 0.95, p), 0.4)
    glide(ctx, subOsc.frequency, 31 * 2 ** (semis / 36), 0.3)

    // Everything swells as the sky closes in, then stops dead.
    glide(ctx, bus.gain, 1 + 1.8 * crush, 0.15)
    glide(ctx, cut.gain, p >= SILENCE ? 0 : 1, 0.01)

    for (const m of moments) {
      if (crossed(prev, p, m.at)) impact(ctx, hits, m)
    }
    prev = p
  }

  return {
    update,
    stop: () => {
      for (const node of sources) node.stop()
    },
  }
}
