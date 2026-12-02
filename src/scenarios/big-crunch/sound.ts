import { crossed, db, filter, gain, glide, noise, oscillator, reverb, type Stoppable, wander } from '../../engine/audio/synth'
import { crackle, flyby, impact, resonance, rumble, wind } from '../../engine/audio/textures'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { clamp, smoothstep } from '../../engine/mapping'
import { cosmicState } from './model'
import { at, CRUSH_START } from './moments'

// The universe catching fire. A calm, wide chord of resonating air while
// space still grows, which sinks in pitch as everything stretches (like the
// light reddening), then turns dissonant when the galaxies come back. They
// rush in past us, rising in pitch as they approach (blueshift). From then
// on the chord rises with the blueshift and is buried under a growing roar
// (the heated sky, like standing inside a furnace), the crackle and flutter
// of fire and a bright rushing plasma hiss, to an overwhelming crescendo that
// is cut to silence at the crunch.

/** The moment the sound stops dead. */
const SILENCE = 0.996

/** Galaxies falling back toward us: more of them, faster, as the collapse speeds up. */
const INFALL = (() => {
  const list: { at: number; pitch: number; speed: number; seconds: number; pan: number; gain: number }[] = []
  let seed = 5
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let p = at.fallingBack + 0.005; p < at.freezing; p += 0.02 - 0.011 * clamp((p - at.fallingBack) / (at.freezing - at.fallingBack)) + 0.006 * rand()) {
    const k = clamp((p - at.fallingBack) / (at.freezing - at.fallingBack))
    list.push({ at: p, pitch: 350 + 600 * rand() + 400 * k, speed: 0.3 + 0.35 * k, seconds: 4 - 1.6 * k, pan: rand() < 0.5 ? -1 : 1, gain: 0.2 + 0.15 * k })
  }
  return list
})()

