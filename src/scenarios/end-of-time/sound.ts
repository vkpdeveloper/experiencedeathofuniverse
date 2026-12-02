import { crossed, db, filter, gain, glide, noise, noiseBuffer, oscillator, reverb, type Stoppable, wander } from '../../engine/audio/synth'
import { resonance, rumble, wind } from '../../engine/audio/textures'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { clamp, keyframes, lerp, smoothstep } from '../../engine/mapping'
import { sessionSeed } from '../../engine/route'
import { chanceEnded, EDGE_IN, END_YEARS, FREEZE, GONE, yearsAt, yearsPerSecond } from './model'
import { FOAM_RADIUS, foamVisibility, makeBubbles } from './Multiverse'

// A warm, slowly breathing chord of resonating air for the living galaxy,
// with a soft wooden tick for every day that passes, turning into a rushing
// wind as the film speeds up. A sour singing-glass shimmer for the bubble
// universes, one struck glass note per bubble as it forms, and a falling hiss
// as the cutoff comes down. As the odds climb to 50% a low tritone and a
// ground rumble grow under the chord and its major third sinks to minor.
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
  const sources: Stoppable[] = []
  const keep = <T extends Stoppable>(s: T) => {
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
  /** Slow random drift on a param (real things don't move in sine waves). */
  const drift = (rate: number, depth: number, target: AudioParam) => keep(wander(ctx, target, depth, rate))

  // ---- the living galaxy: D major add9 sung by air, gently breathing,
  // with a faint pure core under the low notes
  const padFilter = filter(ctx, 'lowpass', 1400, 0.8)
  drift(0.15, 260, padFilter.frequency)
  // A slow swell in the chord, like breathing (around a gain of 1).
  const breath = gain(ctx, 1)
  drift(0.2, 0.2, breath.gain)
  const pad = layer(0.85)
  padFilter.connect(breath).connect(pad)
  const chord = [73.42, 110, 146.83, 185, 220, 329.63]
  const air = keep(resonance(ctx, chord, { q: 60, tilt: -1, rate: 0.16 }))
  air.out.gain.value = 0.6
  air.out.connect(padFilter)
  const thirds: OscillatorNode[] = []
  chord.forEach((f, i) => {
    const osc = keep(oscillator(ctx, i < 2 ? 'sine' : 'triangle', f, i % 2 ? 4 : -4))
    osc.connect(gain(ctx, i < 2 ? 0.16 : 0.05)).connect(padFilter)
    if (i === 3) thirds.push(osc)
  })
  const THIRD = 3

  // ---- time rushing past: wind whose pitch follows the film speed
  const rush = keep(wind(ctx, 160, { whistle: 1.4 }))
  rush.out.gain.value = 1
  const windLevel = layer(0.8)
  rush.out.connect(windLevel)

  // ---- the bubble foam: a sour, fluttering cluster of singing glass
  const shimmer = layer(0.3)
  const flutter = gain(ctx, 0.7)
  flutter.connect(shimmer)
  drift(5, 0.25, flutter.gain)
  const foam = keep(resonance(ctx, [1174.66, 1244.51, 1661.22, 1760], { q: 150, tilt: 0, drift: 0.7, rate: 0.6 }))
  foam.out.gain.value = 2.2
  foam.out.connect(flutter)

  // ---- the cutoff coming down: a falling resonant hiss
  const cutoff = layer(0.7)
  const cutNoise = keep(noise(ctx, 'white'))
  const cutBand = filter(ctx, 'bandpass', 2600, 9)
  drift(1.5, 200, cutBand.detune)
  cutNoise.connect(cutBand).connect(filter(ctx, 'bandpass', 2600, 2)).connect(gain(ctx, 1.4)).connect(cutoff)

  // ---- unease: a low tritone (D against G#) in resonating air over a
  // ground rumble, growing with the odds
  const unease = layer(0.9)
  const uneaseFilter = filter(ctx, 'lowpass', 240, 0.7)
  uneaseFilter.connect(unease)
  const tritone = keep(resonance(ctx, [36.71, 51.91, 73.42, 103.83], { q: 50, tilt: -3, drift: 0.5 }))
  tritone.out.gain.value = 1.4
  tritone.out.connect(uneaseFilter)
  const ground = keep(rumble(ctx, 110))
  ground.out.gain.value = 0.8
  ground.out.connect(uneaseFilter)
  drift(0.4, 90, uneaseFilter.frequency)

  // ---- the last stretch: a thin high minor ninth, glass barely sounding
  const dread = layer(0.5)
  const ninth = keep(resonance(ctx, [1244.51, 1248.9], { q: 220, tilt: 0, drift: 0.3 }))
  ninth.out.gain.value = 1.2
  ninth.out.connect(dread)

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

  /** A soft wooden tick for one passing day: a click ringing two wooden modes. */
  const tick = (gain: number) => {
    const t = ctx.currentTime
    const env = ctx.createGain()
    env.gain.value = gain
    const dry = ctx.createGain()
    dry.gain.value = 0.8
    env.connect(dry).connect(bus)
    env.connect(space)
    const click = ctx.createBufferSource()
    click.buffer = noiseBuffer(ctx, 'white')
    const strike = ctx.createGain()
    strike.gain.setValueAtTime(1, t)
    strike.gain.exponentialRampToValueAtTime(1e-4, t + 0.006)
    click.connect(strike)
    for (const [f, q, g] of [[820, 30, 9], [2180, 24, 4], [205, 12, 5]] as const) {
      const mode = ctx.createBiquadFilter()
      mode.type = 'bandpass'
      mode.frequency.value = f * (0.98 + 0.04 * Math.random())
      mode.Q.value = q
      const level = ctx.createGain()
      level.gain.value = g
      strike.connect(mode).connect(level).connect(env)
    }
    click.start(t, Math.random() * 5)
    click.stop(t + 0.3)
    click.onended = () => env.disconnect()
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
        const third = lerp(185, 174.61, smoothstep(0.55, 1, u))
        for (const osc of thirds) glide(ctx, osc.frequency, third, 1)
        air.pitch(THIRD, third, 1)

        const r = rateLog(p)
        const speed = smoothstep(-1.8, 1.5, r)
        glide(ctx, windLevel.gain, speed * db(-15) * (1 - 0.6 * foamVisibility(p)), 0.3)
        rush.pitch(160 * 14 ** clamp((r + 2.56) / 10.9))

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
