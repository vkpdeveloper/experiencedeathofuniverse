import { crossed, db, glide, noise, oscillator, reverb } from '../../engine/audio/synth'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { clamp, keyframes, lerp, smoothstep } from '../../engine/mapping'
import { sessionSeed } from '../../engine/route'
import { chanceEnded, EDGE_IN, END_YEARS, FREEZE, GONE, yearsAt, yearsPerSecond } from './model'
import { FOAM_RADIUS, foamVisibility, makeBubbles } from './Multiverse'

// A warm, slowly breathing chord for the living galaxy, with a soft tick for
// every day that passes, turning into a rushing wind as the film speeds up.
// A sour glass shimmer for the bubble universes, one note per bubble as it
// forms, and a falling hiss as the cutoff comes down. As the odds climb to
// 50% a low tritone grows under the chord and its major third sinks to minor.
// At the freeze everything stops in the same instant, reverb tail included:
// silence. The edge brings back only one faint, flat tone, which ends when
// the edge reaches the viewer.

const level = (points: [number, number][]) => {
  const curve = keyframes(points)
  return (p: number) => db(curve(p))
}

const padLevel = level([[0, -70], [0.012, -15], [0.1, -15], [0.25, -16], [0.29, -24], [0.46, -25], [0.5, -20], [0.6, -18], [FREEZE, -15]])
const padCutoff = keyframes([[0, 1400], [0.1, 2200], [0.26, 2200], [0.3, 900], [0.47, 700], [0.52, 1100], [FREEZE, 1300]])
const cutoffLevel = level([[0.355, -80], [0.37, -27], [0.445, -24], [0.47, -36], [0.5, -80]])
const cutoffFreq = keyframes([[0.36, 2600], [0.445, 320]])
const lateDread = level([[0.55, -80], [0.62, -40], [FREEZE, -30]])
const edgeLevel = level([[EDGE_IN, -60], [EDGE_IN + 0.03, -42], [GONE, -33]])

/** Chance time has ended, as 0..1 of the way to even odds. */
const odds = (p: number) => clamp(chanceEnded(yearsAt(p) / 1e9) / 0.5)
/** log10 of film speed in years per second (one day per second is -2.56). */
const rateLog = (p: number) => Math.log10(Math.max(yearsPerSecond(p), 1e-3))
/** Film days since the start (or before the end), small enough to stay exact. */
const filmDays = (p: number) => (p > 0.5 ? yearsAt(p) - END_YEARS : yearsAt(p)) * 365.25