export const soundtrack: SoundtrackFactory = (ctx, out) => {
  const parts: Stoppable[] = []
  const keep = <T extends Stoppable>(part: T) => {
    parts.push(part)
    return part
  }

  // Everything, reverb tail included, goes through `cut` so the end is true silence.
  const cut = gain(ctx, 1)
  cut.connect(out)
  const bus = gain(ctx, 1)
  bus.connect(cut)
  const space = reverb(ctx, 7, 2.5)
  const wet = gain(ctx, 0.45)
  space.connect(wet).connect(cut)
  const route = (node: AudioNode, send = 1) => {
    node.connect(bus)
    if (send > 0) node.connect(gain(ctx, send)).connect(space)
  }

  // The chord: A and E in low octaves, sung by air, one voice slightly off
  // so it slowly beats, over a faint pure root.
  const padFilter = filter(ctx, 'lowpass', 500, 0.7)
  const pad = gain(ctx)
  padFilter.connect(pad)
  route(pad)
  const chordAir = keep(resonance(ctx, [55, 82.41, 110, 110.4, 164.81], { q: 55, tilt: -2 }))
  chordAir.out.gain.value = 0.9
  chordAir.out.connect(padFilter)
  const root = keep(oscillator(ctx, 'sine', 55))
  root.connect(gain(ctx, 0.45)).connect(padFilter)

  // Faint high glitter of starlight, only in the reverb.
  const shimmerFilter = filter(ctx, 'bandpass', 4200, 3)
  keep(wander(ctx, shimmerFilter.detune, 500, 0.4))
  const shimmer = gain(ctx)
  keep(noise(ctx, 'pink')).connect(shimmerFilter).connect(shimmer).connect(space)

  // The ominous turn: a flat second and a tritone against the chord.
  const dissFilter = filter(ctx, 'lowpass', 420, 0.7)
  const diss = gain(ctx)
  dissFilter.connect(diss)
  route(diss)
  const dissonant = keep(resonance(ctx, [58.27, 77.78, 116.54, 155.56], { q: 45, tilt: -3, drift: 0.6 }))
  dissonant.out.gain.value = 1.6
  dissonant.out.connect(dissFilter)

  // The roar of the sky heating up: a surging rumble that opens as it gets hotter.
  const roar = keep(rumble(ctx, 80))
  route(roar.out, 0.3)

  // Fire: crackle that thickens with heat, and a band of flame fluttering irregularly.
  const embers = keep(crackle(ctx, 2500))
  route(embers.out, 0.6)
  const flame = keep(wind(ctx, 900, { whistle: 0.4, gusts: 0.9 }))
  route(flame.out, 0.5)
  const flutter = keep(wander(ctx, flame.out.gain, 0, 7))

  // The hiss of plasma: high rushing wind.
  const plasma = keep(wind(ctx, 6000, { whistle: 0.3, gusts: 0.4 }))
  route(plasma.out, 0.8)

  // A sub-bass weight under the collapse.
  const subOsc = keep(oscillator(ctx, 'sine', 31))
  const sub = gain(ctx)
  subOsc.connect(sub).connect(bus)

  // One-shots go through the reverb too.
  const hits = gain(ctx, 0.7)
  route(hits)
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

    chordAir.tune(semis * 100, 0.3)
    glide(ctx, root.detune, semis * 100, 0.3)
    dissonant.tune(semis * 100, 0.3)
    glide(ctx, pad.gain, db(-24) * fadeIn * (1 - 0.4 * smoothstep(0.6, 0.95, p)), 0.4)
    glide(ctx, padFilter.frequency, 500 + 2800 * heat, 0.3)
    glide(ctx, shimmer.gain, db(-30) * fadeIn * (1 - smoothstep(0.25, 0.42, p)), 0.4)
    glide(
      ctx,
      diss.gain,
      db(-27) * smoothstep(at.turnaround + 0.01, at.fallingBack + 0.03, p) * (1 - smoothstep(0.55, 0.7, p)),
      0.4,
    )

    // Rises steadily in decibels from the first warmth of the sky to the end.
    glide(ctx, roar.out.gain, db(-24 + 18 * smoothstep(0.38, 0.97, p)) * smoothstep(0.28, 0.4, p), 0.3)
    roar.tone(80 * 2 ** (heat * 7))
    const fire = smoothstep(0.45, 0.52, p) * (1 - 0.5 * smoothstep(0.75, 0.95, p))
    glide(ctx, flame.out.gain, db(-14) * fire, 0.3)
    glide(ctx, flutter.depth, db(-17) * fire, 0.3)
    flame.pitch(700 + 1600 * heat)
    glide(ctx, embers.out.gain, db(-18) * smoothstep(0.42, 0.52, p), 0.3)
    glide(ctx, embers.density, 0.6 + 2.8 * smoothstep(0.45, 0.97, p), 0.3)
    glide(ctx, embers.tone, 1800 + 4000 * heat, 0.3)
    glide(ctx, plasma.out.gain, db(-14) * smoothstep(0.46, 0.98, p) ** 1.3, 0.3)
    plasma.pitch(5000 - 2500 * heat)
    glide(ctx, sub.gain, db(-19) * smoothstep(0.3, 0.95, p), 0.4)
    glide(ctx, subOsc.frequency, 31 * 2 ** (semis / 36), 0.3)

    // Everything swells as the sky closes in, then stops dead.
    glide(ctx, bus.gain, 1 + 1.8 * crush, 0.15)
    glide(ctx, cut.gain, p >= SILENCE ? 0 : 1, 0.01)

    for (const f of INFALL) {
      if (crossed(prev, p, f.at)) flyby(ctx, hits, f)
    }
    for (const m of moments) {
      if (crossed(prev, p, m.at)) impact(ctx, hits, m)
    }
    prev = p
  }

  return {
    update,
    stop: () => {
      for (const part of parts) part.stop()
    },
  }
}
