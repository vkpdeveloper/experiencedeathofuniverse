import { crossed, db, filter, gain, glide, noiseBuffer, oscillator, reverb, type Stoppable, wander } from '../../engine/audio/synth'
import { flyby, impact, resonance, rumble, wind } from '../../engine/audio/textures'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { clamp, inverseKeyframes, keyframes, lerp, smoothstep } from '../../engine/mapping'
import { sessionSeed } from '../../engine/route'
import { blackHoleEtas, lastStarDeaths, localGroupFor, sparkEtas } from './localGroup'
import {
  at,
  centralBlackHole,
  CENTRAL_BH_MASS,
  clockPoints,
  DURATION,
  etaAt,
  FLASH_PROGRESS,
  HORIZON_MPC,
  LAST_STAR_ETA,
  log10ScaleFactor,
  secondsSinceFlash,
  SHELL_SECONDS,
  yearsAt,
} from './model'

// A slow fade that follows the light on screen, with three silences.
//
// A warm major chord of resonating air while the galaxies shine, under the
// thin high voices of the galaxies beyond. Andromeda sweeps through us as a
// vast, slow rush over a churning rumble. Then the far voices slide down in
// pitch, one after another, as their light redshifts away, and are gone. The
// chord loses its upper notes as the bright stars die, and its third sinks to
// minor. The last few stars each ring once as they go; the very last holds one
// pure note, which brightens with it and stops dead. Silence.
//
// Out of the silence, cold wind: dead stars rushing past as the galaxy
// dissolves, then rising chirps cut short as the rest spiral into the central
// black hole. Matter decays as a counter's clicks, swelling and thinning to a
// last click. Silence. A lonely low tone for the black holes, a struck glass
// note for each one that pops, and the thermal hiss of the last one climbing
// as it heats. Silence, the flash, and its light sliding down in pitch as it
// redshifts away, over a cold hum that fades to nothing.

const F = FLASH_PROGRESS
const FLASH_SECONDS = F * DURATION

/** A level curve in dB against seconds of the film. */
const level = (points: [number, number][]) => {
  const curve = keyframes(points)
  return (p: number) => db(curve(p * DURATION))
}

const lowLevel = level([[0, -40], [1.5, -17], [24, -17], [36, -19], [45, -23], [50, -31], [53.5, -70]])
const highLevel = level([[0, -40], [1.5, -19], [24, -19], [36, -23], [43, -33], [47.5, -70]])
const padCutoff = keyframes([[0, 2600], [24, 2000], [36, 1300], [45, 800], [52, 350]])
const shimmerLevel = level([[0, -32], [14, -32], [18, -27], [23, -32], [36, -39], [44, -80]])
const rumbleLevel = level([[7, -70], [11, -30], [14, -19], [17, -27], [20, -20], [23, -28], [27, -70]])
const choirLevel = level([[0, -50], [3, -33], [24, -31], [35, -31], [36, -80]])
const windLevel = level([[58.3, -80], [61, -27], [64, -19], [67, -22], [72, -25], [76, -29], [81, -42], [82.2, -80]])
const windFreq = keyframes([[58, 800], [64, 1150], [68, 520], [80, 240]])
const coldLevel = level([[59, -80], [63, -27], [74, -25], [80, -34], [82.2, -80]])
const lonelyLevel = level([[83, -80], [85.5, -29], [FLASH_SECONDS - 0.7, -23], [FLASH_SECONDS - 0.35, -90]])
const redshiftLevel = level([[FLASH_SECONDS, -90], [FLASH_SECONDS + 0.2, -24], [FLASH_SECONDS + 4, -31], [FLASH_SECONDS + SHELL_SECONDS, -70]])
const humLevel = level([[FLASH_SECONDS, -90], [FLASH_SECONDS + 1, -37], [108, -39], [113, -90]])
/**
 * The three silences are total: reverb tails and ringing notes are cut too, so
 * black on screen is nothing in the ears. Sound creeps back after the first
 * two, slowly enough that the old tails have died, and returns exactly on the
 * flash.
 */