export const sound: SoundtrackFactory = (ctx, out) => {
  const sources: (OscillatorNode | AudioBufferSourceNode)[] = []
  const keep = <T extends OscillatorNode | AudioBufferSourceNode>(s: T) => {
    sources.push(s)
    return s
  }

  // Everything alive plays through `life`, reverb included, so cutting it
  // leaves no tail at all.
  const life = ctx.createGain()
  life.connect(out)
  const bus = ctx.createGain()
  bus.gain.value = db(1.5)
  bus.connect(life)
  const space = reverb(ctx, 5, 2.6)
  const wet = ctx.createGain()
  wet.gain.value = 0.5
  space.connect(wet).connect(bus)
  const layer = (dry: number) => {
    const g = ctx.createGain()
    g.gain.value = 0
    const d = ctx.createGain()
    d.gain.value = dry
    g.connect(d).connect(bus)
    g.connect(space)
    return g
  }
  const lfo = (hz: number, depth: number, target: AudioParam) => {
    const o = keep(oscillator(ctx, 'sine', hz))
    const g = ctx.createGain()
    g.gain.value = depth
    o.connect(g).connect(target)
  }

  // ---- the living galaxy: D major add9, gently beating and breathing
  const padFilter = ctx.createBiquadFilter()
  padFilter.type = 'lowpass'
  padFilter.Q.value = 0.8
  lfo(0.07, 260, padFilter.frequency)
  // A slow swell in the chord, like breathing (around a gain of 1).
  const breath = ctx.createGain()
  lfo(0.11, 0.18, breath.gain)
  const pad = layer(0.85)
  padFilter.connect(breath).connect(pad)
  const chord = [73.42, 110, 146.83, 185, 220, 329.63]
  const thirds: OscillatorNode[] = []
  chord.forEach((f, i) => {
    const g = ctx.createGain()
    g.gain.value = i < 2 ? 0.2 : 0.16
    g.connect(padFilter)
    for (const cents of [-5, 5]) {
      const osc = keep(oscillator(ctx, i < 2 ? 'sawtooth' : 'triangle', f, cents + i))
      osc.connect(g)
      if (i === 3) thirds.push(osc)
    }
  })

  // ---- time rushing past: noise whose pitch follows the film speed
  const wind = layer(0.8)
  const windNoise = keep(noise(ctx, 'pink'))
  const windBand = ctx.createBiquadFilter()
  windBand.type = 'bandpass'
  windBand.Q.value = 1.1
  const whistle = ctx.createBiquadFilter()
  whistle.type = 'bandpass'
  whistle.Q.value = 7
  const whistleGain = ctx.createGain()
  whistleGain.gain.value = 1.6
  windNoise.connect(windBand).connect(wind)
  windNoise.connect(whistle).connect(whistleGain).connect(wind)

  // ---- the bubble foam: a sour, fluttering glass cluster
  const shimmer = layer(0.3)
  const flutter = ctx.createGain()
  flutter.gain.value = 0.7
  flutter.connect(shimmer)
  lfo(4.1, 0.18, flutter.gain)
  lfo(6.7, 0.14, flutter.gain)
  for (const f of [1174.66, 1244.51, 1661.22, 1760]) {
    for (const off of [-2.5, 2.5]) keep(oscillator(ctx, 'sine', f + off)).connect(flutter)
  }

  // ---- the cutoff coming down: a falling resonant hiss
  const cutoff = layer(0.7)
  const cutNoise = keep(noise(ctx, 'white'))
  const cutBand = ctx.createBiquadFilter()
  cutBand.type = 'bandpass'
  cutBand.Q.value = 9
  cutNoise.connect(cutBand).connect(cutoff)

  // ---- unease: a low tritone (D against G#) that grows with the odds
  const unease = layer(0.9)
  const uneaseFilter = ctx.createBiquadFilter()
  uneaseFilter.type = 'lowpass'
  uneaseFilter.frequency.value = 240
  uneaseFilter.connect(unease)
  for (const [f, type] of [[36.71, 'sawtooth'], [51.91, 'sawtooth'], [73.42, 'sine']] as const) {
    keep(oscillator(ctx, type, f, 3)).connect(uneaseFilter)
  }
  lfo(0.23, 90, uneaseFilter.frequency)

  // ---- the last stretch: a thin high minor ninth, barely there
  const dread = layer(0.5)
  for (const f of [1244.51, 1248.9]) keep(oscillator(ctx, 'sine', f)).connect(dread)

  // ---- after the end: one flat tone, no reverb, no movement
  const edgeGate = ctx.createGain()
  edgeGate.gain.value = 0
  edgeGate.connect(out)
  const edge = ctx.createGain()
  edge.gain.value = 0
  edge.connect(edgeGate)
  keep(oscillator(ctx, 'sine', 110)).connect(edge)
  const edgeOctave = ctx.createGain()
  edgeOctave.gain.value = 0.25
  keep(oscillator(ctx, 'sine', 220)).connect(edgeOctave).connect(edge)

  /** A soft wooden tick for one passing day. */
  const tick = (gain: number) => {
    const t = ctx.currentTime
    const env = ctx.createGain()
    env.gain.setValueAtTime(0, t)
    env.gain.linearRampToValueAtTime(gain, t + 0.004)
    env.gain.exponentialRampToValueAtTime(1e-4, t + 0.5)
    const dry = ctx.createGain()
    dry.gain.value = 0.8
    env.connect(dry).connect(bus)
    env.connect(space)
    for (const [f, g] of [[784, 1], [1568 * 1.004, 0.25], [196, 0.6]]) {
      const osc = ctx.createOscillator()
      osc.frequency.value = f
      const og = ctx.createGain()
      og.gain.value = g
      osc.connect(og).connect(env)
      osc.start(t)
      osc.stop(t + 0.55)
      osc.onended = () => env.disconnect()
    }
  }

  /** A glass note for a bubble universe forming: bigger bubbles ring lower. */
  const plink = (radius: number, pan: number) => {
    const t = ctx.currentTime
    const env = ctx.createGain()
    env.gain.setValueAtTime(0, t)
    env.gain.linearRampToValueAtTime(db(-20), t + 0.01)
    env.gain.exponentialRampToValueAtTime(1e-4, t + 2.6)
    const panner = ctx.createStereoPanner()
    panner.pan.value = pan
    const dry = ctx.createGain()
    dry.gain.value = 0.35
    env.connect(panner)
    panner.connect(dry).connect(bus)
    panner.connect(space)
    const f = 900 * (2e5 / radius) ** 0.35
    for (const [ratio, g] of [[1, 1], [2.76, 0.35], [5.4, 0.12]]) {
      const osc = ctx.createOscillator()
      osc.frequency.value = f * ratio
      const og = ctx.createGain()
      og.gain.value = g
      osc.connect(og).connect(env)
      osc.start(t)
      osc.stop(t + 2.7)
      osc.onended = () => panner.disconnect()
    }
  }

  const bubbles = makeBubbles(sessionSeed).filter((b) => b.birth > 0 && foamVisibility(b.birth) > 0.2)

  /** Jump a gain to a value in the same instant (a few ms, just enough not to click). */
  const snap = (param: AudioParam, value: number, seconds = 0.003) => {
    const t = ctx.currentTime
    param.cancelScheduledValues(t)
    param.setValueAtTime(param.value, t)
    param.linearRampToValueAtTime(value, t + seconds)
  }

  let prev = 0
  let alive = true
  let edgeOn = false
  return {
    update: (p, playing) => {
      const nowAlive = p < FREEZE
      if (nowAlive !== alive) {
        alive = nowAlive
        snap(life.gain, alive ? 1 : 0, alive ? 0.08 : 0.003)
      }
      const nowEdge = p >= EDGE_IN && p < GONE
      if (nowEdge !== edgeOn) {
        edgeOn = nowEdge
        snap(edgeGate.gain, edgeOn ? 1 : 0, edgeOn ? 1.5 : 0.003)
      }

      if (alive) {
        const u = odds(p)
        glide(ctx, pad.gain, padLevel(p), 0.4)
        glide(ctx, padFilter.frequency, padCutoff(p) * lerp(1, 0.7, u), 0.4)
        // The chord's major third sinks to minor as the odds near even.
        for (const osc of thirds) glide(ctx, osc.frequency, lerp(185, 174.61, smoothstep(0.55, 1, u)), 1)

        const r = rateLog(p)
        const rush = smoothstep(-1.8, 1.5, r)
        glide(ctx, wind.gain, rush * db(-17) * (1 - 0.6 * foamVisibility(p)), 0.3)
        const windHz = 160 * 14 ** clamp((r + 2.56) / 10.9)
        glide(ctx, windBand.frequency, windHz, 0.3)
        glide(ctx, whistle.frequency, windHz * 1.5, 0.3)

        glide(ctx, shimmer.gain, foamVisibility(p) * db(-19), 0.4)
        glide(ctx, cutoff.gain, cutoffLevel(p), 0.3)
        glide(ctx, cutBand.frequency, cutoffFreq(p), 0.3)
        // The tritone grows with the odds, then keeps growing to the very end.
        const late = smoothstep(0.585, FREEZE, p)
        glide(ctx, unease.gain, u ** 1.5 * db(lerp(-23, -17, late)), 0.5)
        glide(ctx, dread.gain, lateDread(p), 0.5)

        if (playing && p - prev < 0.02 && p > prev) {
          // One tick per film day, while they are still countable.
          const perSecond = yearsPerSecond(p) * 365.25
          if (perSecond < 6 && Math.floor(filmDays(p)) !== Math.floor(filmDays(prev))) {
            tick(db(-15) * (1 - smoothstep(2, 6, perSecond)))
          }
          for (const b of bubbles) {
            if (crossed(prev, p, b.birth)) plink(b.radius, clamp(b.center[0] / FOAM_RADIUS, -0.8, 0.8))
          }
        }
      }

      if (edgeOn) glide(ctx, edge.gain, edgeLevel(p), 0.5)
      prev = p
    },
    stop: () => {
      for (const s of sources) s.stop()
    },
  }
}
