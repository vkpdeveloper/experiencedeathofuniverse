import { db, filter, gain, glide, oscillator, reverb, type Stoppable, wander } from '../../engine/audio/synth'
import { crackle, resonance, rumble, wind } from '../../engine/audio/textures'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { keyframes, lerp, smoothstep } from '../../engine/mapping'
import { P } from './model'

// The quietest ending. Each thing on screen has its own sound, each made of
// air resonating rather than electronic tones: the web of galaxies a slow
// minor chord, the hidden circles fragile singing glass, our galaxy a warmer
// chord, the Sun a churning, crackling roar, Earth a soft hum over the sea. The
// edge itself makes no sound (it releases no energy). When it reaches
// something, that thing's voices stop dead, as if muted mid-note. Inside:
// nothing at all. Then, from far away, a faint hollow tone.

/** Level curve in dB over progress; -70 and below is true silence. */
const level = (points: [number, number][]) => {
  const curve = keyframes(points)
  return (p: number) => {
    const d = curve(p)
    return d <= -70 ? 0 : db(d)
  }
}

/** 1 until progress `at`, then 0: a voice that the edge has reached. */
const until = (p: number, at: number) => (p < at ? 1 : 0)

// Moments the edge reaches things (progress), matched to the picture.
const EARTH_GONE = P.earthGone
const SUN_GONE = 0.829
const WEB_CUTS = [0.37, 0.405, 0.44, 0.48, 0.515, 0.55]
const HOME_CUTS = [0.59, 0.62, 0.645, 0.67, 0.695]

const webLevel = level([[0, -24], [0.012, -17], [0.07, -18], [0.095, -34], [0.12, -32], [0.27, -32], [0.31, -19], [0.56, -19]])
const webCutoff = keyframes([[0, 900], [0.06, 1500], [0.1, 300], [0.29, 400], [0.33, 1300], [0.56, 1000]])
const diveLevel = level([[P.fly, -70], [P.dive - 0.005, -30], [0.1, -20], [P.circle, -34], [P.circle + 0.012, -80]])
const diveFreq = keyframes([[P.dive - 0.01, 250], [0.106, 7000], [P.circle + 0.01, 9000]])
const circleLevel = level([[0.1, -70], [P.circle + 0.01, -18], [P.pinch, -17], [P.nucleate - 0.012, -26], [P.nucleate, -32], [P.edge + 0.008, -19], [0.282, -21], [0.3, -70]])
const suckLevel = level([[P.pinch + 0.01, -70], [P.nucleate - 0.02, -40], [P.nucleate - 0.001, -17]])
const suckCutoff = keyframes([[P.pinch + 0.01, 7000], [P.nucleate - 0.001, 180]])
const homeLevel = level([[0.548, -70], [0.566, -18], [0.69, -17], [0.72, -14], [0.735, -40]])
const sunLevel = level([[P.sun - 0.04, -50], [P.sun - 0.01, -23], [P.sunCross, -18], [SUN_GONE, -16]])
const earthLevel = level([[0.79, -70], [0.815, -30], [P.earth, -20], [EARTH_GONE, -18]])
const farLevel = level([[P.after + 0.004, -80], [P.after + 0.02, -21], [0.985, -22], [1, -28]])

