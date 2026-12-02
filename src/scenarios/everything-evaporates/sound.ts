import { crossed, db, glide, noise, noiseBuffer, oscillator, reverb } from '../../engine/audio/synth'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { smoothstep } from '../../engine/mapping'
import { sessionSeed } from '../../engine/route'
import { haloModel } from './Halo'
import {
  blackHole,
  CH,
  emberGain,
  ends,
  human,
  logYearsAt,
  massFraction,
  moon,
  nebulaAt,
  neutronStar,
  starlightAt,
  yearsAt,
} from './physics'

// Intimate and quietly devastating. A warm chord for the living sky that dims
// as the stars die; then each evaporating object hums its own small chord, as
// if you could hear it glow, with a hiss that rises as it shrinks. Every end
// is a small bright chime ringing out into nothing. The helmet's chord loses
// one note at a time. Dark matter is one huge slow exhale, then silence.

type Source = OscillatorNode | AudioBufferSourceNode
type Partial = [frequency: number, weight: number]

/** Window of progress [a, b) with soft edges (fade in over `fadeIn`, cut fast at b). */
const during = (p: number, a: number, b: number, fadeIn = 0.01, fadeOut = 0.0015) =>
  smoothstep(a, a + fadeIn, p) * (1 - smoothstep(b - fadeOut, b, p))

