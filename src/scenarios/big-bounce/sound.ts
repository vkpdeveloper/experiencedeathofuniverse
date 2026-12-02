import { crossed, db, glide, impact, noise, oscillator, reverb } from '../../engine/audio/synth'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { keyframes } from '../../engine/mapping'
import { BOUNCE_END, BOUNCE_START } from './physics'

// Collapse, then rebirth. The old universe is in A minor: a calm pad that sinks
// as space starts to fall, then a roar that grows with the temperature. Near
// the bounce the roar thins into glass and digital ticking, then everything
// stops for a held breath. The new universe arrives as a blooming D major
// chord, roars back as the new fire, hushes through the dark ages and lights up
// with warm chimes as the first stars ignite.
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
  const sources: AudioScheduledSourceNode[] = []
  const keep = <T extends AudioScheduledSourceNode>(s: T) => {
    sources.push(s)
    return s
  }
  const gain = (value = 0) => {
    const g = ctx.createGain()
    g.gain.value = value
    return g
  }
  const filter = (type: BiquadFilterType, frequency: number, q = 0.7) => {
    const f = ctx.createBiquadFilter()
    f.type = type
    f.frequency.value = frequency
    f.Q.value = q
    return f
  }

  // Bus: dry plus a large dark space. Both can be cut for the held breath.
  const bus = gain(1)
  const hall = reverb(ctx, 7, 2.6)
  const send = gain(0.55)
  const wet = gain(1)
  bus.connect(out)
  bus.connect(send).connect(hall).connect(wet).connect(out)

  // Pad: soft detuned triangles through a gentle lowpass.
  const padGain = gain()
  const padFilter = filter('lowpass', 900)
  padFilter.connect(padGain).connect(bus)
  const padOscs = PAD.flatMap((f) => [
    keep(oscillator(ctx, 'triangle', f, -6)),
    keep(oscillator(ctx, 'sine', f * 2, 5)),
  ])
  for (const o of padOscs) o.connect(padFilter)

  // Roar: brown plus pink noise, opened by temperature, thinned near the bounce.
  const roarGain = gain()
  const roarLow = filter('lowpass', 200, 0.9)
  const roarHigh = filter('highpass', 20, 0.7)
  keep(noise(ctx, 'brown')).connect(roarLow)
  const pink = keep(noise(ctx, 'pink'))
  const pinkGain = gain(0.6)
  pink.connect(pinkGain).connect(roarLow)
  roarLow.connect(roarHigh).connect(roarGain).connect(bus)

  // Sub rumble under the roar.
  const subGain = gain()
  const sub = keep(oscillator(ctx, 'sine', 36))
  sub.connect(subGain).connect(bus)

  // Glass: bell partials with a slow shimmer.
  const glassGain = gain()
  const shimmer = gain(1)
  const shimmerLfo = keep(oscillator(ctx, 'sine', 0.7))
  const shimmerDepth = gain(0.35)
  shimmerLfo.connect(shimmerDepth).connect(shimmer.gain)
  shimmer.connect(glassGain).connect(bus)
  GLASS.forEach((f, i) => keep(oscillator(ctx, 'sine', f, i * 7 - 14)).connect(shimmer))

  // Digital ticks: a square tone hopping between random pitches, chopped by a square LFO.
  const tickGain = gain()
  const tickGate = gain(0.5)
  const tickLfo = keep(oscillator(ctx, 'square', 3))
  const tickDepth = gain(0.5)
  tickLfo.connect(tickDepth).connect(tickGate.gain)
  const tick = keep(oscillator(ctx, 'square', 1200))
  const tickTone = filter('bandpass', 2500, 2)
  tick.connect(tickTone).connect(tickGate).connect(tickGain).connect(bus)

  // The new universe's chord: detuned saws through a lowpass that blooms open.
  const chordGain = gain()
  const chordFilter = filter('lowpass', 300, 1.2)
  chordFilter.connect(chordGain).connect(bus)
  CHORD.forEach((f, i) => {
    keep(oscillator(ctx, 'sawtooth', f, i % 2 ? 7 : -7)).connect(chordFilter)
  })

  // Rising sweeps: inflation's whoosh, and the gas gathering in the dark ages.
  const riseGain = gain()
  const riseFilter = filter('bandpass', 400, 3)
  keep(noise(ctx, 'pink')).connect(riseFilter)
  const gather = keep(oscillator(ctx, 'sine', 146.83))
  const gatherGain = gain(0.4)
  gather.connect(gatherGain).connect(riseGain)
  riseFilter.connect(riseGain).connect(bus)

  function chime(frequency: number, loudness: number) {
    const t = ctx.currentTime
    const env = ctx.createGain()
    env.gain.setValueAtTime(0, t)
    env.gain.linearRampToValueAtTime(loudness, t + 0.01)
    env.gain.exponentialRampToValueAtTime(1e-4, t + 4)
    env.connect(bus)
    for (const [ratio, amount] of [[1, 1], [2.76, 0.25]] as const) {
      const o = ctx.createOscillator()
      o.frequency.value = frequency * ratio
      const g = ctx.createGain()
      g.gain.value = amount
      o.connect(g).connect(env)
      o.start(t)
      o.stop(t + 4)
      o.onended = () => {
        g.disconnect()
        if (ratio === 1) env.disconnect()
      }
    }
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
      for (const o of padOscs) glide(ctx, o.detune, padPitch(p) + (o.type === 'sine' ? 5 : -6), 0.3)

      glide(ctx, roarGain.gain, roarLevel(p), fade)
      glide(ctx, roarLow.frequency, roarTone(p), 0.3)
      glide(ctx, roarHigh.frequency, p > 0.34 && p < 0.585 ? roarThin(p) : 20, 0.3)
      glide(ctx, subGain.gain, subLevel(p), fade)
      glide(ctx, sub.frequency, subPitch(p), 0.3)

      glide(ctx, glassGain.gain, glassLevel(p), fade)
      glide(ctx, tickGain.gain, tickLevel(p), fade)
      const rate = tickRate(p)
      glide(ctx, tickLfo.frequency, rate, 0.1)
      // A new pitch for every few ticks, from a fixed pseudo-random sequence.
      const step = Math.floor(p * 900)
      glide(ctx, tick.frequency, 600 + 2600 * hash(step), 0.012)

      glide(ctx, chordGain.gain, chordLevel(p), p < 0.52 ? 1.2 : 0.4)
      glide(ctx, chordFilter.frequency, chordTone(p), p < 0.52 ? 1.5 : 0.4)
      glide(ctx, riseGain.gain, riseLevel(p), 0.2)
      glide(ctx, riseFilter.frequency, riseTone(p), 0.15)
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
      for (const s of sources) s.stop()
    },
  }
}
