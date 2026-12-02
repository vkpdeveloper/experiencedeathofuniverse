import {
  crossed,
  db,
  filter,
  gain,
  glide,
  noise,
  noiseBuffer,
  oscillator,
  reverb,
  type Stoppable,
  wander,
} from '../../engine/audio/synth'
import { crackle, creak, impact, resonance, rumble, wind } from '../../engine/audio/textures'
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

// Intimate and quietly devastating. A warm chord of resonating air for the
// living sky that dims as the stars die, under the nebula's drifting wind,
// then near silence. Each evaporating object then sounds like what it is:
//   black hole    a deep chord over a rumble, climbing faster and faster,
//                 cut dead for a breath before the flash;
//   neutron star  a tight metallic ring in a fast hiss, its crust creaking
//                 and snapping as it breaks;
//   white dwarf   a crystal: glassy high notes over a low hum, fracturing
//                 before the largest blast, and real silence after it;
//   the Moon      one low chord and slow dust;
//   you           a hummed chord and someone breathing. The notes go one at
//                 a time, the breathing slows and stops, one note is left.
// Dark matter is one huge slow exhale, then nothing.

type Source = Stoppable
type Partial = [frequency: number, weight: number]

/** The silence held before each compact object's final flash (about 0.45 s). */
const HUSH = 0.004

