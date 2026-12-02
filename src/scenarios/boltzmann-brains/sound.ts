import { crossed, db, filter, gain, glide, noise, oscillator, reverb, type Stoppable, wander } from '../../engine/audio/synth'
import { crackle, impact, recording, resonance, rumble, wind } from '../../engine/audio/textures'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { keyframes, smoothstep } from '../../engine/mapping'
import { createRng, deriveSeed } from '../../engine/random'
import { sessionSeed } from '../../engine/route'
import { blackHoleFlashes, FORMED, otherBrains, pairTimes } from './clouds'
import { BRAIN, falter, P, RECUR, STAR } from './physics'

// Existential and eerie. Today's sky is a warm open chord of resonating air
// with, far off, children playing: life on a planet. It cools, sinks and fades
// with the stars; glass notes as the last black holes pop; then an almost
// silent void, a low hum and dark air with the faint, endless crackle of the
// thermal bath, every fluctuation a fragile glassy flicker.
//
// The brain clicks together out of sparks, then sings: a small choir (voices
// through a vocal tract) on a cluster that doesn't sit right, trembling at
// the 10 Hz of a resting brain over the 40 Hz hum of a thinking one. When it
// remembers, the cluster resolves into the opening chord and the opening
// sound comes back whole, children and all. It falters twice. Then everything
// stops in one frame: no tail, no echo, digital silence. The dark that
// follows only ticks.
//
// The others each sing one rising note that is cut off; there are more and
// more. A whole star roars and crackles as it ignites. The recurrence is a
// slow rising rush of wind that lands exactly on the opening sound: every
// layer's level, pitch and filter is a function of progress, equal at
// progress 0 and from P.home on. Near the end it falters the same way.
//
// Recording: public/sounds/boltzmann-brains-playground.mp3, 18 s from "city
// playground boxhagenerplatz berlin" by foongaz (freesound.org/s/209901),
// CC0, via Wikimedia Commons. Filtered to 320-5200 Hz and levelled.

const level = (points: [number, number][]) => {
  const curve = keyframes(points)
  return (p: number) => db(curve(p))
}
const H = P.horizon
const R = RECUR.start
const HOME = P.home
const B = BRAIN
const CUT = BRAIN.cut
/** Just after the cut: a second keyframe here makes a level drop at once. */
const AFTER = CUT + 0.0005

// The opening sky: full at the start, in the brain's memory, and from HOME on.
const skyLevel = level([[0, -12], [0.08, -12], [0.14, -17], [H - 0.01, -32], [H + 0.02, -80], [B.recall, -80], [B.vivid, -13], [CUT, -12], [AFTER, -80], [R, -80], [R + 0.05, -30], [0.9, -17], [HOME, -12]])
const skyCutoff = keyframes([[0, 2400], [0.08, 2200], [0.15, 900], [H, 260], [B.recall - 0.001, 260], [B.recall, 1100], [B.vivid, 2400], [CUT, 2400], [AFTER, 260], [R, 260], [0.9, 1500], [HOME, 2400]])
// The chord sinks a little as the galaxy cools, and climbs back with the recurrence.
const skyDetune = keyframes([[0, 0], [0.08, 0], [H, -60], [B.recall - 0.01, -60], [B.recall, 0], [CUT, 0], [CUT + 0.01, -60], [R, -60], [HOME, 0]])
const shimmerLevel = level([[0, -25], [0.08, -26], [0.13, -38], [0.16, -80], [B.recall + 0.01, -80], [B.vivid, -25], [CUT, -25], [AFTER, -80], [R + 0.04, -80], [0.91, -29], [HOME, -25]])
// Children playing, far away: under today's sky, and so in the memory of it.
const lifeLevel = level([[0, -16], [0.045, -16], [0.085, -80], [B.vivid - 0.016, -80], [B.vivid + 0.004, -11], [CUT, -11], [AFTER, -80], [0.905, -80], [HOME, -16]])
// The void: a low hum and a breath of dark air, never quite silence. It gives
// way to the memory, and comes back slowly after the cut.
const voidLevel = level([[0.13, -80], [H - 0.01, -23], [B.recall, -23], [B.vivid - 0.01, -70], [CUT, -80], [CUT + 0.016, -80], [P.outnumber + 0.012, -25], [0.66, -24], [R + 0.02, -26], [0.9, -80]])
const bathGap = keyframes([[B.recall, 1], [B.vivid - 0.01, 0], [CUT + 0.014, 0], [CUT + 0.02, 1]])

