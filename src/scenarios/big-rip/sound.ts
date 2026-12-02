import { crossed, db, filter, gain, glide, noise, oscillator, reverb, type Stoppable, wander } from '../../engine/audio/synth'
import { crackle, creak, flyby, impact, recording, resonance, rumble, tear, wind } from '../../engine/audio/textures'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { clamp, keyframes, smoothstep } from '../../engine/mapping'
import { PLUNGES, S_ALONE, S_EARTH, S_LIQUID, S_SILENCE, secondsAt, TEARS } from './moments'
import { DURATION, LOG_NOW, logDtAt, progressOf, storyAt } from './physics'
import { plunge, throb } from './voices'

// Dread that keeps accelerating, and then nothing.
//
// It opens almost beautiful: a dark chord of air in a huge space. Under it a
// pressure builds that never lets up: a ground-shaking rumble, a slow heavy
// pulse that quickens with the expansion rate, and a choir of howling wind
// tones that bend upward forever (a Shepard glissando), faster and faster.
// Galaxies rush away past the camera, dropping in pitch.
//
// Every level tears at the moment the picture shows it (moments.ts): the
// structure groans, the air is sucked out for a breath, then the shriek and
// the boom. Each plunge to a smaller scale cuts the sound back to almost
// nothing, and it has to build again. The Earth gets a last quiet stretch
// alone with its own voice before it goes.
//
// At the end there is nothing left to break, so the breaking stops: only the
// pulse, now a roar, the rising howl and a thin whine remain, swelling until
// the horizon shuts. There the sound is cut dead, and what follows on screen
// happens in silence.

const L = Math.log10

/** Galaxies rushing away while space outruns light: denser and faster as it speeds up. */
const FLYBYS = (() => {
  const list: { at: number; pitch: number; speed: number; seconds: number; pan: number; gain: number }[] = []
  let seed = 11
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let at = 0.03; at < 0.34; at += 0.022 - 0.035 * (at - 0.03) + 0.01 * rand()) {
    const k = (at - 0.03) / 0.31
    list.push({
      at,
      pitch: 300 + 700 * rand() + 500 * k,
      speed: 0.25 + 0.4 * k,
      seconds: 4.5 - 2.2 * k,
      pan: rand() < 0.5 ? -1 : 1,
      gain: 0.18 + 0.12 * k,
    })
  }
  return list
})()

/** Each tear is announced by the structure groaning, this long before it gives. */
const GROAN_LEAD = 1.7
const GROANS = TEARS.map((t) => ({ ...t, at: storyAt(progressOf(t.at) - GROAN_LEAD / DURATION) }))

/** Hard cuts to a smaller world: the sound drops away with the picture and builds again. */
const DROPS: [at: number, depth: number, seconds: number][] = [
  [0.2027, 0.45, 1.6],
  [0.3562, 0.45, 1.6],
  [0.5008, 0.55, 1.8],
  [0.606, 0.6, 2.5],
  [0.7805, 0.85, 3],
  [0.935, 0.75, 2],
]

/** How much of the bed is left: sucked out just before a tear, dropped at a cut. */
function bedLevel(s: number) {
  const t = secondsAt(s)
  let level = 1
  for (const tearing of TEARS) {
    const until = secondsAt(tearing.at) - t
    if (until > 0 && until < 1) level *= 1 - 0.8 * tearing.strength * smoothstep(1, 0.12, until)
  }
  for (const [at, depth, seconds] of DROPS) {
    const since = t - secondsAt(at)
    if (since >= 0 && since < seconds * 4) level *= 1 - depth * Math.exp(-since / seconds)
  }
  return level
}

/** Beats per second of the pulse: a slow heart at first, a roar at the end. */
const pulseRate = keyframes([
  [0.12, L(0.42)],
  [0.5, L(0.7)],
  [0.79, L(1.3)],
  [0.935, L(2.2)],
  [0.972, L(3.6)],
  [0.988, L(9)],
  [S_SILENCE, L(48)],
])

/** Octaves the Shepard tones have risen by at story position s: slow, then faster and faster. */
const risen = (s: number) => 1.5 * s + 7 * s ** 3 + 7 * smoothstep(0.965, S_SILENCE, s) ** 1.5

const SHEPARD = 6
const SHEPARD_BASE = 40 // Hz, the lowest voice before it wraps

