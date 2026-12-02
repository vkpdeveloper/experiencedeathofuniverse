import { crossed, db, filter, gain, glide, noiseBuffer, oscillator, reverb, type Stoppable, wander } from '../../engine/audio/synth'
import { crackle, impact, resonance, rumble, wind } from '../../engine/audio/textures'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { keyframes } from '../../engine/mapping'
import { BOUNCE_END, BOUNCE_START } from './physics'

// Collapse, then rebirth. The old universe is in A minor: a calm chord of
// resonating air that sinks as space starts to fall, then a surging roar and
// crackling fire that grow with the temperature. Near the bounce the roar
// thins into singing glass and a quickening crackle (the quantum foam), then
// everything stops for a held breath. The new universe arrives as an
// enormous, blooming D major chord, roars back as the new fire, hushes
// through the dark ages and lights up with struck chimes as the first stars
// ignite.
//
// Every continuous layer is a pure function of progress (keyframes below);
// only the impacts and chimes are one-shots.

/** Level in dB by progress, with a fixed trim for how many voices the layer sums. */
const level = (points: readonly (readonly [number, number])[], trim = 0) => {
  const f = keyframes(points)
  return (p: number) => db(f(p) + trim)
}
const OFF = -90

/** The calm A minor pad of today (A2, E3, B3, C4), sinking as space falls. */
const PAD = [110, 164.81, 246.94, 261.63]
/** The new universe's chord, D major add 9, spread over four octaves. */
const CHORD = [73.42, 110, 146.83, 185, 220, 329.63, 369.99, 587.33]
/** Bell partials for the glassy quantum layer (inharmonic, like struck glass). */
const GLASS = [1318.5, 1975.5, 2793.8, 3729.3, 4434.9]
/** D major pentatonic chimes for the first stars. */
const CHIMES = [587.33, 659.25, 739.99, 880, 987.77, 1174.66, 1318.51, 1479.98]

// Layer levels in dB, by progress.
const padLevel = level([[0, -20], [0.09, -19], [0.2, -24], [0.27, -40], [0.32, OFF], [0.74, OFF], [0.77, -30], [0.8, -24], [0.9, -21], [1, -26]], -11)
const padPitch = keyframes([[0, 0], [0.09, 0], [0.2, -300], [0.3, -700], [0.74, 0]]) // cents: the old world sinks
const roarLevel = level([[0, OFF], [0.1, -42], [0.18, -24], [0.25, -15], [0.33, -11], [0.38, -16], [0.44, -30], [0.46, OFF],
  [0.585, OFF], [0.6, -16], [0.68, -19], [0.725, -26], [0.75, -40], [0.77, OFF]])
const roarTone = keyframes([[0.1, 140], [0.2, 400], [0.27, 1800], [0.34, 5000], [0.585, 3000], [0.6, 4500], [0.725, 900], [0.76, 300]])
const roarThin = keyframes([[0.34, 20], [0.44, 2500], [0.46, 4000], [0.585, 20]]) // highpass: the roar turns to hiss
const subLevel = level([[0, OFF], [0.12, -40], [0.25, -24], [0.35, -20], [0.43, -30], [0.46, OFF], [0.59, OFF], [0.6, -22], [0.7, -28], [0.76, OFF]])
const subPitch = keyframes([[0.12, 36], [0.35, 48], [0.46, 60], [0.6, 34], [0.76, 30]])
const glassLevel = level([[0, OFF], [0.33, OFF], [0.37, -32], [0.43, -22], [0.465, -19], [0.47, -19], [0.48, OFF], [0.75, OFF], [0.76, -40], [0.785, -34], [0.8, OFF]], -8)
const tickLevel = level([[0, OFF], [0.36, OFF], [0.4, -28], [0.44, -20], [0.466, -15], [0.47, -15], [0.48, OFF]])
const tickRate = keyframes([[0.36, 3], [0.43, 9], [0.465, 26]])
const chordLevel = level([[0, OFF], [0.48, OFF], [0.5, -14], [0.555, -15], [0.59, -13], [0.65, -19], [0.725, -22], [0.75, -30],
  [0.785, -27], [0.86, -21], [0.95, -19], [1, -24]], -9)
