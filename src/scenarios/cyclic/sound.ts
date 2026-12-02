import { crossed, db, filter, gain, glide, noise, oscillator, reverb, type Stoppable, wander } from '../../engine/audio/synth'
import { crackle, impact, resonance, rumble, wind } from '../../engine/audio/textures'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { keyframes } from '../../engine/mapping'
import { GAP, gapAt, HUSH, momentAt, temperature, VP } from './model'

// A vast, slow breathing cycle that follows the picture.
// Today: a warm A major chord of resonating air and a glint of starlight.
// The emptying: the chord darkens and thins into a long exhale of wind.
// Two worlds: our sheet is one low drone. When the other universe is revealed
// its twin enters, the same notes a hair apart, with a cold glassy voice far
// above. The two beat against each other, faster as the gap closes.
// Dark energy turns: the whole drone sags in pitch, a slow sinking feeling.
// The squeeze: pressure builds. Ripples: a fine fizz and glitter, like the
// sparks on screen. The last rush climbs more than an octave, the beat
// becomes a growl, and then everything stops dead: a full second of silence
// while the sheets hang a hair apart.
// The collision lands in that silence: a strike, a wall of white noise that
// darkens as the flash fades, a roar, and a great chord that falls in pitch as
// space stretches its sound waves. When atoms form it thins to a cold wind
// (the dark ages), until starlight and the warm chord return.
// Every layer follows the position within a cycle, so each repeat in the last
// chapter replays the same motif, quieter, duller and further away.

const level = (points: [number, number][]) => {
  const curve = keyframes(points)
  return (x: number) => db(curve(x))
}

const B = VP.bang
/** Just after the hush begins: everything that plays into the collision is gone by here. */
const CUT = HUSH + 0.0006
// Levels in dB against the position within one cycle (0 today, 0.88 the next today).
const chordLevel = level([[0, -16], [0.05, -16], [0.13, -22], [0.19, -30], [0.25, -44], [0.3, -75], [0.72, -70], [0.75, -32], [0.79, -22], [0.84, -18], [VP.cycleEnd, -16]])
const chordCutoff = keyframes([[0, 2600], [0.06, 2000], [0.17, 700], [0.28, 250], [0.72, 400], [0.8, 1500], [VP.cycleEnd, 2600]])
const shimmerLevel = level([[0, -29], [0.06, -31], [0.15, -42], [0.2, -80], [0.735, -80], [0.76, -36], [0.8, -32], [VP.cycleEnd, -29]])
// The exhale of the emptying, and again as the cold wind of the dark ages.
const windLevel = level([[0.04, -75], [0.07, -21], [0.12, -23], [0.17, -28], [0.24, -44], [0.3, -80], [0.7, -80], [0.716, -33], [0.74, -35], [0.775, -80]])
const windCutoff = keyframes([[0.06, 1800], [0.17, 800], [0.3, 250], [0.7, 350], [0.74, 500]])
const oursLevel = level([[0.14, -80], [0.175, -27], [VP.accelEnd, -25], [VP.ripples, -22], [VP.kinetic, -17], [HUSH, -14], [CUT, -90]])
const hiddenLevel = level([[0.182, -80], [0.22, -26], [VP.accelEnd, -25], [VP.ripples, -22], [VP.kinetic, -17], [HUSH, -14], [CUT, -90]])
const glassLevel = level([[0.182, -80], [0.215, -27], [VP.accelEnd, -30], [VP.ripples, -32], [VP.kinetic, -26], [HUSH, -23], [CUT, -90]])
// Dark energy turns from push to pull and the drone sinks a whole tone; the
// final rush climbs back through it and far above.
const sagCents = keyframes([[VP.accelEnd, 0], [VP.turn + 0.03, -200], [VP.ripples + 0.02, -200], [VP.kinetic, 400], [HUSH, 1300]])
const droneCutoff = keyframes([[0, 460], [0.6, 800], [1, 3200]])
const fizzLevel = level([[VP.ripples - 0.015, -80], [VP.ripples + 0.02, -34], [VP.kinetic, -25], [HUSH, -21], [CUT, -90]])
const riserLevel = level([[0.5, -80], [0.53, -40], [0.555, -28], [HUSH, -19], [CUT, -90]])
const riserFreq = keyframes([[0.5, 300], [B, 4500]])
const whiteLevel = level([[B - 0.0002, -90], [B + 0.0008, -13], [B + 0.006, -22], [B + 0.02, -42], [B + 0.035, -90]])
const whiteCutoff = keyframes([[B, 14000], [B + 0.006, 5000], [B + 0.03, 700]])
const swellLevel = level([[B - 0.001, -90], [B + 0.002, -28], [VP.reheat, -14], [0.64, -12], [0.69, -12], [0.703, -18], [0.716, -60], [0.722, -90]])
// The new universe's brightness follows its temperature (log10 K).
const swellCutoff = keyframes([[2, 550], [3.5, 900], [4, 1500], [8, 3200], [23, 7000]])
// Space stretches the plasma's sound waves, so the chord falls as it rings.
const swellCents = keyframes([[B, 1200], [0.635, 0], [VP.recombination, -500]])
const rumbleLevel = level([[B - 0.001, -90], [B + 0.002, -14], [0.6, -24], [0.66, -36], [VP.recombination, -60], [0.71, -90]])

