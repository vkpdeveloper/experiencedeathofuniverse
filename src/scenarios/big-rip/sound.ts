import { crossed, db, glide, impact, noise, noiseBuffer, oscillator, reverb } from '../../engine/audio/synth'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { clamp, smoothstep } from '../../engine/mapping'
import { EARTH_RELEASE, SUN_RELEASE } from './frame'
import {
  BOND_UNBIND,
  clusterPeriod,
  earthUnbindLog10,
  HBOND_UNBIND,
  LOG_NOW,
  logDtAt,
  NUCLEUS_UNBIND,
  unbindAt,
} from './physics'

// Dread that keeps accelerating. A wide, dark chord at first; under it a
// pressure that builds as the expansion rate climbs, and a cluster of tones
// that bend upward forever (a Shepard glissando) faster and faster, the way
// the stretching runs away. Each level tears with a shriek: the cluster, the
// galaxy, the planets, the Earth, the molecules, the nucleus. In the last
// second everything rises unbearably, then is cut to silence at the rip.

/** The moment the sound stops dead. */
const SILENCE = 0.9985

/** Timeline position where the time left falls to 10^logDt (logDtAt only decreases). */
function progressAt(logDt: number) {
  let lo = 0
  let hi = 1
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (logDtAt(mid) > logDt) lo = mid
    else hi = mid
  }
  return hi
}

const L = Math.log10
const TEARS = [
  // Our cluster, the galaxy around the Sun, the Earth's orbit, the Earth
  // itself, the liquid, the molecule, the nucleus.
  { at: progressAt(L(unbindAt(clusterPeriod(0.5)))), gain: 0.5, from: 300, to: 2400, seconds: 3.5, pitch: 34 },
  { at: progressAt(SUN_RELEASE), gain: 0.6, from: 400, to: 3200, seconds: 3, pitch: 36 },
  { at: progressAt(EARTH_RELEASE), gain: 0.65, from: 500, to: 4000, seconds: 2.6, pitch: 40 },
  { at: progressAt(earthUnbindLog10(1)), gain: 0.8, from: 260, to: 3000, seconds: 3, pitch: 30 },
  { at: progressAt(L(HBOND_UNBIND)), gain: 0.55, from: 900, to: 6000, seconds: 2, pitch: 46 },
  { at: progressAt(L(BOND_UNBIND)), gain: 0.7, from: 1200, to: 7000, seconds: 2, pitch: 50 },
  { at: progressAt(L(NUCLEUS_UNBIND)), gain: 0.85, from: 1500, to: 9000, seconds: 1.8, pitch: 55 },
]

/** Octaves the Shepard tones have risen by at progress p: slow, then faster and faster. */
const risen = (p: number) => 1.5 * p + 7 * p ** 3 + 6 * smoothstep(0.97, SILENCE, p)

const SHEPARD = 6
const SHEPARD_BASE = 40 // Hz, the lowest voice before it wraps

/**
 * A one-shot tear: a shrieking band of noise that sweeps up, a voice sliding
 * up with it, and a deep boom under both. Cleans itself up when it ends.
 */