const hush = keyframes([
  [56.55, 1], [56.8, 0], [58.2, 0], [59.4, 0.15], [61, 1],
  [82.2, 1], [82.45, 0], [83, 0], [84.6, 1],
  [FLASH_SECONDS - 0.4, 1], [FLASH_SECONDS - 0.15, 0], [FLASH_SECONDS - 0.01, 0], [FLASH_SECONDS, 1],
])
/** Proton decays heard per second: they swell as matter goes and thin out to a last click. */
const decayRate = keyframes([[75.3, 0], [77, 7], [78.6, 45], [80, 60], [80.8, 14], [81.4, 3], [81.9, 0.8], [82, 0]])

const progressAtEta = inverseKeyframes(clockPoints)

/** The galaxies beyond, near to far (comoving Mpc), each a thin voice. */
const CHOIR = [
  { mpc: 12, hz: 587.33 },
  { mpc: 35, hz: 880 },
  { mpc: 110, hz: 698.46 },
  { mpc: 350, hz: 1174.66 },
  { mpc: 1100, hz: 1046.5 },
]

/** Moments in the film (seconds) when a dead star rushes past, and when one spirals in. */
const FLUNG = [61.9, 63.1, 64.0, 64.9, 65.9]
const SWALLOWED = [68.7, 69.6, 70.4, 71.1, 71.7, 72.2, 72.7, 73.1]