/** Beat rate between the two brane drones (Hz): slow when far apart, a growl at contact. */
const beatAt = (gap: number) => 0.3 + 15 * Math.max(0, 1 - gap / GAP) ** 2.5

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
  const chordAir = keep(resonance(ctx, [55, 82.41, 110, 138.59, 164.81, 220, 277.18, 329.63], { q: 55, tilt: -0.7, rate: 0.14 }))
  chordAir.out.gain.value = 0.9
  chordAir.out.connect(chordFilter)
  for (const [f, amount] of [[55, 0.15], [110, 0.05], [220, 0.02]] as const) {
    keep(oscillator(ctx, 'sine', f)).connect(gain(ctx, amount)).connect(chordFilter)
  }
  keep(wander(ctx, chordFilter.frequency, 300, 0.1))

  // ---- starlight: high glass-like resonances, each twinkling on its own
  const starlight = keep(resonance(ctx, [1318.5, 1760, 2217.5], { q: 140, tilt: -2, drift: 0.9, rate: 0.5 }))
  starlight.out.gain.value = 2
  const shimmer = layer(starlight.out, 0.4)

  // ---- wind: the slow exhale of the emptying, and the cold of the dark ages
  const breath = keep(wind(ctx, 900, { whistle: 0.25, gusts: 0.8 }))
  breath.out.gain.value = 1
  const exhale = layer(breath.out, 0.7)

  // ---- one drone per brane. Pure tones, so the beating between them is
  // clear; a little sawtooth gives the growl once the filter opens. The upper
  // partials carry the beat on small speakers.
  const droneFilter = filter(ctx, 'lowpass', 300, 1.2)
  droneFilter.connect(dry)
  droneFilter.connect(space)
  const oursDrone = gain(ctx)
  const hiddenDrone = gain(ctx)
  oursDrone.connect(droneFilter)
  hiddenDrone.connect(droneFilter)
  const oursVoices: OscillatorNode[] = []
  const hiddenVoices: OscillatorNode[] = []
  const VOICES: [OscillatorType, number, number][] = [['sine', 55, 0.5], ['sine', 110, 0.35], ['sine', 220, 0.2], ['sine', 330, 0.12], ['sine', 440, 0.09], ['sawtooth', 55, 0.1]]
  for (const [type, f, amount] of VOICES) {
    const a = keep(oscillator(ctx, type, f))
    a.connect(gain(ctx, amount)).connect(oursDrone)
    oursVoices.push(a)
    const b = keep(oscillator(ctx, type, f))
    b.connect(gain(ctx, amount)).connect(hiddenDrone)
    hiddenVoices.push(b)
  }
  const droneAir = keep(resonance(ctx, [55, 110, 165, 220], { q: 90, tilt: -3, drift: 0.3 }))
  droneAir.out.gain.value = 1.5
  droneAir.out.connect(oursDrone)
  // The other universe's own voice: cold, glassy, high overhead.
  const glassAir = keep(resonance(ctx, [440, 659.26, 880, 1318.5], { q: 120, tilt: -2.5, drift: 0.7, rate: 0.25 }))
  glassAir.out.gain.value = 1.6
  const glass = layer(glassAir.out, 0.35)
  // Its pressure: a rumble that opens as it closes in.
  const pressure = keep(rumble(ctx, 60))
  const press = layer(pressure.out, 1)
  pressure.out.gain.value = 0.3

  // ---- the quantum ripples: a fine fizz and a glitter of high notes
  const sparks = keep(crackle(ctx, 7000))
  sparks.out.gain.value = 1.2
  const glitter = keep(resonance(ctx, [2637, 3520, 4186, 5274], { q: 160, tilt: -1.5, drift: 1, rate: 2.2 }))
  glitter.out.gain.value = 1
  const fizzBus = gain(ctx, 1)
  sparks.out.connect(fizzBus)
  glitter.out.connect(fizzBus)
  const fizz = layer(fizzBus, 0.6)

  // ---- the final rush: wind rising in pitch into the collision
  const rush = keep(wind(ctx, 300, { whistle: 1, gusts: 0.5 }))
  rush.out.gain.value = 1
  const riser = layer(rush.out, 0.8)

  // ---- the white-out: every frequency at once, darkening as the flash fades
  const whiteFilter = filter(ctx, 'lowpass', 14000, 0.5)
  keep(noise(ctx, 'white')).connect(whiteFilter)
  const white = layer(whiteFilter, 1)

  // ---- the new universe: a big bright chord of air that falls and darkens as it cools
  const swellFilter = filter(ctx, 'lowpass', 7000, 0.8)
  const swell = layer(swellFilter, 0.9)
  const SWELL = [110, 164.81, 220, 277.18, 329.63, 440]
  const choirs = ([[-7, 40], [7, 75]] as const).map(([cents, q]) => {
    const choir = keep(resonance(ctx, SWELL, { q, tilt: -1, rate: 0.2 }))
    choir.out.gain.value = 0.3
    choir.out.connect(swellFilter)
    return { choir, cents }
  })
  const swellTones = SWELL.slice(0, 3).map((f) => {
    const osc = keep(oscillator(ctx, 'sine', f))
    osc.connect(gain(ctx, 0.035)).connect(swellFilter)
    return osc
  })

  // ---- the fireball's roar and crackle
  const fireball = keep(rumble(ctx, 160))
  fireball.out.gain.value = 0.2
  const roar = layer(fireball.out, 1)
  const embers = keep(crackle(ctx, 3000))
  embers.out.gain.value = 0.3
  embers.out.connect(roar)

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
      // In the hush, everything that was playing is cut dead, not faded.
      const hush = vp >= HUSH && vp < B
      const cut = hush ? 0.02 : t

      glide(ctx, chord.gain, chordLevel(vp), t)
      glide(ctx, chordFilter.frequency, chordCutoff(vp), t)
      glide(ctx, shimmer.gain, shimmerLevel(vp), t)
      glide(ctx, exhale.gain, windLevel(vp), t)
      breath.pitch(windCutoff(vp) * 0.5, t)

      const gap = gapAt(vp)
      const closeness = Math.max(0, 1 - gap / GAP)
      const sag = sagCents(vp)
      // Detune in cents so every partial of the hidden drone beats at a rate
      // proportional to its pitch (Δ Hz at 110 Hz).
      const beat = 1200 * Math.log2(1 + beatAt(gap) / 110)
      for (const osc of oursVoices) glide(ctx, osc.detune, sag, 0.15)
      for (const osc of hiddenVoices) glide(ctx, osc.detune, sag + beat, 0.15)
      droneAir.tune(sag, 0.15)
      glassAir.tune(sag + beat, 0.15)
      glide(ctx, oursDrone.gain, oursLevel(vp), cut)
      glide(ctx, hiddenDrone.gain, hiddenLevel(vp), cut)
      glide(ctx, glass.gain, glassLevel(vp), cut)
      glide(ctx, droneFilter.frequency, droneCutoff(closeness), t)
      glide(ctx, press.gain, oursLevel(vp) * db(-4) * closeness ** 1.5, cut)
      pressure.tone(60 + 500 * closeness ** 2, t)

      glide(ctx, fizz.gain, fizzLevel(vp), cut)
      glide(ctx, sparks.density, 0.7 + 2.3 * closeness ** 3, t)
      glide(ctx, riser.gain, riserLevel(vp), cut)
      rush.pitch(riserFreq(vp), t)
      // The hush takes the hall's echo with it, so the silence is complete.
      glide(ctx, wet.gain, hush ? 0 : m.base === 0 ? 0.5 : 0.8, vp >= HUSH && vp < B + 0.01 ? 0.02 : 1)

      const after = m.before ? 0.02 : t
      glide(ctx, white.gain, whiteLevel(vp), m.before ? 0.02 : 0.08)
      glide(ctx, whiteFilter.frequency, whiteCutoff(vp), 0.1)
      glide(ctx, swell.gain, swellLevel(vp), after)
      glide(ctx, swellFilter.frequency, m.before ? 7000 : swellCutoff(Math.log10(temperature(m))), t)
      const fall = m.before ? swellCents(B) : swellCents(vp)
      for (const { choir, cents } of choirs) choir.tune(fall + cents, m.before ? 0.01 : 0.3)
      for (const osc of swellTones) glide(ctx, osc.detune, fall, m.before ? 0.01 : 0.3)
      glide(ctx, roar.gain, rumbleLevel(vp), after)

      // Each remembered cycle sounds further away than the last.
      glide(ctx, far.gain, db(-7 * m.base), 1)
      glide(ctx, distance.frequency, m.base === 0 ? 18000 : 2400 / m.base, 1)
      glide(ctx, dry.gain, m.base === 0 ? 1 : 0.6, 1)

      // The collision, when the branes meet, only while watching forward.
      if (p >= prev && p - prev < 0.02 && crossed(prevVp, vp, B)) {
        const loudness = m.base === 0 ? 0.7 : 0.5
        impact(ctx, strikes, { gain: loudness, pitch: 30, decay: 10, noiseAmount: 1, brightness: 9000 })
        impact(ctx, strikes, { gain: loudness * 0.5, pitch: 61, decay: 4, noiseAmount: 0.3, brightness: 3000 })
        // A higher body, so the strike still lands on speakers with no bass.
        impact(ctx, strikes, { gain: loudness * 0.35, pitch: 123, decay: 2.5, noiseAmount: 0.6, brightness: 12000 })
      }
      prev = p
      prevVp = vp
    },
    stop() {
      for (const part of parts) part.stop()
    },
  }
}
