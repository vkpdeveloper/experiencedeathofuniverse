import { crossed, db, glide, impact, noise, oscillator, reverb } from '../../engine/audio/synth'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { keyframes } from '../../engine/mapping'
import { GAP, gapAt, momentAt, temperature, VP } from './model'

// A vast, slow breathing cycle. A warm A major chord for today's galaxy; the
// long emptying is a fading exhale of noise; then one drone per brane, the
// same notes a hair apart, so they beat against each other faster and faster
// as the gap closes. The collision is a massive strike, the new universe
// swells and darkens as it cools, and the warm chord returns as galaxies form.
// Every layer follows the position within a cycle, so each repeat in the last
// chapter replays the same motif, quieter, duller and further away.

const level = (points: [number, number][]) => {
  const curve = keyframes(points)
  return (x: number) => db(curve(x))
}

const B = VP.bang
// Levels in dB against the position within one cycle (0 today, 0.88 the next today).
const chordLevel = level([[0, -17], [0.06, -17], [0.2, -24], [0.26, -32], [0.32, -75], [0.7, -60], [0.73, -30], [0.8, -20], [0.84, -18], [VP.cycleEnd, -17]])
const chordCutoff = keyframes([[0, 2200], [0.07, 1800], [0.2, 650], [0.3, 250], [0.7, 300], [0.8, 1200], [VP.cycleEnd, 2200]])
const shimmerLevel = level([[0, -30], [0.07, -32], [0.18, -45], [0.24, -80], [0.74, -80], [0.8, -34], [VP.cycleEnd, -30]])
const exhaleLevel = level([[0.05, -75], [0.085, -24], [0.15, -27], [0.22, -30], [0.3, -46], [0.36, -80]])
const exhaleCutoff = keyframes([[0.07, 1800], [0.22, 700], [0.32, 250]])
const droneLevel = level([[0.19, -80], [0.24, -28], [VP.accelEnd, -25], [0.45, -22], [VP.kinetic, -17], [B - 0.001, -15], [B + 0.0005, -90]])
const droneCutoff = keyframes([[0, 300], [1, 2600]])
const riserLevel = level([[0.5, -80], [0.53, -40], [0.555, -28], [B - 0.001, -22], [B + 0.0005, -90]])
const riserFreq = keyframes([[0.5, 300], [B, 4500]])
const swellLevel = level([[B - 0.001, -90], [B + 0.002, -30], [0.585, -17], [0.64, -16], [0.67, -14], [VP.recombination, -13], [0.75, -18], [0.8, -50], [0.82, -90]])
// The new universe's brightness follows its temperature (log10 K).
const swellCutoff = keyframes([[2, 550], [3.5, 800], [4, 1200], [8, 3000], [23, 7000]])
const rumbleLevel = level([[B - 0.001, -90], [B + 0.002, -14], [0.6, -24], [0.66, -36], [VP.recombination, -60], [0.72, -90]])

/** Beat rate between the two brane drones (Hz): slow when far apart, a flutter at contact. */
const beatAt = (gap: number) => 0.3 + 11 * Math.max(0, 1 - gap / GAP) ** 2.5