function tear(ctx: BaseAudioContext, out: AudioNode, { gain = 1, from = 400, to = 4000, seconds = 3, pitch = 36 }) {
  const t = ctx.currentTime
  const env = ctx.createGain()
  env.gain.setValueAtTime(0, t)
  env.gain.linearRampToValueAtTime(gain, t + 0.04)
  env.gain.linearRampToValueAtTime(gain * 0.7, t + seconds * 0.5)
  env.gain.exponentialRampToValueAtTime(1e-4, t + seconds)
  env.connect(out)

  const rip = ctx.createBufferSource()
  rip.buffer = noiseBuffer(ctx, 'white')
  const band = ctx.createBiquadFilter()
  band.type = 'bandpass'
  band.Q.value = 9
  band.frequency.setValueAtTime(from, t)
  band.frequency.exponentialRampToValueAtTime(to, t + seconds)
  // Ragged: the band flutters in level like fabric giving way.
  const ragged = ctx.createGain()
  ragged.gain.value = 2.4
  const flutter = ctx.createOscillator()
  flutter.type = 'square'
  flutter.frequency.setValueAtTime(11, t)
  flutter.frequency.linearRampToValueAtTime(37, t + seconds)
  const depth = ctx.createGain()
  depth.gain.value = 1.6
  flutter.connect(depth).connect(ragged.gain)
  rip.connect(band).connect(ragged).connect(env)

  const voice = ctx.createOscillator()
  voice.type = 'sawtooth'
  voice.frequency.setValueAtTime(from / 2, t)
  voice.frequency.exponentialRampToValueAtTime(to / 2, t + seconds)
  const voiceFilter = ctx.createBiquadFilter()
  voiceFilter.type = 'lowpass'
  voiceFilter.frequency.value = to
  const voiceGain = ctx.createGain()
  voiceGain.gain.value = 0.16
  voice.connect(voiceFilter).connect(voiceGain).connect(env)

  for (const node of [rip, flutter, voice]) {
    node.start(t)
    node.stop(t + seconds)
  }
  voice.onended = () => env.disconnect()
  impact(ctx, out, { gain: gain * 0.9, pitch, decay: seconds * 1.6, noiseAmount: 0.4, brightness: 700 })
}

