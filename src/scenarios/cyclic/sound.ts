import { crossed, db, filter, gain, glide, oscillator, reverb, type Stoppable, wander } from '../../engine/audio/synth'
import { crackle, impact, resonance, rumble, wind } from '../../engine/audio/textures'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { keyframes } from '../../engine/mapping'
import { GAP, gapAt, momentAt, temperature, VP } from './model'

// A vast, slow breathing cycle. A warm A major chord of resonating air for
// today's galaxy; the long emptying is a fading exhale of wind; then one
// drone per brane, the same notes a hair apart, so they beat against each
// other faster and faster as the gap closes, over a growing pressure, and a
// rushing wind rising into the collision. The collision is a massive strike,
// the new universe roars and crackles, swells and darkens as it cools, and
// the warm chord returns as galaxies form.
// Every layer follows the position within a cycle, so each repeat in the last
// chapter replays the same motif, quieter, duller and further away.

const level = (points: [number, number][]) => {
  const curve = keyframes(points)
  return (x: number) => db(curve(x))
}

const B = VP.bang
// Half a second before the sheets touch, everything stops. The strike lands in silence.
const HUSH = B - 0.005
// Levels in dB against the position within one cycle (0 today, 0.88 the next today).
const chordLevel = level([[0, -17], [0.06, -17], [0.2, -24], [0.26, -32], [0.32, -75], [0.7, -60], [0.73, -30], [0.8, -20], [0.84, -18], [VP.cycleEnd, -17]])
const chordCutoff = keyframes([[0, 2200], [0.07, 1800], [0.2, 650], [0.3, 250], [0.7, 300], [0.8, 1200], [VP.cycleEnd, 2200]])
const shimmerLevel = level([[0, -30], [0.07, -32], [0.18, -45], [0.24, -80], [0.74, -80], [0.8, -34], [VP.cycleEnd, -30]])
const exhaleLevel = level([[0.05, -75], [0.085, -24], [0.15, -27], [0.22, -30], [0.3, -46], [0.36, -80]])
const exhaleCutoff = keyframes([[0.07, 1800], [0.22, 700], [0.32, 250]])
const droneLevel = level([[0.19, -80], [0.24, -28], [VP.accelEnd, -25], [0.45, -22], [VP.kinetic, -17], [HUSH, -15], [HUSH + 0.0008, -90]])
const droneCutoff = keyframes([[0, 300], [1, 2600]])
const riserLevel = level([[0.5, -80], [0.53, -40], [0.555, -28], [HUSH, -20], [HUSH + 0.0008, -90]])
const riserFreq = keyframes([[0.5, 300], [B, 4500]])
const swellLevel = level([[B - 0.001, -90], [B + 0.002, -30], [0.585, -17], [0.64, -16], [0.67, -14], [VP.recombination, -13], [0.75, -18], [0.8, -50], [0.82, -90]])
// The new universe's brightness follows its temperature (log10 K).
const swellCutoff = keyframes([[2, 550], [3.5, 800], [4, 1200], [8, 3000], [23, 7000]])
const rumbleLevel = level([[B - 0.001, -90], [B + 0.002, -14], [0.6, -24], [0.66, -36], [VP.recombination, -60], [0.72, -90]])

/** Beat rate between the two brane drones (Hz): slow when far apart, a flutter at contact. */
const beatAt = (gap: number) => 0.3 + 11 * Math.max(0, 1 - gap / GAP) ** 2.5