export const sound: SoundtrackFactory = (ctx, out) => {
  const sources: (OscillatorNode | AudioBufferSourceNode)[] = []
  const keep = <T extends OscillatorNode | AudioBufferSourceNode>(s: T) => {
    sources.push(s)
    return s
  }

  // Everything passes a filter and a fader that dull each remembered cycle;
  // the reverb is a huge dark hall.
  const distance = ctx.createBiquadFilter()
  distance.type = 'lowpass'
  distance.frequency.value = 18000
  const far = ctx.createGain()
  distance.connect(far).connect(out)
  const dry = ctx.createGain()
  dry.connect(distance)
  const space = reverb(ctx, 8, 2.5)
  const wet = ctx.createGain()
  wet.gain.value = 0.5
  space.connect(wet).connect(distance)

  const layer = (input: AudioNode, dryAmount = 1) => {
    const g = ctx.createGain()
    g.gain.value = 0
    input.connect(g)
    const d = ctx.createGain()
    d.gain.value = dryAmount
    g.connect(d).connect(dry)
    g.connect(space)
    return g
  }

  // ---- today's galaxy: a warm, breathing A major chord
  const chordFilter = ctx.createBiquadFilter()
  chordFilter.type = 'lowpass'
  chordFilter.Q.value = 0.7
  const chord = layer(chordFilter, 0.8)
  const chordNotes: [number, OscillatorType, number][] = [
    [55, 'sine', 0.5],
    [82.41, 'triangle', 0.35],
    [110, 'sawtooth', 0.18],
    [138.59, 'triangle', 0.3],
    [164.81, 'triangle', 0.3],
    [220, 'triangle', 0.22],
  ]
  chordNotes.forEach(([f, type, amount], i) => {
    const g = ctx.createGain()
    g.gain.value = amount
    keep(oscillator(ctx, type, f, (i % 2 ? 1 : -1) * 5)).connect(g).connect(chordFilter)
  })
  const breath = keep(oscillator(ctx, 'sine', 0.08))
  const breathDepth = ctx.createGain()
  breathDepth.gain.value = 300
  breath.connect(breathDepth).connect(chordFilter.frequency)

  // ---- starlight: high sines, slowly swelling
  const shimmerTone = ctx.createGain()
  shimmerTone.gain.value = 0.5
  const shimmer = layer(shimmerTone, 0.4)
  const twinkle = keep(oscillator(ctx, 'sine', 0.13))
  const twinkleDepth = ctx.createGain()
  twinkleDepth.gain.value = 0.45
  twinkle.connect(twinkleDepth).connect(shimmerTone.gain)
  for (const f of [1318.5, 1760, 2217.5]) keep(oscillator(ctx, 'sine', f, f / 300)).connect(shimmerTone)

  // ---- the long emptying: a slow exhale of filtered noise
  const exhaleFilter = ctx.createBiquadFilter()
  exhaleFilter.type = 'lowpass'
  const exhaleBreath = ctx.createGain()
  exhaleBreath.gain.value = 0.6
  keep(noise(ctx, 'pink')).connect(exhaleFilter).connect(exhaleBreath)
  const exhaleLfo = keep(oscillator(ctx, 'sine', 0.1))
  const exhaleDepth = ctx.createGain()
  exhaleDepth.gain.value = 0.4
  exhaleLfo.connect(exhaleDepth).connect(exhaleBreath.gain)
  const exhale = layer(exhaleBreath, 0.7)

  // ---- one drone per brane, the hidden one detuned by the beat rate
  const droneFilter = ctx.createBiquadFilter()
  droneFilter.type = 'lowpass'
  droneFilter.Q.value = 1.2
  const drone = layer(droneFilter, 1)
  const hiddenDrones: OscillatorNode[] = []
  for (const [f, type, amount] of [[55, 'sine', 0.5], [110, 'triangle', 0.4], [220, 'sine', 0.15]] as const) {
    const g = ctx.createGain()
    g.gain.value = amount
    g.connect(droneFilter)
    keep(oscillator(ctx, type, f)).connect(g)
    const hidden = keep(oscillator(ctx, type, f))
    hidden.connect(g)
    hiddenDrones.push(hidden)
  }

  // ---- the final rush: noise rising in pitch into the collision
  const riserFilter = ctx.createBiquadFilter()
  riserFilter.type = 'bandpass'
  riserFilter.Q.value = 3
  keep(noise(ctx, 'white')).connect(riserFilter)
  const riser = layer(riserFilter, 0.8)

  // ---- the new universe: a big bright chord that darkens as it cools
  const swellFilter = ctx.createBiquadFilter()
  swellFilter.type = 'lowpass'
  swellFilter.Q.value = 0.8
  const swell = layer(swellFilter, 0.9)
  ;[110, 164.81, 220, 277.18, 329.63, 440].forEach((f, i) => {
    const g = ctx.createGain()
    g.gain.value = 0.16
    keep(oscillator(ctx, 'sawtooth', f, (i % 2 ? 1 : -1) * 7)).connect(g).connect(swellFilter)
  })

  // ---- the fireball's roar
  const rumbleFilter = ctx.createBiquadFilter()
  rumbleFilter.type = 'lowpass'
  rumbleFilter.frequency.value = 160
  keep(noise(ctx, 'brown')).connect(rumbleFilter)
  const rumble = layer(rumbleFilter, 1)

  // One-shots go through here, so they share the reverb and the distance filter.
  const strikes = ctx.createGain()
  strikes.connect(dry)
  strikes.connect(space)

  let prev = 0
  let prevVp = 0

  return {
    update(p) {
      const m = momentAt(p)
      const { vp } = m
      const t = 0.25

      glide(ctx, chord.gain, chordLevel(vp), t)
      glide(ctx, chordFilter.frequency, chordCutoff(vp), t)
      glide(ctx, shimmer.gain, shimmerLevel(vp), t)
      glide(ctx, exhale.gain, exhaleLevel(vp), t)
      glide(ctx, exhaleFilter.frequency, exhaleCutoff(vp), t)

      const gap = gapAt(vp)
      const closeness = Math.max(0, 1 - gap / GAP)
      // Detune in cents so every partial of the hidden drone beats at a rate
      // proportional to its pitch (Δ Hz at 110 Hz).
      const cents = 1200 * Math.log2(1 + beatAt(gap) / 110)
      for (const osc of hiddenDrones) glide(ctx, osc.detune, cents, 0.15)
      glide(ctx, drone.gain, droneLevel(vp), m.before ? t : 0.03)
      glide(ctx, droneFilter.frequency, droneCutoff(closeness), t)
      glide(ctx, riser.gain, riserLevel(vp), m.before ? t : 0.03)
      glide(ctx, riserFilter.frequency, riserFreq(vp), t)

      glide(ctx, swell.gain, swellLevel(vp), m.before ? 0.03 : t)
      glide(ctx, swellFilter.frequency, m.before ? 7000 : swellCutoff(Math.log10(temperature(m))), t)
      glide(ctx, rumble.gain, rumbleLevel(vp), m.before ? 0.03 : t)

      // Each remembered cycle sounds further away than the last.
      glide(ctx, far.gain, db(-7 * m.base), 1)
      glide(ctx, distance.frequency, m.base === 0 ? 18000 : 2400 / m.base, 1)
      glide(ctx, dry.gain, m.base === 0 ? 1 : 0.6, 1)
      glide(ctx, wet.gain, m.base === 0 ? 0.5 : 0.8, 1)

      // The collision, when the branes meet, only while watching forward.
      if (p >= prev && p - prev < 0.02 && crossed(prevVp, vp, B)) {
        const gain = m.base === 0 ? 0.7 : 0.5
        impact(ctx, strikes, { gain, pitch: 30, decay: 10, noiseAmount: 1, brightness: 9000 })
        impact(ctx, strikes, { gain: gain * 0.5, pitch: 61, decay: 4, noiseAmount: 0.3, brightness: 3000 })
      }
      prev = p
      prevVp = vp
    },
    stop() {
      for (const s of sources) s.stop()
    },
  }
}
