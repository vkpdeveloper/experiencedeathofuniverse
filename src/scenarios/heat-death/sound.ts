import { crossed, db, filter, gain, glide, noiseBuffer, oscillator, reverb, type Stoppable, wander } from '../../engine/audio/synth'
import { flyby, impact, resonance, rumble, wind } from '../../engine/audio/textures'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { inverseKeyframes, keyframes, lerp, smoothstep } from '../../engine/mapping'
import { sessionSeed } from '../../engine/route'
import { blackHoleEtas, localGroupFor } from './localGroup'
import { centralBlackHole, CENTRAL_BH_MASS, clockPoints, etaAt, FLASH_PROGRESS } from './model'

// A slow, mournful fade that follows the light on screen. A warm major chord
// of resonating air while the galaxies shine; its third sinks to minor as the
// stars die. Andromeda sweeps through us as a vast, slow rush over a deep
// churning rumble. Cold wind while the dead stars drift apart; a lonely tone
// for the black holes, over the thermal hiss of their Hawking glow, which
// rises in pitch as they heat up; a struck glass note for each one that pops;
// silence, the final flash, and the last light sliding down in pitch as it
// redshifts away. Then a cold, still hum.

const F = FLASH_PROGRESS
const level = (points: [number, number][]) => {
  const curve = keyframes(points)
  return (p: number) => db(curve(p))
}

// Levels in dB against progress. Each layer hands over to the next.
const padLevel = level([[0, -40], [0.015, -17], [0.2, -17], [0.34, -19], [0.45, -22], [0.53, -30], [0.6, -70]])
const padCutoff = keyframes([[0, 2600], [0.2, 2000], [0.34, 1300], [0.45, 800], [0.55, 350], [0.6, 200]])
const shimmerLevel = level([[0, -32], [0.2, -34], [0.34, -38], [0.44, -36], [0.5, -42], [0.55, -80]])
const rumbleLevel = level([[0.06, -70], [0.11, -26], [0.16, -18], [0.2, -24], [0.27, -70]])
const windLevel = level([[0.45, -70], [0.52, -19], [0.66, -18], [0.74, -21], [0.79, -70]])
const windFreq = keyframes([[0.45, 1300], [0.62, 600], [0.75, 260]])
const coldLevel = level([[0.46, -80], [0.55, -23], [0.75, -24], [0.8, -40], [0.84, -80]])
const lonelyLevel = level([[0.73, -80], [0.78, -28], [F - 0.006, -24], [F - 0.003, -90]])
const redshiftLevel = level([[F, -90], [F + 0.002, -24], [0.96, -30], [0.985, -60]])
const humLevel = level([[F, -90], [F + 0.01, -38], [0.985, -38], [1, -44]])

const progressAtEta = inverseKeyframes(clockPoints)