export const sound: SoundtrackFactory = (ctx, out) => {
  const sources: Source[] = []
  const oneShots = new Set<Source>()
  const keep = <T extends Source>(s: T) => {
    sources.push(s)
    return s
  }

  // A large, soft room: the chimes ring out into it.
  const room = reverb(ctx, 9, 2.4)
  const roomOut = ctx.createGain()
  roomOut.gain.value = 0.5
  room.connect(roomOut).connect(out)

  /** A level-controlled output with a reverb send. */
  function bus(send: number) {
    const level = ctx.createGain()
    level.gain.value = 0
    level.connect(out)
    const wet = ctx.createGain()
    wet.gain.value = send
    level.connect(wet).connect(room)
    return level
  }

  /** A small chord through a lowpass, with a slow tremolo so it breathes. */
  function voice(partials: Partial[], type: OscillatorType, cutoff: number, send: number, breath = 0.13) {
    const level = bus(send)
    const tremolo = ctx.createGain()
    tremolo.gain.value = 1
    tremolo.connect(level)
    const lfo = keep(oscillator(ctx, 'sine', breath))
    const depth = ctx.createGain()
    depth.gain.value = 0.18
    lfo.connect(depth).connect(tremolo.gain)
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = cutoff
    filter.Q.value = 0.4
    filter.connect(tremolo)
    const oscs = partials.map(([f, w], i) => {
      const osc = keep(oscillator(ctx, type, f, (i % 2 ? 1 : -1) * 5))
      const g = ctx.createGain()
      g.gain.value = w
      osc.connect(g).connect(filter)
      return { osc, gain: g, f, w }
    })
    return { level, filter, oscs }
  }

  /** Sets a voice's loudness and pitch (a multiple of its base chord). */
  function play(v: ReturnType<typeof voice>, gain: number, pitch = 1, cutoff?: number) {
    glide(ctx, v.level.gain, gain, 0.12)
    for (const o of v.oscs) glide(ctx, o.osc.frequency, o.f * pitch, 0.12)
    if (cutoff !== undefined) glide(ctx, v.filter.frequency, cutoff, 0.2)
  }

  /** A small bright bell: a few partials that decay, the high ones first. */
  function chime(base: number, ratios: number[], seconds: number, gain: number, send = 1.2) {
    const t = ctx.currentTime
    const level = ctx.createGain()
    level.gain.value = gain
    level.connect(out)
    const wet = ctx.createGain()
    wet.gain.value = send
    level.connect(wet).connect(room)
    ratios.forEach((ratio, i) => {
      const osc = ctx.createOscillator()
      osc.frequency.value = base * ratio
      const env = ctx.createGain()
      const amp = 0.5 / (1 + i * 1.3)
      const decay = seconds / (1 + i * 0.8)
      env.gain.setValueAtTime(0, t)
      env.gain.linearRampToValueAtTime(amp, t + 0.004)
      env.gain.exponentialRampToValueAtTime(1e-4, t + decay)
      osc.connect(env).connect(level)
      osc.start(t)
      osc.stop(t + decay)
      oneShots.add(osc)
      osc.onended = () => {
        oneShots.delete(osc)
        env.disconnect()
      }
    })
    // The burst itself: a brief breath of bright noise.
    const puff = ctx.createBufferSource()
    puff.buffer = noiseBuffer(ctx, 'white')
    const hp = ctx.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.value = 3500
    const env = ctx.createGain()
    env.gain.setValueAtTime(0.12, t)
    env.gain.exponentialRampToValueAtTime(1e-4, t + 0.5)
    puff.connect(hp).connect(env).connect(level)
    puff.start(t)
    puff.stop(t + 0.5)
    oneShots.add(puff)
    puff.onended = () => {
      oneShots.delete(puff)
      level.disconnect()
    }
  }

  // --- The living sky: a warm open chord (D major, add 9) and the nebula's air.
  const sky = voice(
    [
      [146.83, 0.5],
      [220, 0.45],
      [293.66, 0.35],
      [369.99, 0.25],
      [440, 0.2],
      [659.25, 0.1],
    ],
    'triangle',
    2600,
    0.8,
    0.07,
  )
  const air = bus(0.9)
  const airFilter = ctx.createBiquadFilter()
  airFilter.type = 'bandpass'
  airFilter.frequency.value = 2800
  airFilter.Q.value = 0.7
  keep(noise(ctx, 'pink')).connect(airFilter).connect(air)

  // --- Each evaporating object's glow, as a small chord.
  const whiteDwarfVoice = voice([[110, 0.5], [164.81, 0.4], [220, 0.3], [277.18, 0.15]], 'triangle', 900, 0.7)
  const blackHoleVoice = voice([[87.31, 0.55], [130.81, 0.4], [174.61, 0.3], [220, 0.12]], 'sine', 700, 0.6, 0.2)
  const neutronStarVoice = voice([[98, 0.5], [146.83, 0.4], [196, 0.3], [246.94, 0.15]], 'sine', 800, 0.6, 0.17)
  const moonVoice = voice([[130.81, 0.5], [196, 0.4], [329.63, 0.22]], 'triangle', 1100, 0.8, 0.09)
  // A person: a plain major chord in pure sines, with a slow human vibrato.
  const youVoice = voice([[220, 0.5], [277.18, 0.38], [329.63, 0.3], [440, 0.2]], 'sine', 2400, 1, 0.11)
  const vibrato = keep(oscillator(ctx, 'sine', 4.6))
  const vibratoDepth = ctx.createGain()
  vibratoDepth.gain.value = 1.1
  vibrato.connect(vibratoDepth)
  for (const o of youVoice.oscs) vibratoDepth.connect(o.osc.frequency)

  // --- Evaporation: a soft hiss that rises and brightens as an object shrinks.
  const hiss = bus(0.5)
  const hissFilter = ctx.createBiquadFilter()
  hissFilter.type = 'bandpass'
  hissFilter.Q.value = 0.9
  keep(noise(ctx, 'pink')).connect(hissFilter).connect(hiss)

  // --- Dark matter: a vast low breath and a deep open fifth.
  const exhale = bus(0.7)
  const exhaleFilter = ctx.createBiquadFilter()
  exhaleFilter.type = 'lowpass'
  exhaleFilter.Q.value = 0.3
  keep(noise(ctx, 'brown')).connect(exhaleFilter).connect(exhale)
  const deep = voice([[41.2, 0.6], [61.74, 0.45], [82.41, 0.3], [123.47, 0.12]], 'sine', 400, 0.6, 0.05)

  const { massLeft } = haloModel(sessionSeed)
  let prev = 0

  return {
    update(p) {
      const y = yearsAt(p)
      const glow = emberGain(p)

      // The sky: full and bright inside the nebula, dimming with the starlight.
      const { light } = starlightAt(y)
      const nebula = nebulaAt(y).brightness
      play(sky, db(-13) * smoothstep(0, 0.006, p) * light ** 0.4, 1, 500 + 2600 * light ** 0.4)
      glide(ctx, air.gain, db(-30) * smoothstep(0, 0.006, p) * (0.25 + 0.75 * Math.sqrt(nebula)) * light, 0.2)
      glide(ctx, airFilter.frequency, 1800 + 2400 * Math.sqrt(nebula), 0.3)

      // Black hole and neutron star heat up as they shrink: their chords rise.
      const fb = massFraction(blackHole, y)
      const fn = massFraction(neutronStar, y)
      const bhHeat = fb > 0 ? Math.min(1 / fb, 14) : 1
      const nsHeat = fn > 0 ? Math.min(1 / fn, 14) : 1
      const bh = glow * during(p, CH.blackHole - 0.005, ends.blackHole, 0.015)
      const ns = glow * during(p, CH.neutronStar - 0.003, ends.neutronStar, 0.012)
      play(blackHoleVoice, db(-12) * bh, bhHeat ** 0.33, 500 + 300 * bhHeat)
      play(neutronStarVoice, db(-12) * ns, nsHeat ** 0.33, 600 + 300 * nsHeat)

      // The white dwarf hums in the glow chapter and again at its own end.
      const wdUnstable = smoothstep(ends.whiteDwarf - 0.03, ends.whiteDwarf, p)
      const wd = glow * (during(p, CH.glow, CH.blackHole + 0.008, 0.012, 0.012) + during(p, CH.whiteDwarf - 0.004, ends.whiteDwarf, 0.012))
      play(whiteDwarfVoice, db(-12) * wd * (1 + 0.6 * wdUnstable), 1 + 0.5 * wdUnstable ** 2, 900 + 1600 * wdUnstable)

      // The Moon keeps its pitch (its glow barely warms as it shrinks); it
      // quietens as it gets smaller, and stays softly behind the helmet.
      const fm = massFraction(moon, y)
      const mo = glow * during(p, CH.moon - 0.004, ends.moon, 0.012) * (1 - 0.5 * smoothstep(CH.you, CH.you + 0.01, p))
      play(moonVoice, db(-12) * mo * fm ** 0.25)

      // You: the chord loses its notes one by one as the body shrinks.
      const fh = massFraction(human, y)
      const you = glow * during(p, CH.you - 0.003, ends.human, 0.014)
      glide(ctx, youVoice.level.gain, db(-11) * you, 0.15)
      youVoice.oscs.forEach((o, i) => {
        const fade = i === 0 ? 1 : smoothstep(0.08 + 0.3 * (3 - i), 0.25 + 0.3 * (3 - i), fh)
        glide(ctx, o.gain.gain, o.w * fade, 0.3)
      })

      // Evaporation hiss for whatever we are watching.
      let shrink = 0
      if (p < ends.blackHole && p >= CH.blackHole) shrink = 1 - fb
      else if (p < ends.neutronStar && p >= CH.neutronStar) shrink = 1 - fn
      else if (p < ends.whiteDwarf && p >= CH.whiteDwarf) shrink = wdUnstable
      else if (p < ends.moon && p >= CH.moon) shrink = 1 - fm
      else if (p < ends.human && p >= CH.you) shrink = 1 - fh
      else if (p >= CH.glow && p < CH.blackHole) shrink = 0.1
      const watching = Math.max(bh, ns, wd, mo, you)
      glide(ctx, hiss.gain, (db(-36) + db(-24) * shrink) * watching, 0.15)
      glide(ctx, hissFilter.frequency, 1400 + 5200 * shrink, 0.2)

      // Dark matter: one long breath out, as the halo empties from the middle.
      const left = p >= CH.halo - 0.01 ? massLeft(logYearsAt(p)) : 0
      const breath = smoothstep(CH.halo - 0.005, CH.halo + 0.04, p) * (1 - smoothstep(CH.nothing - 0.012, CH.nothing - 0.002, p))
      glide(ctx, exhale.gain, db(-14) * breath * left ** 0.5, 0.25)
      glide(ctx, exhaleFilter.frequency, 90 + 900 * left, 0.4)
      play(deep, db(-13) * breath * left ** 0.7, 1, 150 + 400 * left)

      // Each end: a small bright chime that rings out into nothing.
      if (crossed(prev, p, ends.blackHole)) chime(1318.5, [1, 2.01, 3.03, 4.2], 4.5, db(-8))
      if (crossed(prev, p, ends.neutronStar)) chime(1174.66, [1, 2.0, 2.98, 4.1], 5, db(-8))
      if (crossed(prev, p, ends.whiteDwarf)) {
        chime(880, [1, 1.5, 2.0, 3.0, 4.18], 7, db(-6))
        chime(440, [1, 2.0], 6, db(-12))
      }
      if (crossed(prev, p, ends.moon)) chime(783.99, [1, 2.0, 3.0], 6, db(-9))
      // You: the gentlest and the longest, a major third that will not let go.
      if (crossed(prev, p, ends.human)) {
        chime(659.25, [1, 2.0, 3.0], 9, db(-8), 1.6)
        chime(830.61, [1, 2.0], 8, db(-12), 1.6)
      }
      prev = p
    },
    stop() {
      for (const s of [...sources, ...oneShots]) {
        try {
          s.stop()
        } catch {
          // Already stopped.
        }
      }
    },
  }
}