export const sound: SoundtrackFactory = (ctx, out) => {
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
  const space = reverb(ctx, 8, 2.2)
  const wet = gain(ctx, 0.5)
  space.connect(wet).connect(cut)
  // The continuous layers share one level, so they can be pulled away together.
  const bed = gain(ctx, 1)
  bed.connect(bus)
  const bedSend = gain(ctx, 0.6)
  bed.connect(bedSend).connect(space)
  const lay = (node: AudioNode) => node.connect(bed)

  // The opening chord: D and A low, a minor third and a ninth above, sung by
  // air resonating in a vast space, with a faint pure core on the root.
  const chordAir = keep(resonance(ctx, [73.42, 110, 146.83, 174.61, 329.63], { q: 60, tilt: -2, rate: 0.12 }))
  const chordFilter = filter(ctx, 'lowpass', 900, 0.5)
  chordAir.out.gain.value = 1
  chordAir.out.connect(chordFilter)
  const core = keep(oscillator(ctx, 'sine', 73.42))
  core.connect(gain(ctx, 0.35)).connect(chordFilter)
  const chord = gain(ctx)
  chordFilter.connect(chord)
  lay(chord)

  // The stretching: Shepard voices an octave apart, each a howling band of
  // wind, fading in at the bottom and out at the top so the rise never ends.
  const stretchFilter = filter(ctx, 'lowpass', 500, 0.6)
  const stretch = gain(ctx)
  stretchFilter.connect(stretch)
  lay(stretch)
  const howl = keep(noise(ctx, 'pink'))
  const shepard = Array.from({ length: SHEPARD }, () => {
    const band = filter(ctx, 'bandpass', SHEPARD_BASE, 28)
    const level = gain(ctx)
    howl.connect(band).connect(gain(ctx, 7)).connect(level).connect(stretchFilter)
    // A thin pure edge so the pitch reads, well under the air.
    const tone = keep(oscillator(ctx, 'triangle', SHEPARD_BASE))
    tone.connect(gain(ctx, 0.12)).connect(level)
    keep(wander(ctx, band.detune, 18, 1.3))
    return { band, tone, level }
  })

  // Pressure: a deep surging rumble and an infrasonic weight, opening up as
  // the expansion rate climbs. The surges quicken with it.
  const ground = keep(rumble(ctx, 70))
  lay(ground.out)
  const surge = keep(wander(ctx, ground.out.gain, 0, 0.3))
  const subOsc = keep(oscillator(ctx, 'sine', 30))
  const sub = gain(ctx)
  subOsc.connect(sub).connect(bus)

  // The pulse of the expansion. It is not ducked with the bed: when
  // everything else is sucked away, this is what is left.
  const pulse = keep(throb(ctx))
  pulse.out.connect(bus)
  pulse.out.connect(gain(ctx, 0.3)).connect(space)

  // Space thinning: a high rushing plasma wind that brightens toward the end.
  const plasma = keep(wind(ctx, 4500, { whistle: 0.5, gusts: 0.5 }))
  lay(plasma.out)

  // Matter coming apart: crackle from the Earth's tearing until nothing is left to break.
  const grains = keep(crackle(ctx, 2500))
  lay(grains.out)

  // The Solar System drifting apart: Saturn's real radio voice (auroral
  // radio emissions, recorded by Cassini), fading as the planets leave.
  // Public domain, NASA/JPL/University of Iowa, PIA07966:
  // https://science.nasa.gov/photojournal/eerie-sounds-of-saturns-radio-emissions/
  const saturn = keep(recording(ctx, 'sounds/saturn-radio.mp3'))
  const saturnTone = filter(ctx, 'highpass', 150, 0.7)
  saturn.out.connect(saturnTone)
  lay(saturnTone)

  // The Earth alone in the dark: its own voice, "chorus", radio waves from
  // electrons spiralling in the Van Allen belts, recorded by the EMFISIS
  // instrument on NASA's Van Allen Probes in 2012 (played as sound, unshifted:
  // the waves are at audio frequencies). Public domain, NASA/University of Iowa:
  // https://www.nasa.gov/wp-content/uploads/2015/01/693857main_emfisis_chorus_1.mp3
  const chorus = keep(recording(ctx, 'sounds/big-rip-earth-chorus.mp3'))
  chorus.out.connect(bus)
  chorus.out.connect(gain(ctx, 1.4)).connect(space)

  // The last thing heard: a thin whine, two tones beating, climbing as the horizon shuts.
  const whine = gain(ctx)
  const whineTones = [keep(oscillator(ctx, 'sine', 2800)), keep(oscillator(ctx, 'sine', 2811))]
  for (const tone of whineTones) tone.connect(whine)
  whine.connect(bus)
  whine.connect(gain(ctx, 0.8)).connect(space)

  // One-shots go through the reverb too.
  const hits = gain(ctx, 0.8)
  hits.connect(bus)
  hits.connect(space)

  let prev = 0
  const update = (progress: number) => {
    const s = storyAt(clamp(progress))
    // 0 today, 1 at the rip: how many decades the time left has fallen (compressed).
    const decades = clamp((LOG_NOW - logDtAt(Math.min(s, 0.995))) / (LOG_NOW + 43))
    // That stays near 0 for the first half, so blend in the story position:
    // the dread has to build from the first galaxy that rushes away.
    const dread = clamp(0.75 * s ** 0.8 + 0.25 * decades)
    const fadeIn = smoothstep(0, 0.015, s)
    // The last act: one quark, the horizon closing on it.
    const end = smoothstep(0.965, S_SILENCE, s)
    // The Earth's quiet: from the cut to it until its surface starts to lift.
    const quiet = smoothstep(0.606, 0.63, s) * (1 - smoothstep(S_EARTH - 0.035, S_EARTH - 0.005, s))

    glide(ctx, bed.gain, bedLevel(s) * (1 - 0.6 * quiet), 0.06)

    // The chord sinks a little as space stretches its light, then gives way.
    chordAir.tune(-300 * smoothstep(0, 0.35, s), 0.5)
    glide(ctx, core.detune, -300 * smoothstep(0, 0.35, s), 0.5)
    glide(ctx, chord.gain, db(-22) * fadeIn * (1 - smoothstep(0.3, 0.55, s)), 0.5)
    glide(ctx, chordFilter.frequency, 1100 - 600 * smoothstep(0.1, 0.5, s), 0.5)

    const octaves = risen(s)
    for (let i = 0; i < SHEPARD; i++) {
      const position = (((i + octaves) % SHEPARD) + SHEPARD) % SHEPARD
      const frequency = SHEPARD_BASE * 2 ** position
      // A bell over the octaves: silent at both ends of the stack.
      const bell = Math.sin((Math.PI * position) / SHEPARD) ** 2
      const v = shepard[i]
      glide(ctx, v.band.frequency, frequency, 0.08)
      glide(ctx, v.tone.frequency, frequency, 0.08)
      glide(ctx, v.level.gain, bell, 0.08)
    }
    glide(ctx, stretch.gain, db(-29 + 16 * dread + 7 * end) * smoothstep(0.03, 0.12, s), 0.3)
    glide(ctx, stretchFilter.frequency, 600 + 4500 * dread ** 1.5 + 7000 * end, 0.3)

    const pressure = db(-36 + 26 * dread + 3 * end) * fadeIn
    glide(ctx, ground.out.gain, pressure, 0.4)
    glide(ctx, surge.depth, pressure * 0.6 * smoothstep(0.05, 0.2, s), 0.4)
    glide(ctx, surge.rate, 0.3 + 6 * dread ** 2 + 14 * end, 0.3)
    ground.tone(70 + 420 * dread ** 2 + 1500 * end)
    glide(ctx, sub.gain, db(-30 + 13 * dread) * fadeIn, 0.4)
    glide(ctx, subOsc.frequency, 30 + 14 * dread ** 2, 0.4)

    glide(ctx, pulse.rate, 10 ** pulseRate(s), 0.15)
    glide(ctx, pulse.pitch, 38 + 30 * end, 0.3)
    glide(ctx, pulse.out.gain, db(-24 + 12 * dread + 6 * end) * smoothstep(0.12, 0.2, s), 0.3)

    glide(ctx, plasma.out.gain, db(-38 + 23 * dread ** 1.2 + 5 * end) * smoothstep(0.05, 0.25, s), 0.3)
    plasma.pitch(5500 - 3500 * dread + 3500 * end)

    const breaking = smoothstep(S_EARTH - 0.01, S_EARTH + 0.03, s) * (1 - smoothstep(S_ALONE, S_ALONE + 0.004, s))
    glide(ctx, grains.out.gain, db(-25) * breaking, 0.3)
    glide(ctx, grains.density, 0.7 + 2.5 * smoothstep(S_EARTH, S_ALONE, s), 0.3)
    glide(ctx, grains.tone, 1500 + 6000 * smoothstep(S_LIQUID - 0.05, S_ALONE, s), 0.3)

    const planets = smoothstep(0.485, 0.52, s) * (1 - smoothstep(0.6, 0.612, s))
    glide(ctx, saturn.out.gain, db(-19) * planets, 0.5)
    glide(ctx, chorus.out.gain, db(-15) * quiet, 0.6)

    glide(ctx, whine.gain, db(-36 + 12 * end) * smoothstep(0.972, 0.985, s), 0.2)
    glide(ctx, whineTones[0].frequency, 2800 + 4200 * end ** 2, 0.2)
    glide(ctx, whineTones[1].frequency, 2811 + 4260 * end ** 2, 0.2)

    // The last seconds swell to unbearable. Then the horizon shuts: nothing.
    glide(ctx, bus.gain, 1 + 0.9 * end ** 2, 0.1)
    glide(ctx, cut.gain, s >= S_SILENCE ? 0 : 1, 0.004)

    for (const f of FLYBYS) {
      if (crossed(prev, s, f.at)) flyby(ctx, hits, f)
    }
    for (const g of GROANS) {
      if (crossed(prev, s, g.at)) creak(ctx, hits, { pitch: g.from / 2.5, rate: 7 + 8 * g.strength, seconds: GROAN_LEAD + 0.4, gain: 0.35 * g.strength })
    }
    for (const t of TEARS) {
      if (!crossed(prev, s, t.at)) continue
      tear(ctx, hits, { gain: t.strength, from: t.from, to: t.to, seconds: t.seconds })
      impact(ctx, hits, { gain: t.strength, pitch: t.pitch, decay: t.seconds * 1.6, noiseAmount: 0.5, brightness: 700 })
    }
    for (const [from, to] of PLUNGES) {
      if (crossed(prev, s, from)) plunge(ctx, hits, { seconds: Math.max(1.2, secondsAt(to) - secondsAt(from) + 0.6), gain: 0.5 })
    }
    prev = s
  }

  return {
    update,
    ready: Promise.all([saturn.ready, chorus.ready]),
    stop: () => {
      for (const part of parts) part.stop()
    },
  }
}