export const sound: SoundtrackFactory = (ctx, out) => {
  const sources: Stoppable[] = []
  const keep = <T extends Stoppable>(s: T) => {
    sources.push(s)
    return s
  }

  // Everything plays through one trim, so the whole mix can be set at once.
  const trim = ctx.createGain()
  const TRIM = db(4)
  trim.gain.value = TRIM
  trim.connect(out)
  const bus = ctx.createGain()
  bus.connect(trim)
  const space = reverb(ctx, 7, 2.5)
  const wet = ctx.createGain()
  wet.gain.value = 0.55
  space.connect(wet).connect(trim)
  const send = (node: AudioNode, dry = 1) => {
    if (dry > 0) {
      const g = ctx.createGain()
      g.gain.value = dry
      node.connect(g).connect(bus)
    }
    node.connect(space)
  }

  const layer = (input: AudioNode, dry = 1) => {
    const g = ctx.createGain()
    g.gain.value = 0
    input.connect(g)
    send(g, dry)
    return g
  }

  // ---- the warm chord of a living galaxy (D major, its F# sinks to F), sung
  // by air over a faint pure core. Its upper notes are the bright stars, which
  // die first; the low ones are the red dwarfs, which last.
  const padFilter = filter(ctx, 'lowpass', 2600, 0.7)
  padFilter.connect(bus)
  padFilter.connect(space)
  const LOW = [73.42, 110, 146.83]
  const HIGH = [185, 220, 329.63]
  const lowAir = keep(resonance(ctx, LOW, { q: 55, tilt: -1.5, rate: 0.15 }))
  lowAir.out.gain.value = 0.8
  const low = gain(ctx)
  lowAir.out.connect(low).connect(padFilter)
  LOW.forEach((f, i) => {
    keep(oscillator(ctx, 'sine', f, (i % 2 ? 1 : -1) * 4)).connect(gain(ctx, 0.12)).connect(low)
  })
  const highAir = keep(resonance(ctx, HIGH, { q: 55, tilt: -1.5, rate: 0.15 }))
  highAir.out.gain.value = 0.8
  const high = gain(ctx)
  highAir.out.connect(high).connect(padFilter)
  const third = keep(oscillator(ctx, 'sine', HIGH[0]))
  third.connect(gain(ctx, 0.08)).connect(high)
  keep(wander(ctx, padFilter.frequency, 300, 0.12))

  // ---- starlight: high glass-like resonances, each twinkling on its own
  const starlight = keep(resonance(ctx, [1318.5, 1760, 2637], { q: 140, tilt: -2, drift: 0.9, rate: 0.5 }))
  starlight.out.gain.value = 1.6
  const shimmer = layer(starlight.out, 0.4)

  // ---- the galaxies beyond: each voice falls in pitch as its light is
  // stretched (1 + z = 1 + a x distance / horizon), and fades as it reddens
  const choir = CHOIR.map(({ mpc, hz }) => {
    const voice = keep(resonance(ctx, [hz], { q: 90, drift: 0.6, rate: 0.25 }))
    voice.out.gain.value = 1
    return { mpc, voice, level: layer(voice.out, 0.35) }
  })

  // ---- the collision: deep churning rumble of two galaxies merging
  const churn = keep(rumble(ctx, 140))
  churn.out.gain.value = 1
  const rumbleLayer = layer(churn.out, 1)

  // ---- the last star: one pure note, alone
  const lastNote = keep(oscillator(ctx, 'sine', 392))
  const lastLevel = layer(lastNote, 0.7)
  const lastDies = progressAtEta(LAST_STAR_ETA)

  // ---- the dead galaxy: cold wind and a thin beating drone of air
  const cold = keep(wind(ctx, 900, { whistle: 0.7, gusts: 0.8 }))
  cold.out.gain.value = 1
  const windLayer = layer(cold.out, 0.7)
  const drone = keep(resonance(ctx, [110, 110.35, 164.6], { q: 110, tilt: -3, drift: 0.3 }))
  drone.out.gain.value = 1.4
  const coldLayer = layer(drone.out, 0.6)

  // ---- black holes: one lonely tone that rises as the last hole heats up,
  // over its thermal glow (Hawking radiation is heat: a hiss whose pitch
  // follows the temperature)
  const lonelyTone = gain(ctx, 1)
  const lonely = layer(lonelyTone, 0.8)
  const lonelyA = keep(oscillator(ctx, 'sine', 55))
  lonelyA.connect(lonelyTone)
  const glow = keep(wind(ctx, 110, { whistle: 1.2, gusts: 0.3 }))
  glow.out.gain.value = 0.9
  glow.out.connect(lonelyTone)

  // ---- after the last flash: the light redshifting away, then a cold hum
  const redshiftTone = keep(oscillator(ctx, 'sine', 2000))
  const redshift = layer(redshiftTone, 0.5)
  const humAir = keep(resonance(ctx, [41.2, 61.7, 82.4], { q: 120, tilt: -4, drift: 0.2, rate: 0.08 }))
  humAir.out.gain.value = 1.2
  const hum = layer(humAir.out, 1)
  keep(oscillator(ctx, 'sine', 41.2)).connect(gain(ctx, 0.3)).connect(humAir.out)

  // One-shots that follow single things on screen.
  const cloud = localGroupFor(sessionSeed)
  const pops = blackHoleEtas(cloud).map(progressAtEta)
  const sparks = sparkEtas(cloud).map(progressAtEta)
  // The very last star has its own note; the few before it each ring once.
  const farewells = lastStarDeaths(cloud, 10).slice(0, -1).map(progressAtEta)
  const glass = [880, 1046.5, 1174.7, 1318.5, 1568, 1760]
  const embers = [1975.5, 2349.3, 2637, 3136, 3520]

  /** A struck note: the tick of the strike, then a few partials ringing down. */
  const ping = (frequency: number, loudness: number, seconds = 3.5, tick = 0.6) => {
    const t = ctx.currentTime
    const env = ctx.createGain()
    env.gain.setValueAtTime(0, t)
    env.gain.linearRampToValueAtTime(loudness, t + 0.005)
    env.gain.exponentialRampToValueAtTime(1e-4, t + seconds)
    send(env, 0.6)
    const strike = ctx.createBufferSource()
    strike.buffer = noiseBuffer(ctx, 'white')
    const strikeEnv = gain(ctx)
    strikeEnv.gain.setValueAtTime(tick, t)
    strikeEnv.gain.exponentialRampToValueAtTime(1e-4, t + 0.025)
    strike.connect(filter(ctx, 'highpass', 4000)).connect(strikeEnv).connect(env)
    strike.start(t, Math.random() * 5)
    strike.stop(t + 0.03)
    for (const [ratio, amount] of [[1, 1], [2.76, 0.3], [5.4, 0.12]]) {
      const osc = ctx.createOscillator()
      osc.frequency.value = frequency * ratio
      osc.connect(gain(ctx, amount)).connect(env)
      osc.start(t)
      osc.stop(t + seconds + 0.1)
      if (ratio === 1) osc.onended = () => env.disconnect()
    }
  }

  /**
   * A star spiralling into the central black hole, as its gravitational waves
   * would sound: pitch and loudness climb ever faster (f ~ (time left)^-3/8),
   * then stop dead when it crosses the horizon.
   */
  const chirp = (loudness: number, seconds: number, pan: number) => {
    const t = ctx.currentTime
    const n = 64
    const pitch = new Float32Array(n)
    const loud = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const left = 1 - (0.985 * i) / (n - 1)
      pitch[i] = 62 * left ** -0.375
      loud[i] = loudness * Math.min(1, i / 5) * left ** -0.25 * 0.07
    }
    const osc = ctx.createOscillator()
    osc.frequency.setValueCurveAtTime(pitch, t, seconds)
    const overtone = ctx.createOscillator()
    overtone.frequency.setValueCurveAtTime(pitch.map((f) => f * 2), t, seconds)
    const env = gain(ctx)
    env.gain.setValueCurveAtTime(loud, t, seconds)
    // Chrome rejects automation that touches the end of a value curve, and it
    // rounds the curve to whole render blocks, so the cut starts a hair after.
    env.gain.setTargetAtTime(0, t + seconds + 0.02, 0.004)
    const panner = ctx.createStereoPanner()
    panner.pan.value = pan
    osc.connect(env)
    overtone.connect(gain(ctx, 0.3)).connect(env)
    env.connect(panner)
    send(panner, 0.8)
    for (const o of [osc, overtone]) {
      o.start(t)
      o.stop(t + seconds + 0.05)
    }
    osc.onended = () => panner.disconnect()
  }

  // Proton decay, as a radiation counter hears it: one dry click per decay.
  const clicks = gain(ctx, 1)
  send(clicks, 1)
  const click = (when: number) => {
    const src = ctx.createBufferSource()
    src.buffer = noiseBuffer(ctx, 'white')
    const env = gain(ctx)
    env.gain.setValueAtTime(0.07 + 0.1 * Math.random(), when)
    env.gain.exponentialRampToValueAtTime(1e-4, when + 0.014)
    src.connect(filter(ctx, 'bandpass', 2200 + 2600 * Math.random(), 1.4)).connect(env).connect(clicks)
    src.start(when, Math.random() * 5)
    src.stop(when + 0.02)
    src.onended = () => env.disconnect()
  }

  /** Fires `strike` for every moment in `moments` (ascending progress) that playback just crossed. */
  const follower = (moments: number[], gap: number, strike: (index: number) => void) => {
    let next = 0
    let last = -Infinity
    return (prev: number, p: number) => {
      if (p < prev || p - prev >= 0.02) next = moments.findIndex((x) => x > p)
      while (next >= 0 && next < moments.length && moments[next] <= p) {
        if (crossed(prev, p, moments[next]) && ctx.currentTime - last > gap) {
          last = ctx.currentTime
          strike(next)
        }
        next++
      }
    }
  }
  const followPops = follower(pops, 0.3, (i) => ping(glass[i % glass.length], 0.09))
  const followSparks = follower(sparks, 0.45, (i) => ping(embers[i % embers.length], 0.016, 1.4, 0.2))
  const followFarewells = follower(farewells, 0.2, (i) => ping([523.25, 440, 392, 349.23][i % 4], 0.07, 1.8, 0.15))

  let prev = 0
  let clock = ctx.currentTime

  return {
    update(p) {
      const eta = etaAt(p)
      const seconds = p * DURATION
      const now = ctx.currentTime
      const elapsed = clamp(now - clock, 0, 0.1)
      clock = now
      const forward = p > prev && p - prev < 0.02

      glide(ctx, trim.gain, TRIM * hush(seconds), 0.02)
      glide(ctx, low.gain, lowLevel(p), 0.4)
      glide(ctx, high.gain, highLevel(p), 0.4)
      glide(ctx, padFilter.frequency, padCutoff(seconds), 0.4)
      // The chord's third falls a semitone as the stars die: major becomes minor.
      const thirdHz = lerp(185, 174.61, smoothstep(at(33), at(43), p))
      glide(ctx, third.frequency, thirdHz, 0.4)
      highAir.pitch(0, thirdHz, 0.4)
      glide(ctx, shimmer.gain, shimmerLevel(p), 0.4)
      // Starlight sinks in pitch as the blue stars go and the galaxy reddens.
      starlight.tune(-700 * smoothstep(at(24), at(44), p), 0.4)
      glide(ctx, rumbleLayer.gain, rumbleLevel(p), 0.4)

      const stretch = 10 ** Math.min(log10ScaleFactor(Math.min(yearsAt(p), 1e13)), 12)
      for (const { mpc, voice, level: voiceLevel } of choir) {
        const z1 = 1 + (stretch * mpc) / HORIZON_MPC
        voice.tune(-1200 * Math.log2(Math.min(z1, 64)), 0.3)
        glide(ctx, voiceLevel.gain, choirLevel(p) * z1 ** -0.9 * (1 - smoothstep(20, 60, z1)), 0.3)
      }

      // The last star: its note brightens with it over its final moments, then stops.
      const lastGlow = smoothstep(lastDies - at(1.75), lastDies - at(1.3), p)
      const lastSurge = smoothstep(lastDies - at(0.55), lastDies, p) ** 2
      glide(ctx, lastNote.frequency, 392 * (1 + 0.335 * lastSurge), 0.05)
      glide(ctx, lastLevel.gain, p < lastDies ? db(-27 + 7 * lastSurge) * lastGlow : 0, p < lastDies ? 0.15 : 0.03)

      glide(ctx, windLayer.gain, windLevel(p), 0.4)
      cold.pitch(windFreq(seconds), 0.4)
      glide(ctx, coldLayer.gain, coldLevel(p), 0.4)

      // The central hole's Hawking temperature runs away at the very end
      // (T ~ 1/M); the tone climbs with it, then cuts to silence before the flash.
      const { mass } = centralBlackHole(eta)
      const climb = clamp(1 + secondsSinceFlash(p) / 3) ** 3
      const heat = Math.min((CENTRAL_BH_MASS / Math.max(mass, 1)) ** 0.5, 16) * (1 + 2 * climb)
      const drift = smoothstep(at(83), at(100), p)
      glide(ctx, lonelyA.frequency, 55 * (1 + 0.5 * drift) * heat, 0.15)
      glow.pitch(220 * (1 + 0.5 * drift) * heat, 0.15)
      glide(ctx, lonely.gain, p < F ? lonelyLevel(p) * (1 + 1.2 * climb) : 0, 0.08)

      // The final shell of light: its colour, and this tone, redshift together.
      const age = Math.max(secondsSinceFlash(p), 0) / SHELL_SECONDS
      glide(ctx, redshiftTone.frequency, 2000 / (1 + 30 * age), 0.2)
      glide(ctx, redshift.gain, p < F ? 0 : redshiftLevel(p), 0.1)
      glide(ctx, hum.gain, p < F ? 0 : humLevel(p), 0.6)

      // One-shots, only while watching forward.
      if (crossed(prev, p, at(9.4))) {
        // Andromeda sweeping through: a vast, slow rush across the whole sky.
        flyby(ctx, bus, { gain: 0.35, seconds: 9, pitch: 260, speed: 0.12, q: 1.2 })
      }
      if (crossed(prev, p, at(13.8))) {
        // First pass of Andromeda through the Milky Way.
        impact(ctx, bus, { gain: 0.35, pitch: 32, decay: 7, noiseAmount: 0.6, brightness: 500 })
      }
      if (crossed(prev, p, at(20))) {
        // They fall back together for good.
        impact(ctx, bus, { gain: 0.22, pitch: 27, decay: 8, noiseAmount: 0.4, brightness: 320 })
      }
      followFarewells(prev, p)
      followSparks(prev, p)
      FLUNG.forEach((moment, i) => {
        if (!crossed(prev, p, at(moment))) return
        const side = i % 2 ? 1 : -1
        flyby(ctx, bus, { gain: 0.13 + 0.03 * i, seconds: 3.2, pitch: 420 - 40 * i, speed: 0.3, pan: side, q: 1.6 })
      })
      SWALLOWED.forEach((moment, i) => {
        if (crossed(prev, p, at(moment))) chirp(0.5 + 0.06 * i, 1.5 - 0.07 * i, (i % 2 ? 1 : -1) * 0.6)
      })
      if (forward) {
        const due = decayRate(seconds) * elapsed
        const count = Math.floor(due + Math.random())
        for (let i = 0; i < count; i++) click(now + Math.random() * elapsed)
      }
      followPops(prev, p)
      if (crossed(prev, p, F)) {
        impact(ctx, bus, { gain: 0.4, pitch: 28, decay: 9, noiseAmount: 1, brightness: 7000 })
        ping(659.25, 0.3)
        ping(987.77, 0.18)
      }
      prev = p
    },
    stop() {
      for (const s of sources) s.stop()
    },
  }
}