export const sound: SoundtrackFactory = (ctx, out) => {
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
  const space = reverb(ctx, 8, 2.2)
  const wet = ctx.createGain()
  wet.gain.value = 0.5
  space.connect(wet).connect(cut)

  // The opening chord: D and A low, a minor third and a ninth above, slowly beating.
  const chordFilter = ctx.createBiquadFilter()
  chordFilter.type = 'lowpass'
  chordFilter.frequency.value = 900
  const chord = ctx.createGain()
  chord.gain.value = 0
  chordFilter.connect(chord)
  chord.connect(bus)
  chord.connect(space)
  const chordVoices = (
    [
      ['sine', 73.42, 0, 1],
      ['triangle', 110, 3, 0.45],
      ['sine', 146.83, -4, 0.5],
      ['sine', 174.61, 0, 0.3],
      ['triangle', 329.63, 5, 0.12],
    ] as const
  ).map(([type, frequency, detune, level]) => {
    const osc = keep(oscillator(ctx, type, frequency, detune))
    const g = ctx.createGain()
    g.gain.value = level
    osc.connect(g).connect(chordFilter)
    return { osc, detune }
  })

  // The stretching: Shepard voices an octave apart, each a detuned pair,
  // fading in at the bottom and out at the top so the rise never ends.
  const stretchFilter = ctx.createBiquadFilter()
  stretchFilter.type = 'lowpass'
  stretchFilter.Q.value = 0.8
  const stretch = ctx.createGain()
  stretch.gain.value = 0
  stretchFilter.connect(stretch)
  stretch.connect(bus)
  stretch.connect(space)
  const shepard = Array.from({ length: SHEPARD }, () => {
    const level = ctx.createGain()
    level.gain.value = 0
    level.connect(stretchFilter)
    const pair = [keep(oscillator(ctx, 'triangle', SHEPARD_BASE, -6)), keep(oscillator(ctx, 'sawtooth', SHEPARD_BASE, 7))]
    const sawLevel = ctx.createGain()
    sawLevel.gain.value = 0.25
    pair[0].connect(level)
    pair[1].connect(sawLevel).connect(level)
    return { pair, level }
  })

  // Pressure: a sub tone and brown noise, opening up as the expansion rate climbs.
  const pressureFilter = ctx.createBiquadFilter()
  pressureFilter.type = 'lowpass'
  pressureFilter.Q.value = 1.1
  const pressure = ctx.createGain()
  pressure.gain.value = 0
  keep(noise(ctx, 'brown')).connect(pressureFilter).connect(pressure).connect(bus)
  const subOsc = keep(oscillator(ctx, 'sine', 30))
  const sub = ctx.createGain()
  sub.gain.value = 0
  subOsc.connect(sub).connect(bus)
  // A slow throb in the pressure that quickens.
  const throbOsc = keep(oscillator(ctx, 'sine', 0.2))
  const throb = ctx.createGain()
  throb.gain.value = 0
  throbOsc.connect(throb).connect(pressure.gain)

  // Space hissing as it thins: high noise that brightens toward the end.
  const hissFilter = ctx.createBiquadFilter()
  hissFilter.type = 'highpass'
  const hiss = ctx.createGain()
  hiss.gain.value = 0
  keep(noise(ctx, 'pink')).connect(hissFilter).connect(hiss)
  hiss.connect(bus)
  hiss.connect(space)

  // One-shots go through the reverb too.
  const hits = ctx.createGain()
  hits.gain.value = 0.8
  hits.connect(bus)
  hits.connect(space)

  let prev = 0
  const update = (progress: number) => {
    const p = clamp(progress)
    // 0 today, 1 at the rip: how many decades the time left has fallen (compressed).
    const dread = clamp((LOG_NOW - logDtAt(Math.min(p, 0.995))) / (LOG_NOW + 43))
    const fadeIn = smoothstep(0, 0.015, p)
    const end = smoothstep(0.975, SILENCE, p)

    // The chord sinks a little as space stretches its light, then gives way.
    const sink = -3 * smoothstep(0, 0.35, p)
    for (const v of chordVoices) glide(ctx, v.osc.detune, v.detune + sink * 100, 0.5)
    glide(ctx, chord.gain, db(-22) * fadeIn * (1 - smoothstep(0.3, 0.55, p)), 0.5)
    glide(ctx, chordFilter.frequency, 900 - 500 * smoothstep(0.1, 0.5, p), 0.5)

    const octaves = risen(p)
    for (let i = 0; i < SHEPARD; i++) {
      const position = (((i + octaves) % SHEPARD) + SHEPARD) % SHEPARD
      const frequency = SHEPARD_BASE * 2 ** position
      // A bell over the octaves: silent at both ends of the stack.
      const bell = Math.sin((Math.PI * position) / SHEPARD) ** 2
      const v = shepard[i]
      for (const osc of v.pair) glide(ctx, osc.frequency, frequency, 0.08)
      glide(ctx, v.level.gain, bell, 0.08)
    }
    glide(ctx, stretch.gain, db(-30 + 13 * dread + 4 * end) * smoothstep(0.01, 0.08, p), 0.3)
    glide(ctx, stretchFilter.frequency, 500 + 4500 * dread ** 1.5 + 6000 * end, 0.3)

    glide(ctx, pressure.gain, db(-33 + 20 * dread) * fadeIn, 0.4)
    glide(ctx, pressureFilter.frequency, 70 + 420 * dread ** 2 + 1500 * end, 0.3)
    glide(ctx, throb.gain, db(-34 + 18 * dread) * smoothstep(0.05, 0.2, p), 0.4)
    glide(ctx, throbOsc.frequency, 0.2 + 5 * dread ** 2 + 12 * end, 0.3)
    glide(ctx, sub.gain, db(-28 + 12 * dread) * fadeIn, 0.4)
    glide(ctx, subOsc.frequency, 30 + 14 * dread ** 2, 0.4)

    glide(ctx, hiss.gain, db(-40 + 24 * dread ** 1.4 + 4 * end) * smoothstep(0.05, 0.25, p), 0.3)
    glide(ctx, hissFilter.frequency, 6000 - 3500 * dread, 0.3)

    // The last second swells to unbearable, then nothing.
    glide(ctx, bus.gain, 1 + 0.6 * end, 0.1)
    glide(ctx, cut.gain, p >= SILENCE ? 0 : 1, 0.005)

    for (const t of TEARS) {
      if (crossed(prev, p, t.at)) tear(ctx, hits, t)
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