const chordTone = keyframes([[0.48, 300], [0.52, 2400], [0.58, 6000], [0.62, 3000], [0.72, 900], [0.77, 500], [0.86, 1600], [1, 1200]])
const riseLevel = level([[0, OFF], [0.55, OFF], [0.565, -24], [0.588, -16], [0.595, OFF], [0.735, OFF], [0.75, -34], [0.785, -30], [0.8, OFF]])
const riseTone = keyframes([[0.555, 400], [0.59, 9000], [0.735, 200], [0.785, 900]])
/** Gas falling into the first clumps: a slow upward slide. */
const gatherPitch = keyframes([[0.735, 146.83], [0.785, 220]])

/** A deterministic pseudo-random number for step n (so scrubbing gives the same ticks). */
const hash = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

/** First-star ignitions, roughly following the cluster birth times on screen. */
const IGNITIONS = [0.787, 0.795, 0.801, 0.808, 0.812, 0.819, 0.824, 0.83, 0.836, 0.845, 0.853, 0.862, 0.875, 0.89]

export const sound: SoundtrackFactory = (ctx, out) => {
  const parts: Stoppable[] = []
  const keep = <T extends Stoppable>(part: T) => {
    parts.push(part)
    return part
  }

  // Bus: dry plus a large dark space. Both can be cut for the held breath.
  const bus = gain(ctx, 1)
  const hall = reverb(ctx, 7, 2.6)
  const send = gain(ctx, 0.55)
  const wet = gain(ctx, 1)
  bus.connect(out)
  bus.connect(send).connect(hall).connect(wet).connect(out)

  // Pad: air resonating at the old chord and its octaves, a faint pure core
  // under it, through a gentle lowpass.
  const padGain = gain(ctx)
  const padFilter = filter(ctx, 'lowpass', 900)
  padFilter.connect(padGain).connect(bus)
  const padAir = keep(resonance(ctx, [...PAD, ...PAD.map((f) => f * 2)], { q: 60, tilt: -2, rate: 0.15 }))
  padAir.out.gain.value = 4
  padAir.out.connect(padFilter)
  const padCore = PAD.map((f) => {
    const o = keep(oscillator(ctx, 'sine', f))
    o.connect(gain(ctx, 0.4)).connect(padFilter)
    return o
  })

  // Roar: a surging rumble and rushing fire, opened by temperature, thinned
  // to a hiss near the bounce.
  const roarGain = gain(ctx)
  const roarHigh = filter(ctx, 'highpass', 20, 0.7)
  roarHigh.connect(roarGain).connect(bus)
  const roar = keep(rumble(ctx, 140))
  roar.out.gain.value = 0.75
  roar.out.connect(roarHigh)
  const blaze = keep(wind(ctx, 400, { whistle: 0.3, gusts: 0.9 }))
  blaze.out.gain.value = 0.5
  blaze.out.connect(roarHigh)
  const embers = keep(crackle(ctx, 2500))
  embers.out.gain.value = 0.35
  embers.out.connect(roarHigh)

  // Sub rumble under the roar.
  const subGain = gain(ctx)
  const sub = keep(oscillator(ctx, 'sine', 36))
  sub.connect(subGain).connect(bus)

  // Glass: air singing at bell partials, each shimmering on its own.
  const glassGain = gain(ctx)
  glassGain.connect(bus)
  const glass = keep(resonance(ctx, GLASS, { q: 180, tilt: -1.5, drift: 1, rate: 0.7 }))
  glass.out.gain.value = 3
  glass.out.connect(glassGain)

  // The quantum foam: a crackle that quickens toward the bounce, like a
  // Geiger counter pressed against it.
  const tickGain = gain(ctx)
  tickGain.connect(bus)
  const foam = keep(crackle(ctx, 3500))
  foam.out.gain.value = 1.5
  foam.out.connect(tickGain)

  // The new universe's chord: air resonating at every note over a pure core,
  // through a lowpass that blooms open. Two slightly detuned choirs make it wide.
  const chordGain = gain(ctx)
  const chordFilter = filter(ctx, 'lowpass', 300, 1.2)
  chordFilter.connect(chordGain).connect(bus)
  for (const [cents, q] of [[-7, 45], [7, 80]] as const) {
    const choir = keep(resonance(ctx, CHORD, { q, tilt: -1, rate: 0.2 }))
    choir.out.gain.value = 1.7
    choir.tune(cents, 0.01)
    choir.out.connect(chordFilter)
  }
  CHORD.slice(0, 5).forEach((f, i) => {
    keep(oscillator(ctx, 'sine', f, i % 2 ? 4 : -4)).connect(gain(ctx, 0.12)).connect(chordFilter)
  })

  // Rising sweeps: inflation's rushing whoosh, and the gas gathering in the dark ages.
  const riseGain = gain(ctx)
  riseGain.connect(bus)
  const whoosh = keep(wind(ctx, 400, { whistle: 1, gusts: 0.5 }))
  whoosh.out.gain.value = 1
  whoosh.out.connect(riseGain)
  const gather = keep(oscillator(ctx, 'sine', 146.83))
  const gatherGain = gain(ctx, 0.4)
  gather.connect(gatherGain).connect(riseGain)
  keep(wander(ctx, gather.detune, 6, 0.3))

  /** A struck chime: the tick of the strike, then two glass partials. */
  function chime(frequency: number, loudness: number) {
    const t = ctx.currentTime
    const env = gain(ctx)
    env.gain.setValueAtTime(0, t)
    env.gain.linearRampToValueAtTime(loudness, t + 0.01)
    env.gain.exponentialRampToValueAtTime(1e-4, t + 4)
    env.connect(bus)
    for (const [ratio, amount] of [[1, 1], [2.76, 0.25]] as const) {
      const o = ctx.createOscillator()
      o.frequency.value = frequency * ratio
      const g = gain(ctx, amount)
      o.connect(g).connect(env)
      o.start(t)
      o.stop(t + 4)
      o.onended = () => {
        g.disconnect()
        if (ratio === 1) env.disconnect()
      }
    }
    const strike = ctx.createBufferSource()
    strike.buffer = noiseBuffer(ctx, 'white')
    const strikeEnv = gain(ctx)
    strikeEnv.gain.setValueAtTime(0.4, t)
    strikeEnv.gain.exponentialRampToValueAtTime(1e-4, t + 0.02)
    strike.connect(filter(ctx, 'highpass', 5000)).connect(strikeEnv).connect(env)
    strike.start(t, Math.random() * 5)
    strike.stop(t + 0.03)
  }

  let prev = -1
  return {
    update(p) {
      const breath = p >= BOUNCE_START && p < BOUNCE_END
      // Cut fast into the held breath, bloom slowly out of it.
      const fade = breath ? 0.05 : 0.25
      glide(ctx, bus.gain, breath ? 0 : 1, breath ? 0.05 : 0.02)
      glide(ctx, wet.gain, breath ? 0 : 1, breath ? 0.05 : 0.02)

      glide(ctx, padGain.gain, padLevel(p), fade)
      padAir.tune(padPitch(p), 0.3)
      for (const o of padCore) glide(ctx, o.detune, padPitch(p), 0.3)

      const tone = roarTone(p)
      glide(ctx, roarGain.gain, roarLevel(p), fade)
      roar.tone(tone, 0.3)
      blaze.pitch(Math.max(300, tone * 0.8), 0.3)
      glide(ctx, embers.density, 0.5 + tone / 2000, 0.3)
      glide(ctx, roarHigh.frequency, p > 0.34 && p < 0.585 ? roarThin(p) : 20, 0.3)
      glide(ctx, subGain.gain, subLevel(p), fade)
      glide(ctx, sub.frequency, subPitch(p), 0.3)

      glide(ctx, glassGain.gain, glassLevel(p), fade)
      glide(ctx, tickGain.gain, tickLevel(p), fade)
      glide(ctx, foam.density, tickRate(p) / 6, 0.1)

      glide(ctx, chordGain.gain, chordLevel(p), p < 0.52 ? 1.2 : 0.4)
      glide(ctx, chordFilter.frequency, chordTone(p), p < 0.52 ? 1.5 : 0.4)
      glide(ctx, riseGain.gain, riseLevel(p), 0.2)
      whoosh.pitch(riseTone(p), 0.15)
      glide(ctx, gather.frequency, gatherPitch(p), 0.3)
      glide(ctx, gatherGain.gain, p > 0.7 ? 0.4 : 0, 0.3)

      // One-shots, only while watching forwards.
      if (crossed(prev, p, BOUNCE_END)) {
        impact(ctx, bus, { gain: db(-3), pitch: 38, decay: 7, noiseAmount: 0.7, brightness: 4000 })
      }
      if (crossed(prev, p, 0.59)) {
        // Reheating: the new fire ignites.
        impact(ctx, bus, { gain: db(-8), pitch: 55, decay: 4, noiseAmount: 0.9, brightness: 7000 })
      }
      IGNITIONS.forEach((at, i) => {
        if (crossed(prev, p, at)) chime(CHIMES[Math.floor(hash(i + 3) * CHIMES.length)], db(-16 - 4 * hash(i + 11)))
      })
      prev = p
    },
    stop() {
      for (const part of parts) part.stop()
    },
  }
}