export const sound: SoundtrackFactory = (ctx, out) => {
  const parts: Stoppable[] = []
  const keep = <T extends Stoppable>(part: T) => {
    parts.push(part)
    return part
  }

  const trim = gain(ctx, db(8))
  trim.connect(out)
  // A short, dark room, so a muted voice leaves only a brief ghost. It is
  // muted too once Earth is gone: inside there is nothing to echo.
  const space = reverb(ctx, 2.8, 3)
  const wet = gain(ctx, 0.35)
  space.connect(wet).connect(trim)

  /** A layer: input -> gain (its level) -> dry + reverb. */
  const layer = (input: AudioNode) => {
    const g = gain(ctx)
    input.connect(g)
    g.connect(trim)
    g.connect(space)
    return g
  }
  /**
   * One note of a chord, sung by air over a faint pure core, with its own
   * gain so the edge can cut it alone.
   */
  const voice = (frequency: number, amount: number, into: AudioNode, q = 60) => {
    const g = gain(ctx, amount)
    g.connect(into)
    const air = keep(resonance(ctx, [frequency], { q, rate: 0.15 + frequency / 4000 }))
    air.out.gain.value = 1
    air.out.connect(g)
    keep(oscillator(ctx, 'sine', frequency)).connect(gain(ctx, 0.25)).connect(g)
    return { gain: g, amount }
  }

  // ---- the cosmic web: D minor add 9, low and slow
  const webFilter = filter(ctx, 'lowpass', 900, 0.8)
  const web = layer(webFilter)
  const webVoices = [73.42, 110, 146.83, 174.61, 220, 329.63].map((f) => voice(f, 0.38, webFilter))
  keep(wander(ctx, webFilter.frequency, 220, 0.06))

  // ---- the dive: air rushing upward in pitch as the view plunges
  const rush = keep(wind(ctx, 250, { whistle: 0.6, gusts: 0.5 }))
  rush.out.gain.value = 0.8
  const dive = layer(rush.out)

  // ---- the hidden circles: fragile singing glass, each note drifting on its own
  const circleFreqs = [1567.98, 1760, 2349.32, 2637.02]
  const glass = keep(resonance(ctx, circleFreqs, { q: 220, tilt: 0, drift: 1, rate: 0.35 }))
  glass.out.gain.value = 0.6
  const circle = layer(glass.out)

  // ---- pinch-off: a soft breath drawn inward, cut off as the circle closes
  const breath = keep(wind(ctx, 3000, { whistle: 0.3, gusts: 0.3 }))
  breath.out.gain.value = 1.5
  const suck = layer(breath.out)

  // ---- our galaxy: warmer, major, closer
  const homeFilter = filter(ctx, 'lowpass', 1800)
  const home = layer(homeFilter)
  const homeVoices = [146.83, 185, 220, 293.66, 440].map((f) => voice(f, 0.6, homeFilter))
  keep(wander(ctx, homeFilter.frequency, 500, 0.09))

  // ---- the Sun: a low, churning roar of gas, crackling, over a deep resonance
  const sunFilter = filter(ctx, 'lowpass', 1350, 0.9)
  const sun = layer(sunFilter)
  const churn = keep(rumble(ctx, 260))
  churn.out.gain.value = 0.6
  churn.out.connect(sunFilter)
  const flare = keep(wind(ctx, 220, { whistle: 0.3, gusts: 1 }))
  flare.out.gain.value = 0.4
  flare.out.connect(sunFilter)
  const boil = keep(crackle(ctx, 900))
  boil.out.gain.value = 0.25
  boil.out.connect(sunFilter)
  const sunAir = keep(resonance(ctx, [55, 82.41, 110], { q: 40, tilt: -3, drift: 0.5 }))
  sunAir.out.gain.value = 0.6
  sunAir.out.connect(sunFilter)

  // ---- Earth: a soft dyad over the sound of the sea, waves rolling in
  const earthTone = gain(ctx, 1)
  const earth = layer(earthTone)
  voice(146.83, 0.6, earthTone)
  voice(220.5, 0.4, earthTone)
  const sea = keep(wind(ctx, 450, { whistle: 0, gusts: 1 }))
  sea.out.gain.value = 1.3
  sea.out.connect(earthTone)
  keep(wander(ctx, sea.out.gain, 0.6, 0.35))

  // ---- afterwards: hollow, airless, far away
  const farTone = gain(ctx, 1)
  const far = layer(farTone)
  const hollow = keep(resonance(ctx, [330, 495], { q: 12, tilt: -6, drift: 0.2, rate: 0.05 }))
  hollow.out.gain.value = 0.7
  hollow.out.connect(farTone)
  for (const [f, amount] of [[36.71, 0.5], [55.1, 0.25]] as const) {
    keep(oscillator(ctx, 'sine', f)).connect(gain(ctx, amount)).connect(farTone)
  }

  return {
    update(p) {
      glide(ctx, web.gain, webLevel(p), 0.4)
      glide(ctx, webFilter.frequency, webCutoff(p), 0.4)
      // Galaxies swallowed one after another: each takes a voice with it.
      webVoices.forEach((v, i) => glide(ctx, v.gain.gain, v.amount * (p < 0.2 ? 1 : until(p, WEB_CUTS[i])), 0.012))

      glide(ctx, dive.gain, diveLevel(p), 0.15)
      rush.pitch(diveFreq(p), 0.15)

      glide(ctx, circle.gain, circleLevel(p), 0.25)
      // The circles shrink as they pinch, so their notes rise a little.
      const squeeze = smoothstep(P.pinch, P.nucleate, p) * (p < P.edge ? 1 : 0)
      circleFreqs.forEach((f, i) => glass.pitch(i, f * lerp(1, 1.12, squeeze), 0.3))

      glide(ctx, suck.gain, p < P.nucleate ? suckLevel(p) : 0, p < P.nucleate ? 0.2 : 0.012)
      breath.pitch(suckCutoff(p) * 0.6, 0.2)

      glide(ctx, home.gain, homeLevel(p), 0.4)
      homeVoices.forEach((v, i) => glide(ctx, v.gain.gain, v.amount * (i < HOME_CUTS.length ? until(p, HOME_CUTS[i]) : 1), 0.012))

      // The Sun's roar narrows as it is cut away, then stops dead.
      const sunLeft = 1 - smoothstep(0.79, SUN_GONE, p)
      glide(ctx, sunFilter.frequency, 250 + 1100 * sunLeft, 0.2)
      glide(ctx, sun.gain, sunLevel(p) * until(p, SUN_GONE), p < SUN_GONE ? 0.3 : 0.012)

      glide(ctx, earth.gain, earthLevel(p) * until(p, EARTH_GONE), p < EARTH_GONE ? 0.3 : 0.012)
      glide(ctx, wet.gain, 0.35 * (p < EARTH_GONE || p > P.after + 0.01 ? 1 : 0), 0.012)

      glide(ctx, far.gain, p > P.after ? farLevel(p) : 0, 0.6)
    },
    stop() {
      for (const part of parts) part.stop()
    },
  }
}
