import { crossed, db, filter, gain, glide, noise, oscillator, reverb, type Stoppable, wander } from '../../engine/audio/synth'
import { crackle, flyby, impact, recording, resonance, rumble, tear, wind } from '../../engine/audio/textures'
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

// Dread that keeps accelerating. A dark chord of air resonating in a huge
// space at first; under it a ground-shaking pressure that surges faster as
// the expansion rate climbs, and a choir of howling wind tones that bend
// upward forever (a Shepard glissando), faster and faster, the way the
// stretching runs away. Galaxies rush away past the camera, dropping in
// pitch. Each level tears with a shriek: the cluster, the galaxy, the
// planets, the Earth, the molecules, the nucleus, and matter crackles apart
// in between. In the last second everything rises unbearably, then is cut to
// silence at the rip.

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
const P_EARTH = progressAt(earthUnbindLog10(1))
const P_MOLECULE = progressAt(L(HBOND_UNBIND))
const TEARS = [
  // Our cluster, the galaxy around the Sun, the Earth's orbit, the Earth
  // itself, the liquid, the molecule, the nucleus.
  { at: progressAt(L(unbindAt(clusterPeriod(0.5)))), gain: 0.5, from: 300, to: 2400, seconds: 3.5, pitch: 34 },
  { at: progressAt(SUN_RELEASE), gain: 0.6, from: 400, to: 3200, seconds: 3, pitch: 36 },
  { at: progressAt(EARTH_RELEASE), gain: 0.65, from: 500, to: 4000, seconds: 2.6, pitch: 40 },
  { at: P_EARTH, gain: 0.8, from: 260, to: 3000, seconds: 3, pitch: 30 },
  { at: P_MOLECULE, gain: 0.55, from: 900, to: 6000, seconds: 2, pitch: 46 },
  { at: progressAt(L(BOND_UNBIND)), gain: 0.7, from: 1200, to: 7000, seconds: 2, pitch: 50 },
  { at: progressAt(L(NUCLEUS_UNBIND)), gain: 0.85, from: 1500, to: 9000, seconds: 1.8, pitch: 55 },
]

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

