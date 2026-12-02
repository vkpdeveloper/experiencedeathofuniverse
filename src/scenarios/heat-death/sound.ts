import { crossed, db, glide, impact, noise, oscillator, reverb } from '../../engine/audio/synth'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { inverseKeyframes, keyframes, lerp, smoothstep } from '../../engine/mapping'
import { sessionSeed } from '../../engine/route'
import { blackHoleEtas, localGroupFor } from './localGroup'
import { centralBlackHole, CENTRAL_BH_MASS, clockPoints, etaAt, FLASH_PROGRESS } from './model'

// A slow, mournful fade that follows the light on screen. A warm major chord
// while the galaxies shine; its third sinks to minor as the stars die; cold
// wind while the dead stars drift apart; a lonely tone for the black holes,
// a glass note for each one that pops; silence, the final Hawking flash, and
// the last light sliding down in pitch as it redshifts away. Then a cold hum.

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
  const sources: (OscillatorNode | AudioBufferSourceNode)[] = []
  const keep = <T extends OscillatorNode | AudioBufferSourceNode>(s: T) => {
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

  // ---- the warm chord of a living galaxy (D major, its F# sinks to F)
  const padFilter = ctx.createBiquadFilter()
  padFilter.type = 'lowpass'
  padFilter.Q.value = 0.7
  const pad = layer(padFilter, 0.8)
  const chord = [73.42, 110, 146.83, 185, 220, 329.63].map((f, i) => {
    const osc = keep(oscillator(ctx, i < 2 ? 'sawtooth' : 'triangle', f, (i % 2 ? 1 : -1) * 6))
    const g = ctx.createGain()
    g.gain.value = i < 2 ? 0.22 : 0.35
    osc.connect(g).connect(padFilter)
    return osc
  })
  const third = chord[3]
  // Slow breathing of the filter so the chord never sits still.
  const breath = keep(oscillator(ctx, 'sine', 0.07))
  const breathDepth = ctx.createGain()
  breathDepth.gain.value = 250
  breath.connect(breathDepth).connect(padFilter.frequency)

  // ---- starlight: high, slowly beating sines
  const shimmerTone = ctx.createGain()
  const shimmer = layer(shimmerTone, 0.4)
  for (const [f, rate] of [[1318.5, 0.11], [1760, 0.17], [2637, 0.23]]) {
    const osc = keep(oscillator(ctx, 'sine', f, rate * 9))
    const am = ctx.createGain()
    am.gain.value = 0.5
    const lfo = keep(oscillator(ctx, 'sine', rate))
    const depth = ctx.createGain()
    depth.gain.value = 0.5
    lfo.connect(depth).connect(am.gain)
    osc.connect(am).connect(shimmerTone)
  }

  // ---- the collision: deep rumble of two galaxies churning
  const rumbleFilter = ctx.createBiquadFilter()
  rumbleFilter.type = 'lowpass'
  rumbleFilter.frequency.value = 140
  keep(noise(ctx, 'brown')).connect(rumbleFilter)
  const rumble = layer(rumbleFilter, 1)

  // ---- the dead galaxy: cold wind and a thin beating drone
  const windFilter = ctx.createBiquadFilter()
  windFilter.type = 'bandpass'
  windFilter.Q.value = 2.5
  keep(noise(ctx, 'pink')).connect(windFilter)
  const wind = layer(windFilter, 0.7)
  const coldTone = ctx.createGain()
  const cold = layer(coldTone, 0.6)
  for (const f of [110, 110.35, 164.6]) {
    const g = ctx.createGain()
    g.gain.value = f > 150 ? 0.25 : 0.5
    keep(oscillator(ctx, 'sine', f)).connect(g).connect(coldTone)
  }

  // ---- black holes: one lonely tone that rises as the last hole heats up
  const lonelyTone = ctx.createGain()
  const lonely = layer(lonelyTone, 0.8)
  const lonelyA = keep(oscillator(ctx, 'sine', 55))
  const lonelyB = keep(oscillator(ctx, 'triangle', 82.5, 4))
  const lonelyBGain = ctx.createGain()
  lonelyBGain.gain.value = 0.35
  lonelyA.connect(lonelyTone)
  lonelyB.connect(lonelyBGain).connect(lonelyTone)

  // ---- after the last flash: the light redshifting away, then a cold hum
  const redshiftTone = keep(oscillator(ctx, 'sine', 2000))
  const redshift = layer(redshiftTone, 0.5)
  const humTone = ctx.createGain()
  const hum = layer(humTone, 1)
  for (const f of [41.2, 61.7]) keep(oscillator(ctx, 'sine', f)).connect(humTone)

  // Each stellar black hole's final flash, at the progress where the scene shows it.
  const pops = blackHoleEtas(localGroupFor(sessionSeed)).map(progressAtEta)
  const glass = [880, 1046.5, 1174.7, 1318.5, 1568, 1760]
  let lastPop = -Infinity
  let popIndex = 0

  const ping = (frequency: number, gain: number) => {
    const t = ctx.currentTime
    const env = ctx.createGain()
    env.gain.setValueAtTime(0, t)
    env.gain.linearRampToValueAtTime(gain, t + 0.005)
    env.gain.exponentialRampToValueAtTime(1e-4, t + 3.5)
    send(env, 0.6)
    for (const [ratio, amount] of [[1, 1], [2.76, 0.3], [5.4, 0.12]]) {
      const osc = ctx.createOscillator()
      osc.frequency.value = frequency * ratio
      const g = ctx.createGain()
      g.gain.value = amount
      osc.connect(g).connect(env)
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
      glide(ctx, third.frequency, lerp(185, 174.61, smoothstep(0.34, 0.5, p)), 0.4)
      glide(ctx, shimmer.gain, shimmerLevel(p), 0.4)
      glide(ctx, rumble.gain, rumbleLevel(p), 0.4)
      glide(ctx, wind.gain, windLevel(p), 0.4)
      glide(ctx, windFilter.frequency, windFreq(p), 0.4)
      glide(ctx, cold.gain, coldLevel(p), 0.4)

      // The central hole's Hawking temperature runs away at the very end
      // (T ~ 1/M); the tone climbs with it, then cuts to silence before the flash.
      const { mass } = centralBlackHole(eta)
      const heat = Math.min((CENTRAL_BH_MASS / Math.max(mass, 1)) ** 0.5, 16)
      const drift = smoothstep(0.75, 0.92, p)
      glide(ctx, lonelyA.frequency, 55 * (1 + 0.5 * drift) * heat, 0.15)
      glide(ctx, lonelyB.frequency, 82.5 * (1 + 0.5 * drift) * heat, 0.15)
      glide(ctx, lonely.gain, p < F ? lonelyLevel(p) : 0, 0.08)

      // The final shell of light: its colour, and this tone, redshift together.
      const age = Math.max(p - F, 0) / 0.063
      glide(ctx, redshiftTone.frequency, 2000 / (1 + 30 * age), 0.2)
      glide(ctx, redshift.gain, p < F ? 0 : redshiftLevel(p), 0.1)
      glide(ctx, hum.gain, p < F ? 0 : humLevel(p), 0.6)

      // One-shots, only while watching forward.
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