/** One slow breath in and out (6 s): loudness in channel 0, brightness in channel 1. */
function breathCycle(ctx: BaseAudioContext) {
  const rate = 8000
  const buffer = ctx.createBuffer(2, rate * 6, rate)
  const loud = buffer.getChannelData(0)
  const bright = buffer.getChannelData(1)
  for (let i = 0; i < loud.length; i++) {
    const t = i / rate
    const breatheIn = t < 1.8 ? Math.sin((Math.PI * t) / 1.8) ** 2 : 0
    // Out is longer, strongest early, trailing off.
    const breatheOut = t > 2.2 && t < 5.4 ? Math.sin(Math.PI * ((t - 2.2) / 3.2) ** 0.6) ** 2 : 0
    loud[i] = 0.75 * breatheIn + breatheOut
    bright[i] = breatheIn - 0.7 * breatheOut
  }
  return buffer
}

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
  const oneShot = <T extends AudioScheduledSourceNode>(s: T) => {
    oneShots.add(s)
    return s
  }

  // Everything plays through `mix`, so it can all be held back for the
  // breath of silence before a flash (the room's tail included).
  const mix = gain(ctx, 1)
  mix.connect(out)

  // A large, soft room: the chimes ring out into it.
  const room = reverb(ctx, 9, 2.4)
  const roomOut = ctx.createGain()
  roomOut.gain.value = 0.5
  room.connect(roomOut).connect(mix)

  // Blasts and cracks: mostly dry, with their tail in the room.
  const hits = gain(ctx, 1)
  hits.connect(mix)
  hits.connect(gain(ctx, 0.5)).connect(room)

  /** A level-controlled output with a reverb send. */
  function bus(send: number) {
    const level = ctx.createGain()
    level.gain.value = 0
    level.connect(mix)
    const wet = ctx.createGain()
    wet.gain.value = send
    level.connect(wet).connect(room)
    return level
  }

  /**
   * A small chord through a lowpass, breathing irregularly. By default it is
   * air resonating at the chord's notes over faint pure cores (`air` is the
   * air's level); with `air: 0` it is pure tones only.
   */
  function voice(partials: Partial[], cutoff: number, send: number, breath = 0.13, { air = 1, q = 60, tilt = -2 } = {}) {
    const level = bus(send)
    const tremolo = gain(ctx, 1)
    tremolo.connect(level)
    keep(wander(ctx, tremolo.gain, 0.18, breath * 2))
    const lowpass = filter(ctx, 'lowpass', cutoff, 0.4)
    lowpass.connect(tremolo)
    const sung = air > 0 ? keep(resonance(ctx, partials.map(([f]) => f), { q, tilt, rate: breath * 1.5 })) : undefined
    if (sung) {
      sung.out.gain.value = air
      sung.out.connect(lowpass)
    }
    const coreLevel = air > 0 ? 0.3 : 1
    const oscs = partials.map(([f, w], i) => {
      const osc = keep(oscillator(ctx, 'sine', f, (i % 2 ? 1 : -1) * 5))
      const g = gain(ctx, w * coreLevel)
      osc.connect(g).connect(lowpass)
      return { osc, gain: g, f, w: w * coreLevel }
    })
    return { level, lowpass, sung, oscs }
  }

  /** Sets a voice's loudness and pitch (a multiple of its base chord). */
  function play(v: ReturnType<typeof voice>, loudness: number, pitch = 1, cutoff?: number) {
    glide(ctx, v.level.gain, loudness, 0.12)
    for (const o of v.oscs) glide(ctx, o.osc.frequency, o.f * pitch, 0.12)
    v.sung?.tune(1200 * Math.log2(pitch), 0.12)
    if (cutoff !== undefined) glide(ctx, v.lowpass.frequency, cutoff, 0.2)
  }

  /** A small bright bell: a few partials that decay, the high ones first. */
  function chime(base: number, ratios: number[], seconds: number, loudness: number, send = 1.2) {
    const t = ctx.currentTime
    const level = gain(ctx, loudness)
    level.connect(mix)
    level.connect(gain(ctx, send)).connect(room)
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
      oneShot(osc).start(t)
      osc.stop(t + decay)
      osc.onended = () => {
        oneShots.delete(osc)
        env.disconnect()
      }
    })
    // The burst itself: a brief breath of bright noise.
    const puff = oneShot(ctx.createBufferSource())
    puff.buffer = noiseBuffer(ctx, 'white')
    const env = gain(ctx)
    env.gain.setValueAtTime(0.12, t)
    env.gain.exponentialRampToValueAtTime(1e-4, t + 0.5)
    puff.connect(filter(ctx, 'highpass', 3500)).connect(env).connect(level)
    puff.start(t, Math.random() * 5)
    puff.stop(t + 0.5)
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
    2600,
    0.8,
    0.07,
    { air: 1.2, q: 55 },
  )
  const air = bus(0.9)
  const nebulaWind = keep(wind(ctx, 2800, { whistle: 0.4, gusts: 0.6 }))
  nebulaWind.out.gain.value = 0.5
  nebulaWind.out.connect(air)

  // --- Each evaporating object's glow, as a small chord.
  const whiteDwarfVoice = voice([[110, 0.5], [164.81, 0.4], [220, 0.3], [277.18, 0.15]], 900, 0.7)
  const blackHoleVoice = voice([[43.65, 0.5], [87.31, 0.55], [130.81, 0.4], [174.61, 0.3], [220, 0.12]], 700, 0.6, 0.2, { air: 1.8, q: 90, tilt: -3 })
  // Slightly out of tune with itself, like struck metal.
  const neutronStarVoice = voice([[98, 0.5], [149.6, 0.4], [201.3, 0.3], [263.7, 0.18], [371, 0.1]], 800, 0.5, 0.17, { air: 1.8, q: 140, tilt: -2 })
  const moonVoice = voice([[65.41, 0.5], [98, 0.45], [130.81, 0.35], [196, 0.2]], 700, 0.9, 0.06, { q: 50, tilt: -3 })
  // A person: a plain major chord in pure tones, with a slow human vibrato.
  const youVoice = voice([[220, 0.5], [277.18, 0.38], [329.63, 0.3], [440, 0.2]], 2400, 1, 0.11, { air: 0 })
  const vibrato = keep(oscillator(ctx, 'sine', 4.6))
  const vibratoDepth = gain(ctx, 1.1)
  vibrato.connect(vibratoDepth)
  for (const o of youVoice.oscs) vibratoDepth.connect(o.osc.frequency)

  // The black hole's weight: a rumble that grows as it runs away.
  const weight = bus(0.3)
  const deepRumble = keep(rumble(ctx, 70))
  deepRumble.out.gain.value = 1
  deepRumble.out.connect(weight)

  // The white dwarf's crystal: thin glassy notes, like a rubbed wine glass.
  const glass = bus(1.2)
  const crystal = keep(resonance(ctx, [1318.51, 1760, 2637.02, 3520], { q: 220, tilt: -4, drift: 0.7, rate: 0.12 }))
  crystal.out.gain.value = 1
  crystal.out.connect(glass)

  // Someone breathing inside the helmet: close and dry.
  const breath = bus(0.15)
  const breathAir = keep(noise(ctx, 'pink'))
  const mouth = filter(ctx, 'bandpass', 950, 0.9)
  const breathLevel = gain(ctx, 0)
  breathAir.connect(mouth).connect(filter(ctx, 'highpass', 350)).connect(breathLevel).connect(breath)
  const cycle = keep(ctx.createBufferSource())
  cycle.buffer = breathCycle(ctx)
  cycle.loop = true
  const sides = ctx.createChannelSplitter(2)
  cycle.connect(sides)
  sides.connect(breathLevel.gain, 0)
  sides.connect(gain(ctx, 500), 1).connect(mouth.detune)
  cycle.start()

  // --- Evaporation: a thermal hiss and a fine crackle of escaping particles
  // that rise and brighten as an object shrinks.
  const hiss = bus(0.5)
  const thermal = keep(wind(ctx, 1400, { whistle: 0.2, gusts: 0.4 }))
  thermal.out.gain.value = 1.2
  thermal.out.connect(hiss)
  const particles = keep(crackle(ctx, 4000))
  const particleLevel = gain(ctx)
  particles.out.gain.value = 1
  particles.out.connect(particleLevel).connect(hiss)

  // --- Dark matter: a vast low breath of wind and a deep open fifth, with a
  // faint crackle where the ember front is eating it.
  const exhale = bus(0.7)
  const breathOut = keep(wind(ctx, 200, { whistle: 0.15, gusts: 0.8 }))
  breathOut.out.gain.value = 2.5
  breathOut.out.connect(exhale)
  const deep = voice([[41.2, 0.6], [61.74, 0.45], [82.41, 0.3], [123.47, 0.12]], 400, 0.6, 0.05, { air: 2, q: 80, tilt: -3 })
  const front = bus(0.8)
  const frontCrackle = keep(crackle(ctx, 1800))
  frontCrackle.out.gain.value = 1
  frontCrackle.out.connect(front)

  // The neutron star's crust breaks five times, closer together towards the end.
  const quakes = [0.42, 0.62, 0.77, 0.88, 0.95].map((f) => CH.neutronStar + (ends.neutronStar - CH.neutronStar) * f)
  // The white dwarf's crystal fractures as it turns unstable.
  const fractures = [0.026, 0.018, 0.011, 0.006].map((before) => ends.whiteDwarf - before)

  const { massLeft } = haloModel(sessionSeed)
  let prev = 0

  return {
    update(p) {
      const y = yearsAt(p)
      const glow = emberGain(p)

      // The sky: full and bright inside the nebula, dimming with the starlight.
      const { light } = starlightAt(y)
      const nebula = nebulaAt(y).brightness
      play(sky, db(-15) * smoothstep(0, 0.006, p) * light ** 0.4, 1, 500 + 2600 * light ** 0.4)
      glide(ctx, air.gain, db(-30) * smoothstep(0, 0.006, p) * (0.25 + 0.75 * Math.sqrt(nebula)) * light, 0.2)
      nebulaWind.pitch(1800 + 2400 * Math.sqrt(nebula), 0.3)

      // Black hole and neutron star heat up as they shrink: their chords
      // rise, then everything stops just before the flash.
      const fb = massFraction(blackHole, y)
      const fn = massFraction(neutronStar, y)
      const bhHeat = fb > 0 ? Math.min(1 / fb, 14) : 1
      const nsHeat = fn > 0 ? Math.min(1 / fn, 14) : 1
      const bh = glow * during(p, CH.blackHole - 0.005, ends.blackHole - HUSH, 0.015, 0.0008)
      const ns = glow * during(p, CH.neutronStar - 0.003, ends.neutronStar - HUSH, 0.012, 0.0008)
      play(blackHoleVoice, db(-12) * bh, bhHeat ** 0.33, 500 + 300 * bhHeat)
      play(neutronStarVoice, db(-14) * ns, nsHeat ** 0.33, 700 + 400 * nsHeat)
      glide(ctx, weight.gain, db(-15) * bh * (0.35 + 0.65 * (1 - fb)), 0.1)
      deepRumble.tone(60 + 25 * bhHeat, 0.2)

      // The white dwarf hums in the glow chapter and again at its own end,
      // where its glassy notes swell, sharpen and drift apart.
      const wdUnstable = smoothstep(ends.whiteDwarf - 0.03, ends.whiteDwarf, p)
      const wdLast = during(p, CH.whiteDwarf - 0.004, ends.whiteDwarf - HUSH, 0.012, 0.0008)
      const wd = glow * (during(p, CH.glow, CH.blackHole + 0.008, 0.012, 0.012) + wdLast)
      play(whiteDwarfVoice, db(-13) * wd * (1 + 0.6 * wdUnstable), 1 + 0.5 * wdUnstable ** 2, 900 + 1600 * wdUnstable)
      glide(ctx, glass.gain, db(-27) * wd * (0.5 + 2 * wdUnstable), 0.15)
      crystal.tune(700 * wdUnstable ** 2, 0.2)

      // The Moon keeps its pitch (its glow barely warms as it shrinks); it
      // quietens as it gets smaller, and stays softly behind the helmet.
      const fm = massFraction(moon, y)
      // It comes in late and slowly: the last star's blast rings out into silence first.
      const mo = glow * during(p, CH.moon + 0.008, ends.moon, 0.03) * (1 - 0.5 * smoothstep(CH.you, CH.you + 0.01, p))
      play(moonVoice, db(-11) * mo * fm ** 0.25)

      // You: the chord loses its notes one by one as the body shrinks, and
      // the breathing slows, thins and stops before the last note does.
      const fh = massFraction(human, y)
      const you = glow * during(p, CH.you - 0.003, ends.human, 0.014)
      glide(ctx, youVoice.level.gain, db(-11) * you, 0.15)
      youVoice.oscs.forEach((o, i) => {
        const fade = i === 0 ? 1 : smoothstep(0.08 + 0.3 * (3 - i), 0.25 + 0.3 * (3 - i), fh)
        glide(ctx, o.gain.gain, o.w * fade, 0.3)
      })
      glide(ctx, breath.gain, db(-15) * you * smoothstep(0.1, 0.4, fh), 0.3)
      glide(ctx, cycle.playbackRate, 0.55 + 0.55 * fh, 0.5)

      // Evaporation hiss for whatever we are watching: `tone` is how bright
      // it starts, `grit` how much crackle of particles rides on it.
      let shrink = 0
      let tone = 1400
      let grit = 0.6
      let level = 1
      if (p < ends.blackHole && p >= CH.blackHole) shrink = 1 - fb
      else if (p < ends.neutronStar && p >= CH.neutronStar) {
        // A fast, bright wind.
        shrink = 1 - fn
        tone = 2200
        grit = 1.1
      } else if (p < ends.whiteDwarf && p >= CH.whiteDwarf) {
        // A slow mist.
        shrink = wdUnstable
        tone = 900
        grit = 0.35
      } else if (p < ends.moon && p >= CH.moon) {
        // Dust.
        shrink = 1 - fm
        tone = 420
        grit = 0.2
        level = 0.7
      } else if (p < ends.human && p >= CH.you) {
        shrink = 1 - fh
        tone = 420
        grit = 0.12
        level = 0.3
      } else if (p >= CH.glow && p < CH.blackHole) shrink = 0.1
      const watching = Math.max(bh, ns, wd, mo, you)
      glide(ctx, hiss.gain, (db(-36) + db(-24) * shrink) * watching * level, 0.1)
      thermal.pitch(tone * (1 + 3.7 * shrink), 0.2)
      glide(ctx, particleLevel.gain, grit * shrink, 0.2)
      glide(ctx, particles.density, 0.3 + 2.5 * shrink * Math.min(grit * 1.6, 1.4), 0.2)

      // Dark matter: one long breath out, as the halo empties from the middle.
      const left = p >= CH.halo - 0.01 ? massLeft(logYearsAt(p)) : 0
      const breathing = smoothstep(CH.halo - 0.005, CH.halo + 0.04, p) * (1 - smoothstep(CH.nothing - 0.012, CH.nothing - 0.002, p))
      glide(ctx, exhale.gain, db(-16) * breathing * left ** 0.5, 0.25)
      breathOut.pitch(70 + 450 * left, 0.4)
      play(deep, db(-15) * breathing * left ** 0.7, 1, 150 + 400 * left)
      // Loudest while the front is half way through.
      glide(ctx, front.gain, db(-28) * breathing * 4 * left * (1 - left), 0.3)
      glide(ctx, frontCrackle.density, 0.25 + 0.5 * (1 - left), 0.3)

      const hushed = [ends.blackHole, ends.neutronStar, ends.whiteDwarf].some((end) => p >= end - HUSH && p < end)
      glide(ctx, mix.gain, hushed ? 0.03 : 1, hushed ? 0.1 : 0.01)

      // Each end. The compact objects flash (Falcke+ 2025): a blast, then a
      // small bright chime ringing out into nothing.
      if (crossed(prev, p, ends.blackHole)) {
        impact(ctx, hits, { gain: 0.85, pitch: 36, decay: 4.5, noiseAmount: 0.45, brightness: 3200 })
        chime(1318.5, [1, 2.01, 3.03, 4.2], 4.5, db(-9))
      }
      quakes.forEach((at, i) => {
        if (!crossed(prev, p, at)) return
        creak(ctx, hits, { pitch: 190 + 60 * i, rate: 16 + 3 * i, seconds: 1.3 - 0.12 * i, gain: 0.16 + 0.03 * i })
        impact(ctx, hits, { gain: 0.16 + 0.03 * i, pitch: 110, decay: 0.7, noiseAmount: 0.8, brightness: 5000 })
      })
      if (crossed(prev, p, ends.neutronStar)) {
        impact(ctx, hits, { gain: 0.7, pitch: 55, decay: 3, noiseAmount: 0.7, brightness: 5200 })
        chime(1174.66, [1, 2.0, 2.98, 4.1], 5, db(-9))
      }
      fractures.forEach((at, i) => {
        if (!crossed(prev, p, at)) return
        creak(ctx, hits, { pitch: 520 + 170 * i, rate: 22 + 4 * i, seconds: 0.8, gain: 0.1 + 0.03 * i })
        impact(ctx, hits, { gain: 0.1 + 0.03 * i, pitch: 160, decay: 0.45, noiseAmount: 0.9, brightness: 7000 })
      })
      // The last star anywhere: the largest blast, and a long ring into silence.
      if (crossed(prev, p, ends.whiteDwarf)) {
        impact(ctx, hits, { gain: 1, pitch: 30, decay: 5, noiseAmount: 0.5, brightness: 2400 })
        chime(880, [1, 1.5, 2.0, 3.0, 4.18], 7, db(-7))
        chime(440, [1, 2.0], 6, db(-12))
      }
      // The Moon and the helmet never explode: they thin out, with one soft note.
      if (crossed(prev, p, ends.moon)) chime(392, [1, 2.0, 3.0], 6, db(-13), 1.6)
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