/** Octaves the Shepard tones have risen by at progress p: slow, then faster and faster. */
const risen = (p: number) => 1.5 * p + 7 * p ** 3 + 6 * smoothstep(0.97, SILENCE, p)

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
  const route = (node: AudioNode, send = 1) => {
    node.connect(bus)
    if (send > 0) node.connect(gain(ctx, send)).connect(space)
  }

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
  route(chord)

  // The stretching: Shepard voices an octave apart, each a howling band of
  // wind, fading in at the bottom and out at the top so the rise never ends.
  const stretchFilter = filter(ctx, 'lowpass', 500, 0.6)
  const stretch = gain(ctx)
  stretchFilter.connect(stretch)
  route(stretch)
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
  route(ground.out, 0.25)
  const surge = keep(wander(ctx, ground.out.gain, 0, 0.3))
  const subOsc = keep(oscillator(ctx, 'sine', 30))
  const sub = gain(ctx)
  subOsc.connect(sub).connect(bus)

  // Space thinning: a high rushing plasma wind that brightens toward the end.
  const plasma = keep(wind(ctx, 4500, { whistle: 0.5, gusts: 0.5 }))
  route(plasma.out, 0.8)

  // Matter coming apart: crackle from the Earth's tearing on, denser and brighter.
  const grains = keep(crackle(ctx, 2500))
  route(grains.out, 0.7)

  // The Solar System drifting apart: Saturn's real radio voice (auroral
  // radio emissions, recorded by Cassini), fading as the planets leave.
  // Public domain, NASA/JPL/University of Iowa, PIA07966:
  // https://science.nasa.gov/photojournal/eerie-sounds-of-saturns-radio-emissions/
  const saturn = keep(recording(ctx, 'sounds/saturn-radio.mp3'))
  const saturnTone = filter(ctx, 'highpass', 150, 0.7)
  saturn.out.connect(saturnTone)
  route(saturnTone, 1.2)

  // One-shots go through the reverb too.
  const hits = gain(ctx, 0.8)
  route(hits)

  let prev = 0
  const update = (progress: number) => {
    const p = clamp(progress)
    // 0 today, 1 at the rip: how many decades the time left has fallen (compressed).
    const decades = clamp((LOG_NOW - logDtAt(Math.min(p, 0.995))) / (LOG_NOW + 43))
    // That stays near 0 for the first half, so blend in plain progress: the
    // dread has to build from the first galaxy that rushes away.
    const dread = clamp(0.6 * p + 0.4 * decades)
    const fadeIn = smoothstep(0, 0.015, p)
    const end = smoothstep(0.975, SILENCE, p)

    // The chord sinks a little as space stretches its light, then gives way.
    chordAir.tune(-300 * smoothstep(0, 0.35, p), 0.5)
    glide(ctx, core.detune, -300 * smoothstep(0, 0.35, p), 0.5)
    glide(ctx, chord.gain, db(-23) * fadeIn * (1 - smoothstep(0.3, 0.55, p)), 0.5)
    glide(ctx, chordFilter.frequency, 1100 - 600 * smoothstep(0.1, 0.5, p), 0.5)

    const octaves = risen(p)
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
    glide(ctx, stretch.gain, db(-26 + 13 * dread + 4 * end) * smoothstep(0.01, 0.08, p), 0.3)
    glide(ctx, stretchFilter.frequency, 600 + 4500 * dread ** 1.5 + 6000 * end, 0.3)

    const pressure = db(-34 + 25 * dread) * fadeIn
    glide(ctx, ground.out.gain, pressure, 0.4)
    glide(ctx, surge.depth, pressure * 0.6 * smoothstep(0.05, 0.2, p), 0.4)
    glide(ctx, surge.rate, 0.3 + 6 * dread ** 2 + 14 * end, 0.3)
    ground.tone(70 + 420 * dread ** 2 + 1500 * end)
    glide(ctx, sub.gain, db(-28 + 12 * dread) * fadeIn, 0.4)
    glide(ctx, subOsc.frequency, 30 + 14 * dread ** 2, 0.4)

    glide(ctx, plasma.out.gain, db(-36 + 22 * dread ** 1.2 + 4 * end) * smoothstep(0.05, 0.25, p), 0.3)
    plasma.pitch(5500 - 3500 * dread + 3000 * end)

    const breaking = smoothstep(P_EARTH - 0.01, P_EARTH + 0.03, p)
    glide(ctx, grains.out.gain, db(-26 + 8 * end) * breaking, 0.3)
    glide(ctx, grains.density, 0.7 + 2.5 * smoothstep(P_EARTH, SILENCE, p), 0.3)
    glide(ctx, grains.tone, 1500 + 6000 * smoothstep(P_MOLECULE - 0.05, SILENCE, p), 0.3)

    const planets = smoothstep(0.485, 0.52, p) * (1 - smoothstep(0.62, 0.68, p))
    glide(ctx, saturn.out.gain, db(-19) * planets, 0.5)

    // The last second swells to unbearable, then nothing.
    glide(ctx, bus.gain, 1 + 0.6 * end, 0.1)
    glide(ctx, cut.gain, p >= SILENCE ? 0 : 1, 0.005)

    for (const f of FLYBYS) {
      if (crossed(prev, p, f.at)) flyby(ctx, hits, f)
    }
    for (const t of TEARS) {
      if (crossed(prev, p, t.at)) {
        tear(ctx, hits, t)
        impact(ctx, hits, { gain: t.gain * 0.9, pitch: t.pitch, decay: t.seconds * 1.6, noiseAmount: 0.5, brightness: 700 })
      }
    }
    prev = p
  }

  return {
    update,
    ready: saturn.ready,
    stop: () => {
      for (const part of parts) part.stop()
    },
  }
}