// The brain. Sparks click into place faster and faster; later, its dust ticks apart.
const sparkLevel = level([[B.start, -80], [B.start + 0.012, -32], [B.formed - 0.006, -21], [B.formed + 0.004, -80], [CUT + 0.016, -80], [CUT + 0.03, -31], [B.end, -35], [B.end + 0.025, -80]])
const sparkRate = keyframes([[B.start, 0.4], [B.formed - 0.004, 2.6], [B.formed, 0.2], [B.end, 0.12]])
const sparkTone = keyframes([[B.start, 3800], [B.formed, 6000], [CUT, 900]])
// Air: matter rushing in, then its breath; after the cut, a cold draught.
const breathLevel = level([[B.start - 0.005, -80], [B.start + 0.015, -25], [B.formed - 0.006, -19], [B.formed + 0.012, -28], [B.recall, -29], [B.vivid, -80], [CUT + 0.018, -80], [CUT + 0.032, -35], [B.end, -37], [B.end + 0.03, -80]])
const breathPitch = keyframes([[B.start, 700], [B.formed, 2600], [CUT, 2600], [AFTER, 520], [B.end, 260]])
// Remembering, the brain's own voice sinks under what it remembers.
const choirLevel = level([[B.formed - 0.014, -80], [B.formed - 0.004, -30], [B.formed + 0.01, -18], [B.recall, -15], [B.vivid, -20], [CUT, -25], [AFTER, -80]])
// The vowel opens as it thinks ("oo" to "ah").
const formant1 = keyframes([[B.start, 320], [B.formed, 460], [B.recall, 640], [B.vivid, 740]])
const formant2 = keyframes([[B.start, 800], [B.formed, 930], [B.recall, 1090], [B.vivid, 1180]])
const gammaLevel = level([[B.formed - 0.01, -80], [B.formed + 0.012, -29], [B.recall, -27], [B.vivid, -36], [CUT, -40], [AFTER, -80]])

// All the others, too many to hear apart: a sea of breath on the same chord.
const crowdLevel = level([[P.outnumber + 0.005, -80], [P.outnumber + 0.07, -22], [P.star - 0.03, -18], [P.star + 0.004, -80]])
// A whole star: a deep warm tone that swells as it ignites.
const starLevel = level([[STAR.start, -80], [STAR.lit - 0.012, -28], [STAR.lit + 0.006, -14], [STAR.fade, -15], [STAR.end, -80]])
const starCutoff = keyframes([[STAR.start, 150], [STAR.lit + 0.006, 900], [STAR.fade, 700], [STAR.end, 150]])
// The recurrence swell: rising air that hands over to the sky at HOME.
const swellLevel = level([[R - 0.006, -80], [R + 0.015, -22], [0.9, -16], [HOME - 0.008, -13], [HOME + 0.006, -80]])
const swellFreq = keyframes([[R, 180], [0.9, 1200], [HOME, 3200]])

// The thinking melody: a few notes, one per stretch of thought (A minor, unresolved).
const THOUGHT = [440, 523.25, 493.88, 659.25, 587.33, 523.25, 493.88]
const thoughtAt = (p: number) => {
  const k = (p - B.formed) / (B.recall - B.formed)
  if (k < 0 || k >= 1) return 440
  return THOUGHT[Math.floor(k * THOUGHT.length)]
}

/** Everything dry: shut during a falter, and dead for 1.7 s from the cut. */
function dryGate(p: number) {
  if (p >= CUT && p < CUT + 0.014) return 0
  if (p >= CUT + 0.014 && p < CUT + 0.03) return (p - CUT - 0.014) / 0.016
  return 1 - falter(p)
}
/** The hall's echo stays shut longer, until what was ringing in it at the cut has died. */
function wetGate(p: number) {
  if (p >= CUT && p < CUT + 0.032) return 0
  if (p >= CUT + 0.032 && p < CUT + 0.06) return (p - CUT - 0.032) / 0.028
  return 1 - falter(p)
}

const VOICE_NOTES = [220, 246.94, 277.18, 329.63, 440, 493.88, 554.37]