export const sound: SoundtrackFactory = (ctx, out) => {
  const sources: Stoppable[] = []
  const keep = <T extends Stoppable>(s: T) => {
    sources.push(s)
    return s
  }

  // Everything plays through one trim, so the whole mix can be set at once.
  const trim = ctx.createGain()
  trim.gain.value = db(4)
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

  // ---- the warm chord of a living galaxy (D major, its F# sinks to F),
  // sung by air over a faint pure core, its brightness slowly breathing
  const padFilter = filter(ctx, 'lowpass', 2600, 0.7)
  const pad = layer(padFilter, 0.8)
  const CHORD = [73.42, 110, 146.83, 185, 220, 329.63]
  const THIRD = 3
  const chord = keep(resonance(ctx, CHORD, { q: 55, tilt: -1.5, rate: 0.15 }))
  chord.out.gain.value = 0.8
  chord.out.connect(padFilter)
  CHORD.slice(0, 3).forEach((f, i) => {
    keep(oscillator(ctx, 'sine', f, (i % 2 ? 1 : -1) * 4)).connect(gain(ctx, 0.12)).connect(padFilter)
  })
  const third = keep(oscillator(ctx, 'sine', CHORD[THIRD]))
  third.connect(gain(ctx, 0.08)).connect(padFilter)
  keep(wander(ctx, padFilter.frequency, 300, 0.12))

  // ---- starlight: high glass-like resonances, each twinkling on its own
  const starlight = keep(resonance(ctx, [1318.5, 1760, 2637], { q: 140, tilt: -2, drift: 0.9, rate: 0.5 }))
  starlight.out.gain.value = 1.6
  const shimmer = layer(starlight.out, 0.4)

  // ---- the collision: deep churning rumble of two galaxies merging
  const churn = keep(rumble(ctx, 140))
  churn.out.gain.value = 1
  const rumbleLayer = layer(churn.out, 1)

  // ---- the dead galaxy: cold wind and a thin beating drone of air
  const cold = keep(wind(ctx, 1300, { whistle: 0.7, gusts: 0.8 }))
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

  // Each stellar black hole's final flash, at the progress where the scene shows it.
  const pops = blackHoleEtas(localGroupFor(sessionSeed)).map(progressAtEta)
  const glass = [880, 1046.5, 1174.7, 1318.5, 1568, 1760]
  let lastPop = -Infinity
  let popIndex = 0

  const ping = (frequency: number, loudness: number) => {
    const t = ctx.currentTime
    const env = ctx.createGain()
    env.gain.setValueAtTime(0, t)
    env.gain.linearRampToValueAtTime(loudness, t + 0.005)
    env.gain.exponentialRampToValueAtTime(1e-4, t + 3.5)
    send(env, 0.6)
    // The tick of the strike, then glass partials.
    const strike = ctx.createBufferSource()
    strike.buffer = noiseBuffer(ctx, 'white')
    const strikeEnv = gain(ctx)
    strikeEnv.gain.setValueAtTime(0.6, t)
    strikeEnv.gain.exponentialRampToValueAtTime(1e-4, t + 0.025)
    strike.connect(filter(ctx, 'highpass', 4000)).connect(strikeEnv).connect(env)
    strike.start(t, Math.random() * 5)
    strike.stop(t + 0.03)
    for (const [ratio, amount] of [[1, 1], [2.76, 0.3], [5.4, 0.12]]) {
      const osc = ctx.createOscillator()
      osc.frequency.value = frequency * ratio
      osc.connect(gain(ctx, amount)).connect(env)
      osc.start(t)
      osc.stop(t + 3.6)
      if (ratio === 1) osc.onended = () => env.disconnect()
    }
  }

  let prev = 0

  return {
    update(p) {
      const eta = etaAt(p)
      glide(ctx, pad.gain, padLevel(p), 0.4)
      glide(ctx, padFilter.frequency, padCutoff(p), 0.4)
      // The chord's third falls a semitone as the stars die: major becomes minor.
      const thirdHz = lerp(185, 174.61, smoothstep(0.34, 0.5, p))
      glide(ctx, third.frequency, thirdHz, 0.4)
      chord.pitch(THIRD, thirdHz, 0.4)
      glide(ctx, shimmer.gain, shimmerLevel(p), 0.4)
      glide(ctx, rumbleLayer.gain, rumbleLevel(p), 0.4)
      glide(ctx, windLayer.gain, windLevel(p), 0.4)
      cold.pitch(windFreq(p), 0.4)
      glide(ctx, coldLayer.gain, coldLevel(p), 0.4)

      // The central hole's Hawking temperature runs away at the very end
      // (T ~ 1/M); the tone climbs with it, then cuts to silence before the flash.
      const { mass } = centralBlackHole(eta)
      const heat = Math.min((CENTRAL_BH_MASS / Math.max(mass, 1)) ** 0.5, 16)
      const drift = smoothstep(0.75, 0.92, p)
      glide(ctx, lonelyA.frequency, 55 * (1 + 0.5 * drift) * heat, 0.15)
      glow.pitch(220 * (1 + 0.5 * drift) * heat, 0.15)
      glide(ctx, lonely.gain, p < F ? lonelyLevel(p) : 0, 0.08)

      // The final shell of light: its colour, and this tone, redshift together.
      const age = Math.max(p - F, 0) / 0.063
      glide(ctx, redshiftTone.frequency, 2000 / (1 + 30 * age), 0.2)
      glide(ctx, redshift.gain, p < F ? 0 : redshiftLevel(p), 0.1)
      glide(ctx, hum.gain, p < F ? 0 : humLevel(p), 0.6)

      // One-shots, only while watching forward.
      if (crossed(prev, p, 0.112)) {
        // Andromeda sweeping through: a vast, slow rush across the whole sky.
        flyby(ctx, bus, { gain: 0.35, seconds: 9, pitch: 260, speed: 0.12, q: 1.2 })
      }
      if (crossed(prev, p, 0.139)) {
        // First pass of Andromeda through the Milky Way.
        impact(ctx, bus, { gain: 0.35, pitch: 32, decay: 7, noiseAmount: 0.6, brightness: 500 })
      }
      if (p < prev || p - prev >= 0.02) popIndex = pops.findIndex((x) => x > p)
      while (popIndex >= 0 && popIndex < pops.length && pops[popIndex] <= p) {
        if (crossed(prev, p, pops[popIndex]) && ctx.currentTime - lastPop > 0.3) {
          lastPop = ctx.currentTime
          ping(glass[popIndex % glass.length], 0.09)
        }
        popIndex++
      }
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
