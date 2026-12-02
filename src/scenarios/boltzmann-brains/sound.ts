import { crossed, db, glide, impact, noise, oscillator, reverb } from '../../engine/audio/synth'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { keyframes, smoothstep } from '../../engine/mapping'
import { createRng, deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { blackHoleFlashes, pairTimes } from './clouds'
import { BRAIN, P, RECUR } from './physics'

// Existential and eerie. A warm open chord for today's sky that cools, sinks
// and fades with the stars; glass notes as the last black holes pop; then an
// almost silent void, a low hum with faint crackles, every fluctuation a
// fragile glassy flicker. The brain is a whispering choir that forms, thinks
// in a few trembling notes and dissolves. The recurrence is a slow rising
// swell that lands exactly on the opening sound: every layer's level, pitch
// and filter is a function of progress, equal at progress 0 and from P.home on.

const level = (points: [number, number][]) => {
  const curve = keyframes(points)
  return (p: number) => db(curve(p))
}
const H = P.horizon
const R = RECUR.start
const HOME = P.home

// The opening sky: full at the start and again from HOME on.
const skyLevel = level([[0, -12], [0.08, -12], [0.14, -17], [H - 0.01, -32], [H + 0.02, -80], [R, -80], [R + 0.05, -30], [0.9, -17], [HOME, -12]])
const skyCutoff = keyframes([[0, 2400], [0.08, 2200], [0.15, 900], [H, 260], [R, 260], [0.9, 1500], [HOME, 2400]])
// The chord sinks a little as the galaxy cools, and climbs back with the recurrence.
const skyDetune = keyframes([[0, 0], [0.08, 0], [H, -60], [R, -60], [HOME, 0]])
const shimmerLevel = level([[0, -25], [0.08, -26], [0.13, -38], [0.16, -80], [R + 0.04, -80], [0.91, -29], [HOME, -25]])
// The void: a low hum and a breath of dark air, never quite silence.
const voidLevel = level([[0.13, -80], [H - 0.01, -23], [P.brain, -23], [0.7, -24], [R + 0.02, -26], [0.9, -80]])
// The brain's choir, then fainter echoes of it from the other brains.
const choirLevel = level([[BRAIN.start, -80], [BRAIN.start + 0.02, -28], [BRAIN.formed, -15], [BRAIN.thinkEnd, -14], [BRAIN.end, -25], [0.66, -21], [0.7, -24], [0.725, -80]])
const whisperLevel = level([[BRAIN.start - 0.01, -80], [BRAIN.start + 0.015, -22], [BRAIN.formed, -26], [BRAIN.thinkEnd, -25], [BRAIN.end - 0.01, -20], [0.66, -25], [0.72, -80]])
// The vowel opens while the brain thinks ("oo" to "ah") and closes as it dissolves.
const formant1 = keyframes([[BRAIN.start, 320], [BRAIN.formed, 520], [0.575, 720], [BRAIN.thinkEnd, 650], [BRAIN.end, 360]])
const formant2 = keyframes([[BRAIN.start, 800], [BRAIN.formed, 1000], [0.575, 1150], [BRAIN.thinkEnd, 1100], [BRAIN.end, 850]])
// A whole star: a deep warm tone that swells as it ignites.
const starLevel = level([[P.star, -80], [0.728, -30], [0.74, -14], [0.77, -15], [0.798, -80]])
const starCutoff = keyframes([[P.star, 150], [0.74, 900], [0.77, 700], [0.798, 150]])
// The recurrence swell: rising air that hands over to the sky at HOME.
const swellLevel = level([[R - 0.006, -80], [R + 0.015, -22], [0.9, -16], [HOME - 0.008, -13], [HOME + 0.006, -80]])
const swellFreq = keyframes([[R, 180], [0.9, 1200], [HOME, 3200]])

// The thinking melody: a few notes, one per stretch of thought (A minor, unresolved).
const THOUGHT = [440, 523.25, 493.88, 659.25, 587.33, 523.25, 493.88]
const thoughtAt = (p: number) => {
  const k = (p - BRAIN.formed) / (BRAIN.thinkEnd - BRAIN.formed)
  if (k < 0 || k >= 1) return 440
  return THOUGHT[Math.floor(k * THOUGHT.length)]
}

type Source = OscillatorNode | AudioBufferSourceNode

export const sound: SoundtrackFactory = (ctx, out) => {
  const sources: Source[] = []
  const keep = <T extends Source>(s: T) => {
    sources.push(s)
    return s
  }

  const bus = ctx.createGain()
  bus.connect(out)
  const space = reverb(ctx, 8, 2.2)
  const wet = ctx.createGain()
  wet.gain.value = 0.6
  space.connect(wet).connect(out)
  const send = (node: AudioNode, dry = 1) => {
    const g = ctx.createGain()
    g.gain.value = dry
    node.connect(g).connect(bus)
    node.connect(space)
  }
  const layer = (input: AudioNode, dry = 1) => {
    const g = ctx.createGain()
    g.gain.value = 0
    input.connect(g)
    send(g, dry)
    return g
  }

  // ---- the opening sky: A add9, soft and wide
  const skyFilter = ctx.createBiquadFilter()
  skyFilter.type = 'lowpass'
  skyFilter.Q.value = 0.6
  const sky = layer(skyFilter, 0.8)
  const skyVoices = [110, 164.81, 246.94, 277.18, 329.63].map((f, i) => {
    const osc = keep(oscillator(ctx, i === 0 ? 'sawtooth' : 'triangle', f))
    const g = ctx.createGain()
    g.gain.value = i === 0 ? 0.18 : 0.3
    osc.connect(g).connect(skyFilter)
    return osc
  })
  const breath = keep(oscillator(ctx, 'sine', 0.06))
  const breathDepth = ctx.createGain()
  breathDepth.gain.value = 180
  breath.connect(breathDepth).connect(skyFilter.frequency)

  const shimmerSum = ctx.createGain()
  const shimmer = layer(shimmerSum, 0.4)
  for (const [f, rate] of [[1318.5, 0.09], [1760, 0.13], [2489, 0.21]]) {
    const am = ctx.createGain()
    am.gain.value = 0.5
    const lfo = keep(oscillator(ctx, 'sine', rate))
    const depth = ctx.createGain()
    depth.gain.value = 0.5
    lfo.connect(depth).connect(am.gain)
    keep(oscillator(ctx, 'sine', f)).connect(am).connect(shimmerSum)
  }

  // ---- the void: a beating low hum and dark air
  const voidSum = ctx.createGain()
  const hum = layer(voidSum, 1)
  for (const f of [55, 110, 110.4, 164.8]) {
    const g = ctx.createGain()
    g.gain.value = f > 150 ? 0.15 : f > 100 ? 0.3 : 0.35
    keep(oscillator(ctx, 'sine', f)).connect(g).connect(voidSum)
  }
  const airFilter = ctx.createBiquadFilter()
  airFilter.type = 'bandpass'
  airFilter.frequency.value = 420
  airFilter.Q.value = 1.2
  const airGain = ctx.createGain()
  airGain.gain.value = 1.4
  keep(noise(ctx, 'pink')).connect(airFilter).connect(airGain).connect(voidSum)

  // ---- the brain: a detuned vocal cluster through two formants, plus a whisper
  const formantA = ctx.createBiquadFilter()
  formantA.type = 'bandpass'
  formantA.Q.value = 6
  const formantB = ctx.createBiquadFilter()
  formantB.type = 'bandpass'
  formantB.Q.value = 8
  const choirIn = ctx.createGain()
  choirIn.connect(formantA)
  choirIn.connect(formantB)
  const choirSum = ctx.createGain()
  choirSum.gain.value = 6
  formantA.connect(choirSum)
  formantB.connect(choirSum)
  const choir = layer(choirSum, 0.5)
  const choirVoices = [220, 261.63, 277.18, 329.63, 440].map((f, i) => {
    const osc = keep(oscillator(ctx, 'sawtooth', f, (i - 2) * 7))
    // Each voice trembles at its own rate.
    const vibrato = keep(oscillator(ctx, 'sine', 4.2 + i * 0.6))
    const depth = ctx.createGain()
    depth.gain.value = 9
    vibrato.connect(depth).connect(osc.detune)
    const g = ctx.createGain()
    g.gain.value = 0.2
    osc.connect(g).connect(choirIn)
    return osc
  })
  const lead = choirVoices[4]
  const whisperFilter = ctx.createBiquadFilter()
  whisperFilter.type = 'bandpass'
  whisperFilter.frequency.value = 2600
  whisperFilter.Q.value = 3
  const whisperAm = ctx.createGain()
  whisperAm.gain.value = 0.6
  const whisperLfo = keep(oscillator(ctx, 'sine', 0.7))
  const whisperDepth = ctx.createGain()
  whisperDepth.gain.value = 0.4
  whisperLfo.connect(whisperDepth).connect(whisperAm.gain)
  keep(noise(ctx, 'white')).connect(whisperFilter).connect(whisperAm)
  const whisper = layer(whisperAm, 0.4)

  // ---- a whole star: a deep warm fifth with a roar
  const starFilter = ctx.createBiquadFilter()
  starFilter.type = 'lowpass'
  starFilter.Q.value = 0.8
  const star = layer(starFilter, 1)
  for (const [f, type, gain] of [[73.42, 'sawtooth', 0.25], [110, 'sawtooth', 0.18], [146.83, 'triangle', 0.3]] as const) {
    const g = ctx.createGain()
    g.gain.value = gain
    keep(oscillator(ctx, type, f, f > 100 ? 5 : -5)).connect(g).connect(starFilter)
  }
  const roarGain = ctx.createGain()
  roarGain.gain.value = 0.5
  keep(noise(ctx, 'brown')).connect(roarGain).connect(starFilter)

  // ---- the recurrence swell
  const swellFilter = ctx.createBiquadFilter()
  swellFilter.type = 'bandpass'
  swellFilter.Q.value = 2
  keep(noise(ctx, 'pink')).connect(swellFilter)
  const swellTone = ctx.createGain()
  const swellAir = ctx.createGain()
  swellAir.gain.value = 4
  swellFilter.connect(swellAir).connect(swellTone)
  for (const f of [220, 330]) {
    const g = ctx.createGain()
    g.gain.value = 0.12
    keep(oscillator(ctx, 'sine', f)).connect(g).connect(swellTone)
  }
  const swell = layer(swellTone, 0.7)

  // ---- one-shots
  const pan = (node: AudioNode, x: number) => {
    const panner = ctx.createStereoPanner()
    panner.pan.value = x
    node.connect(panner)
    send(panner, 0.7)
    return panner
  }

  /** A fragile glass note: a few inharmonic partials, struck softly. */
  const glass = (frequency: number, gain: number, decay = 2.5, x = 0) => {
    const t = ctx.currentTime
    const env = ctx.createGain()
    env.gain.setValueAtTime(0, t)
    env.gain.linearRampToValueAtTime(gain, t + 0.004)
    env.gain.exponentialRampToValueAtTime(1e-4, t + decay)
    const panner = pan(env, x)
    for (const [ratio, amount] of [[1, 1], [2.76, 0.35], [5.4, 0.15], [8.9, 0.06]]) {
      const osc = ctx.createOscillator()
      osc.frequency.value = frequency * ratio
      const g = ctx.createGain()
      g.gain.value = amount
      osc.connect(g).connect(env)
      osc.start(t)
      osc.stop(t + decay + 0.05)
      if (ratio === 1) osc.onended = () => panner.disconnect()
    }
  }

  /** A crackle of the thermal bath: a few milliseconds of filtered noise. */
  const crackle = (gain: number, frequency: number, x: number) => {
    const t = ctx.currentTime
    const src = noise(ctx, 'white')
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = frequency
    filter.Q.value = 1.5
    const env = ctx.createGain()
    env.gain.setValueAtTime(gain, t)
    env.gain.exponentialRampToValueAtTime(1e-4, t + 0.03)
    src.connect(filter).connect(env)
    const panner = pan(env, x)
    src.stop(t + 0.04)
    src.onended = () => panner.disconnect()
  }

  const rng = createRng(deriveSeed(sessionSeed, 'bb-sound'))
  const PAIR_NOTES = [1567.98, 1760, 2093, 2349.3, 2637]
  const events: { at: number; fire: () => void }[] = []
  const at = (time: number, fire: () => void) => events.push({ at: time, fire })

  // The last black holes, each a glass note; the central one a deep, ringing chord.
  const holes = blackHoleFlashes(sessionSeed)
  holes.holes.forEach((t, i) => {
    const x = rng.range(-0.7, 0.7)
    at(t, () => glass([880, 1046.5, 1174.7, 1318.5, 1568][i % 5], 0.06, 2.5, x))
  })
  at(holes.last, () => {
    impact(ctx, bus, { gain: 0.3, pitch: 30, decay: 7, noiseAmount: 0.5, brightness: 3000 })
    glass(659.25, 0.16, 6)
    glass(987.77, 0.1, 6)
  })
  // Each pair: a faint flicker as it appears, a brighter one as it annihilates.
  for (const { start, end } of pairTimes(sessionSeed)) {
    const x = rng.range(-0.8, 0.8)
    const note = PAIR_NOTES[rng.int(0, PAIR_NOTES.length)]
    at(start, () => glass(note, 0.04, 1.2, x))
    at(end, () => {
      glass(note * 1.5, 0.07, 1.8, x)
      crackle(0.12, 5000, x)
    })
  }
  // Atoms, a molecule, water, a grain of dust: each a soft glass chord as it forms.
  for (const [t, f] of [[0.418, 1046.5], [0.433, 1174.7], [0.45, 880], [0.467, 783.99], [0.487, 659.25]] as const) {
    at(t, () => {
      glass(f, 0.06, 3.5, -0.3)
      glass(f * 1.5, 0.035, 3.5, 0.3)
    })
  }
  // The thermal bath crackles all through the void.
  for (let t = H; t < 0.84; t += rng.range(0.0005, 0.003)) {
    const gain = 0.04 + 0.12 * rng.next() ** 3
    const f = rng.range(1800, 7000)
    const x = rng.range(-0.9, 0.9)
    at(t, () => crackle(gain, f, x))
  }
  // The star ignites.
  at(0.733, () => impact(ctx, bus, { gain: 0.22, pitch: 40, decay: 5, noiseAmount: 0.7, brightness: 900 }))
  events.sort((a, b) => a.at - b.at)

  let prev = 0
  let next = 0

  return {
    update(p) {
      glide(ctx, sky.gain, skyLevel(p), 0.4)
      glide(ctx, skyFilter.frequency, skyCutoff(p), 0.4)
      const detune = skyDetune(p)
      for (const osc of skyVoices) glide(ctx, osc.detune, detune, 0.4)
      glide(ctx, shimmer.gain, shimmerLevel(p), 0.4)
      glide(ctx, hum.gain, voidLevel(p), 0.5)

      glide(ctx, choir.gain, choirLevel(p), 0.3)
      glide(ctx, whisper.gain, whisperLevel(p), 0.3)
      glide(ctx, formantA.frequency, formant1(p), 0.3)
      glide(ctx, formantB.frequency, formant2(p), 0.3)
      glide(ctx, lead.frequency, thoughtAt(p), 0.12)
      // The echoes sing the same cluster a fifth higher.
      const echo = smoothstep(BRAIN.end - 0.01, BRAIN.end + 0.01, p)
      for (const [i, osc] of choirVoices.entries()) glide(ctx, osc.detune, (i - 2) * 7 + 700 * echo, 0.5)

      glide(ctx, star.gain, starLevel(p), 0.3)
      glide(ctx, starFilter.frequency, starCutoff(p), 0.3)
      glide(ctx, swell.gain, swellLevel(p), 0.4)
      glide(ctx, swellFilter.frequency, swellFreq(p), 0.4)

      // One-shots, only while watching forward. After a jump, skip to the new spot.
      if (p < prev || p - prev >= 0.02) {
        next = events.findIndex((e) => e.at > p)
        if (next < 0) next = events.length
      }
      while (next < events.length && events[next].at <= p) {
        if (crossed(prev, p, events[next].at)) events[next].fire()
        next++
      }
      prev = p
    },
    stop() {
      for (const s of sources) s.stop()
    },
  }
}