export const sound: SoundtrackFactory = (ctx, out) => {
  const sources: Stoppable[] = []
  const keep = <T extends Stoppable>(s: T) => {
    sources.push(s)
    return s
  }

  const dry = gain(ctx, 1)
  dry.connect(out)
  const bus = gain(ctx, 1)
  bus.connect(dry)
  const space = reverb(ctx, 8, 2.2)
  const wet = gain(ctx, 0.6)
  space.connect(wet).connect(out)
  const send = (node: AudioNode, level = 1) => {
    node.connect(gain(ctx, level)).connect(bus)
    node.connect(space)
  }
  const layer = (input: AudioNode, dryLevel = 1) => {
    const g = gain(ctx)
    input.connect(g)
    send(g, dryLevel)
    return g
  }

  // ---- the opening sky: A add9, sung by air, soft and wide, over a pure root
  const skyFilter = filter(ctx, 'lowpass', 2400, 0.6)
  const sky = layer(skyFilter, 0.8)
  const skyAir = keep(resonance(ctx, [110, 164.81, 246.94, 277.18, 329.63], { q: 60, tilt: -1.5, rate: 0.12 }))
  skyAir.out.gain.value = 0.75
  skyAir.out.connect(skyFilter)
  const skyRoot = keep(oscillator(ctx, 'sine', 110))
  skyRoot.connect(gain(ctx, 0.15)).connect(skyFilter)
  keep(wander(ctx, skyFilter.frequency, 180, 0.08))

  const starlight = keep(resonance(ctx, [1318.5, 1760, 2489], { q: 160, tilt: -1.5, drift: 1, rate: 0.4 }))
  starlight.out.gain.value = 2
  const shimmer = layer(starlight.out, 0.4)

  const playground = keep(recording(ctx, 'sounds/boltzmann-brains-playground.mp3'))
  playground.out.gain.value = 1
  const far = filter(ctx, 'lowpass', 3200, 0.5)
  playground.out.connect(far)
  const life = layer(far, 0.5)

  // ---- the void: a beating low hum of air over a pure root, and dark air
  const voidSum = gain(ctx, 1)
  const hum = layer(voidSum, 1)
  const humAir = keep(resonance(ctx, [55, 110, 110.4, 164.8], { q: 100, tilt: -3, drift: 0.3, rate: 0.1 }))
  humAir.out.gain.value = 1
  humAir.out.connect(voidSum)
  keep(oscillator(ctx, 'sine', 55)).connect(gain(ctx, 0.3)).connect(voidSum)
  const darkAir = keep(wind(ctx, 420, { whistle: 0.3, gusts: 0.6 }))
  darkAir.out.gain.value = 0.8
  darkAir.out.connect(voidSum)
  // The thermal bath: a faint, endless crackle.
  const bath = keep(crackle(ctx, 4000))
  bath.out.gain.value = 1
  const bathLevel = layer(bath.out, 0.8)
  glide(ctx, bath.density, 0.35, 0.01)

  // ---- the brain: sparks, breath, and a detuned vocal cluster through two formants
  const sparks = keep(crackle(ctx, 4000))
  sparks.out.gain.value = 1
  const sparkLayer = layer(sparks.out, 0.9)
  const breath = keep(wind(ctx, 700, { whistle: 0.5, gusts: 1 }))
  breath.out.gain.value = 1
  const breathLayer = layer(breath.out, 0.4)

  const mouth = () => {
    const input = gain(ctx, 1)
    const a = filter(ctx, 'bandpass', 700, 6)
    const b = filter(ctx, 'bandpass', 1150, 8)
    const sum = gain(ctx, 6)
    input.connect(a).connect(sum)
    input.connect(b).connect(sum)
    return { input, a, b, sum }
  }
  const choirMouth = mouth()
  // Alpha rhythm: a resting brain's own 8-12 Hz, as a tremble in the voice.
  const tremble = gain(ctx, 1)
  const alpha = keep(oscillator(ctx, 'sine', 10))
  alpha.connect(gain(ctx, 0.22)).connect(tremble.gain)
  keep(wander(ctx, alpha.frequency, 2, 0.5))
  choirMouth.sum.connect(tremble)
  const choir = layer(tremble, 0.5)
  const choirVoices = [220, 261.63, 277.18, 329.63, 440].map((f, i) => {
    const osc = keep(oscillator(ctx, 'sawtooth', f, (i - 2) * 7))
    // Each voice wavers at its own rate.
    const vibrato = keep(oscillator(ctx, 'sine', 4.2 + i * 0.6))
    vibrato.connect(gain(ctx, 9)).connect(osc.detune)
    osc.connect(gain(ctx, 0.2)).connect(choirMouth.input)
    return osc
  })
  // Gamma: the 40 Hz of a brain binding a thought together.
  const gamma = gain(ctx)
  keep(oscillator(ctx, 'sine', 40)).connect(gamma)
  keep(oscillator(ctx, 'sine', 80)).connect(gain(ctx, 0.35)).connect(gamma)
  gamma.connect(bus)

  // ---- the others: one voice each, left, middle or right, through shared mouths
  const others = otherBrains(sessionSeed).map((brain, i) => {
    const side = Math.max(-1, Math.min(1, brain.position[0] / 0.12))
    const osc = keep(oscillator(ctx, 'sawtooth', VOICE_NOTES[i % VOICE_NOTES.length] * (i % 3 === 2 ? 2 : 1), (brain.life[2] - 0.5) * 30))
    const g = gain(ctx)
    return { brain, osc, g, side, loudness: 0.11 / (1 + brain.position.reduce((sum, v) => sum + v * v, 0) ** 0.5 / 0.08) }
  })
  for (const x of [-0.8, 0, 0.8]) {
    const m = mouth()
    for (const o of others) if (Math.abs(o.side - x) <= 0.4) o.osc.connect(o.g).connect(m.input)
    const panner = ctx.createStereoPanner()
    panner.pan.value = x
    m.sum.connect(panner)
    send(panner, 0.5)
  }
  const sea = keep(resonance(ctx, VOICE_NOTES, { q: 90, tilt: -2, drift: 0.9, rate: 0.9 }))
  sea.out.gain.value = 1
  const seaMouth = filter(ctx, 'bandpass', 760, 0.8)
  sea.out.connect(seaMouth)
  const going = keep(crackle(ctx, 1700))
  going.out.gain.value = 0.5
  going.out.connect(seaMouth)
  const crowd = layer(seaMouth, 0.5)

  // ---- a whole star: a deep warm fifth of air over a churning, crackling roar
  const starFilter = filter(ctx, 'lowpass', 150, 0.8)
  const star = layer(starFilter, 1)
  const starAir = keep(resonance(ctx, [73.42, 110, 146.83], { q: 45, tilt: -2, drift: 0.5 }))
  starAir.out.gain.value = 0.6
  starAir.out.connect(starFilter)
  keep(oscillator(ctx, 'sine', 73.42)).connect(gain(ctx, 0.3)).connect(starFilter)
  const starRoar = keep(rumble(ctx, 900))
  starRoar.out.gain.value = 0.35
  starRoar.out.connect(starFilter)
  const starFire = keep(crackle(ctx, 1500))
  starFire.out.gain.value = 0.15
  starFire.out.connect(starFilter)

  // ---- the recurrence swell: a rising rush of wind over a faint fifth
  const swellTone = gain(ctx, 1)
  const rush = keep(wind(ctx, 180, { whistle: 1, gusts: 0.5 }))
  rush.out.gain.value = 0.8
  rush.out.connect(swellTone)
  for (const f of [220, 330]) keep(oscillator(ctx, 'sine', f)).connect(gain(ctx, 0.12)).connect(swellTone)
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
  const glass = (frequency: number, loudness: number, decay = 2.5, x = 0) => {
    const t = ctx.currentTime
    const env = gain(ctx)
    env.gain.setValueAtTime(0, t)
    env.gain.linearRampToValueAtTime(loudness, t + 0.004)
    env.gain.exponentialRampToValueAtTime(1e-4, t + decay)
    const panner = pan(env, x)
    for (const [ratio, amount] of [[1, 1], [2.76, 0.35], [5.4, 0.15], [8.9, 0.06]]) {
      const osc = ctx.createOscillator()
      osc.frequency.value = frequency * ratio
      osc.connect(gain(ctx, amount)).connect(env)
      osc.start(t)
      osc.stop(t + decay + 0.05)
      if (ratio === 1) osc.onended = () => panner.disconnect()
    }
  }

  /** A pair annihilating: a few milliseconds of bright filtered noise. */
  const snap = (loudness: number, frequency: number, x: number) => {
    const t = ctx.currentTime
    const src = noise(ctx, 'white')
    const env = gain(ctx)
    env.gain.setValueAtTime(loudness, t)
    env.gain.exponentialRampToValueAtTime(1e-4, t + 0.03)
    src.connect(filter(ctx, 'bandpass', frequency, 1.5)).connect(env)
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
      snap(0.12, 5000, x)
    })
  }
  // Atoms, a molecule, water, a grain of dust: each a soft glass chord as it forms.
  const FORMED_NOTES = [1046.5, 1174.7, 880, 783.99, 659.25]
  FORMED.forEach((t, i) => {
    at(t, () => {
      glass(FORMED_NOTES[i], 0.06, 3.5, -0.3)
      glass(FORMED_NOTES[i] * 1.5, 0.035, 3.5, 0.3)
    })
  })
  // The last piece of the brain lands: one soft, deep beat, and it is awake.
  at(B.formed, () => impact(ctx, bus, { gain: 0.14, pitch: 38, decay: 3.5, noiseAmount: 0.15, brightness: 500 }))
  // The star ignites.
  at(STAR.lit, () => impact(ctx, bus, { gain: 0.22, pitch: 40, decay: 5, noiseAmount: 0.7, brightness: 900 }))
  events.sort((a, b) => a.at - b.at)

  let prev = 0
  let next = 0
  let dryWas = 1
  let wetWas = 0.6

  return {
    ready: playground.ready,
    update(p) {
      // Closing is instant, so a cut is a cut; opening is gentle.
      const dryNow = dryGate(p)
      glide(ctx, dry.gain, dryNow, dryNow < dryWas ? 0.012 : 0.08)
      dryWas = dryNow
      const wetNow = 0.6 * wetGate(p)
      glide(ctx, wet.gain, wetNow, wetNow < wetWas ? 0.012 : 0.08)
      wetWas = wetNow

      glide(ctx, sky.gain, skyLevel(p), 0.4)
      glide(ctx, skyFilter.frequency, skyCutoff(p), 0.4)
      const detune = skyDetune(p)
      skyAir.tune(detune, 0.4)
      glide(ctx, skyRoot.detune, detune, 0.4)
      glide(ctx, shimmer.gain, shimmerLevel(p), 0.4)
      glide(ctx, life.gain, lifeLevel(p), 0.4)
      glide(ctx, hum.gain, voidLevel(p), 0.5)
      // The thermal bath crackles all through the void.
      glide(ctx, bathLevel.gain, db(-30) * smoothstep(H - 0.005, H + 0.01, p) * (1 - smoothstep(0.83, 0.84, p)) * bathGap(p), 0.3)

      glide(ctx, sparkLayer.gain, sparkLevel(p), 0.2)
      glide(ctx, sparks.density, sparkRate(p), 0.2)
      glide(ctx, sparks.tone, sparkTone(p), 0.2)
      glide(ctx, breathLayer.gain, breathLevel(p), 0.3)
      breath.pitch(breathPitch(p), 0.3)
      glide(ctx, choir.gain, choirLevel(p), 0.3)
      glide(ctx, choirMouth.a.frequency, formant1(p), 0.3)
      glide(ctx, choirMouth.b.frequency, formant2(p), 0.3)
      glide(ctx, choirVoices[4].frequency, thoughtAt(p), 0.12)
      // Remembering, the one note that grated slides down into the opening chord.
      glide(ctx, choirVoices[1].frequency, p < B.recall ? 261.63 : 246.94, 1.6)
      glide(ctx, gamma.gain, gammaLevel(p), 0.3)

      // Each of the others swells as it remembers and stops dead at its own cut.
      for (const o of others) {
        const local = B.start + (p - o.brain.life[0]) * o.brain.life[1]
        const singing = local < CUT ? smoothstep(B.formed - 0.01, B.formed + 0.012, local) * (0.3 + 0.7 * smoothstep(B.recall, B.vivid, local)) : 0
        glide(ctx, o.g.gain, o.loudness * singing, singing > 0 ? 0.25 : 0.02)
      }
      glide(ctx, crowd.gain, crowdLevel(p), 0.4)
      glide(ctx, going.density, 0.3 + 2.2 * smoothstep(P.outnumber, P.star - 0.03, p), 0.4)

      glide(ctx, star.gain, starLevel(p), 0.3)
      glide(ctx, starFilter.frequency, starCutoff(p), 0.3)
      glide(ctx, swell.gain, swellLevel(p), 0.4)
      rush.pitch(swellFreq(p), 0.4)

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