export const sound: SoundtrackFactory = (ctx, out) => {
  const parts: Stoppable[] = []
  const keep = <T extends Stoppable>(part: T) => {
    parts.push(part)
    return part
  }

  // Everything passes a filter and a fader that dull each remembered cycle;
  // the reverb is a huge dark hall.
  const distance = filter(ctx, 'lowpass', 18000)
  const far = gain(ctx)
  distance.connect(far).connect(out)
  const dry = gain(ctx)
  dry.connect(distance)
  const space = reverb(ctx, 8, 2.5)
  const wet = gain(ctx, 0.5)
  space.connect(wet).connect(distance)

  const layer = (input: AudioNode, dryAmount = 1) => {
    const g = gain(ctx)
    input.connect(g)
    g.connect(gain(ctx, dryAmount)).connect(dry)
    g.connect(space)
    return g
  }

  // ---- today's galaxy: a warm A major chord sung by air, over a pure root,
  // its brightness breathing slowly
  const chordFilter = filter(ctx, 'lowpass', 2200)
  const chord = layer(chordFilter, 0.8)
  const chordAir = keep(resonance(ctx, [55, 82.41, 110, 138.59, 164.81, 220], { q: 55, tilt: -1.5, rate: 0.14 }))
  chordAir.out.gain.value = 0.9
  chordAir.out.connect(chordFilter)
  for (const [f, amount] of [[55, 0.15], [110, 0.04]] as const) {
    keep(oscillator(ctx, 'sine', f)).connect(gain(ctx, amount)).connect(chordFilter)
  }
  keep(wander(ctx, chordFilter.frequency, 300, 0.1))

  // ---- starlight: high glass-like resonances, each twinkling on its own
  const starlight = keep(resonance(ctx, [1318.5, 1760, 2217.5], { q: 140, tilt: -2, drift: 0.9, rate: 0.5 }))
  starlight.out.gain.value = 2
  const shimmer = layer(starlight.out, 0.4)

  // ---- the long emptying: a slow exhale of wind, darkening
  const breath = keep(wind(ctx, 900, { whistle: 0.25, gusts: 0.8 }))
  breath.out.gain.value = 1
  const exhale = layer(breath.out, 0.7)

  // ---- one drone per brane, the hidden one detuned by the beat rate (pure
  // tones, so the beating is clear), with air sounding the same notes
  const droneFilter = filter(ctx, 'lowpass', 300, 1.2)
  const drone = layer(droneFilter, 1)
  const hiddenDrones: OscillatorNode[] = []
  for (const [f, amount] of [[55, 0.5], [110, 0.35], [220, 0.15]] as const) {
    const g = gain(ctx, amount)
    g.connect(droneFilter)
    keep(oscillator(ctx, 'sine', f)).connect(g)
    const hidden = keep(oscillator(ctx, 'sine', f))
    hidden.connect(g)
    hiddenDrones.push(hidden)
  }
  const droneAir = keep(resonance(ctx, [55, 110, 165, 220], { q: 90, tilt: -3, drift: 0.3 }))
  droneAir.out.gain.value = 1.5
  droneAir.out.connect(droneFilter)
  // The other brane's pressure: a rumble that opens as it closes in.
  const pressure = keep(rumble(ctx, 60))
  const press = layer(pressure.out, 1)
  pressure.out.gain.value = 0.3

  // ---- the final rush: wind rising in pitch into the collision
  const rush = keep(wind(ctx, 300, { whistle: 1, gusts: 0.5 }))
  rush.out.gain.value = 1
  const riser = layer(rush.out, 0.8)

  // ---- the new universe: a big bright chord of air that darkens as it cools
  const swellFilter = filter(ctx, 'lowpass', 7000, 0.8)
  const swell = layer(swellFilter, 0.9)
  const SWELL = [110, 164.81, 220, 277.18, 329.63, 440]
  for (const [cents, q] of [[-7, 40], [7, 75]] as const) {
    const choir = keep(resonance(ctx, SWELL, { q, tilt: -1, rate: 0.2 }))
    choir.out.gain.value = 0.3
    choir.tune(cents, 0.01)
    choir.out.connect(swellFilter)
  }
  for (const f of SWELL.slice(0, 3)) keep(oscillator(ctx, 'sine', f)).connect(gain(ctx, 0.035)).connect(swellFilter)

  // ---- the fireball's roar and crackle
  const fireball = keep(rumble(ctx, 160))
  fireball.out.gain.value = 0.2
  const roar = layer(fireball.out, 1)
  const sparks = keep(crackle(ctx, 3000))
  sparks.out.gain.value = 0.3
  sparks.out.connect(roar)

  // One-shots go through here, so they share the reverb and the distance filter.
  const strikes = gain(ctx, 1)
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
      breath.pitch(exhaleCutoff(vp) * 0.5, t)

      const gap = gapAt(vp)
      const closeness = Math.max(0, 1 - gap / GAP)
      // Detune in cents so every partial of the hidden drone beats at a rate
      // proportional to its pitch (Δ Hz at 110 Hz).
      const cents = 1200 * Math.log2(1 + beatAt(gap) / 110)
      for (const osc of hiddenDrones) glide(ctx, osc.detune, cents, 0.15)
      const cut = vp < HUSH ? t : 0.03
      glide(ctx, drone.gain, droneLevel(vp), cut)
      glide(ctx, droneFilter.frequency, droneCutoff(closeness), t)
      glide(ctx, press.gain, droneLevel(vp) * db(-4) * closeness ** 1.5, cut)
      pressure.tone(60 + 500 * closeness ** 2, t)
      glide(ctx, riser.gain, riserLevel(vp), cut)
      // The hush takes the hall's echo with it, so the silence is complete.
      glide(ctx, wet.gain, vp >= HUSH && vp < B ? 0 : m.base === 0 ? 0.5 : 0.8, vp >= HUSH && vp < B + 0.01 ? 0.03 : 1)
      rush.pitch(riserFreq(vp), t)

      glide(ctx, swell.gain, swellLevel(vp), m.before ? 0.03 : t)
      glide(ctx, swellFilter.frequency, m.before ? 7000 : swellCutoff(Math.log10(temperature(m))), t)
      glide(ctx, roar.gain, rumbleLevel(vp), m.before ? 0.03 : t)

      // Each remembered cycle sounds further away than the last.
      glide(ctx, far.gain, db(-7 * m.base), 1)
      glide(ctx, distance.frequency, m.base === 0 ? 18000 : 2400 / m.base, 1)
      glide(ctx, dry.gain, m.base === 0 ? 1 : 0.6, 1)

      // The collision, when the branes meet, only while watching forward.
      if (p >= prev && p - prev < 0.02 && crossed(prevVp, vp, B)) {
        const loudness = m.base === 0 ? 0.7 : 0.5
        impact(ctx, strikes, { gain: loudness, pitch: 30, decay: 10, noiseAmount: 1, brightness: 9000 })
        impact(ctx, strikes, { gain: loudness * 0.5, pitch: 61, decay: 4, noiseAmount: 0.3, brightness: 3000 })
      }
      prev = p
      prevVp = vp
    },
    stop() {
      for (const part of parts) part.stop()
    },
  }
}
