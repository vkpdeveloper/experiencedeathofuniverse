import { db, glide, noise, oscillator, reverb } from '../../engine/audio/synth'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { keyframes, lerp, smoothstep } from '../../engine/mapping'
import { P } from './model'

// The quietest ending. Each thing on screen has its own sound: the web of
// galaxies a slow minor chord, the hidden circles fragile high tones, our
// galaxy a warmer chord, the Sun a low roar, Earth a soft hum and sea. The
// edge itself makes no sound (it releases no energy). When it reaches
// something, that thing's voices stop dead, as if muted mid-note. Inside:
// nothing at all. Then, from far away, a faint hollow tone.

const level = (points: [number, number][]) => {
  const curve = keyframes(points)
  return (p: number) => db(curve(p))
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
  const sources: (OscillatorNode | AudioBufferSourceNode)[] = []
  const keep = <T extends OscillatorNode | AudioBufferSourceNode>(s: T) => {
    sources.push(s)
    return s
  }

  const trim = ctx.createGain()
  trim.gain.value = db(8)
  trim.connect(out)
  // A short, dark room, so a muted voice leaves only a brief ghost. It is
  // muted too once Earth is gone: inside there is nothing to echo.
  const space = reverb(ctx, 2.8, 3)
  const wet = ctx.createGain()
  wet.gain.value = 0.35
  space.connect(wet).connect(trim)

  /** A layer: input -> gain (its level) -> dry + reverb. */
  const layer = (input: AudioNode) => {
    const g = ctx.createGain()
    g.gain.value = 0
    input.connect(g)
    g.connect(trim)
    g.connect(space)
    return g
  }
  /** One voice of a chord with its own gain, so the edge can cut it alone. */
  const voice = (type: OscillatorType, frequency: number, amount: number, into: AudioNode, detune = 0) => {
    const g = ctx.createGain()
    g.gain.value = amount
    keep(oscillator(ctx, type, frequency, detune)).connect(g).connect(into)
    return { gain: g, amount }
  }
  /** A slow wobble added to a param, so nothing sits still. */
  const wobble = (param: AudioParam, rate: number, depth: number) => {
    const lfo = keep(oscillator(ctx, 'sine', rate))
    const g = ctx.createGain()
    g.gain.value = depth
    lfo.connect(g).connect(param)
  }

  // ---- the cosmic web: D minor add 9, low and slow
  const webFilter = ctx.createBiquadFilter()
  webFilter.type = 'lowpass'
  webFilter.Q.value = 0.8
  const web = layer(webFilter)
  const webVoices = [73.42, 110, 146.83, 174.61, 220, 329.63].map((f, i) =>
    voice(i < 2 ? 'sawtooth' : 'triangle', f, i < 2 ? 0.12 : 0.22, webFilter, (i % 2 ? 1 : -1) * 5),
  )
  wobble(webFilter.frequency, 0.06, 220)

  // ---- the dive: air rushing upward in pitch as the view plunges
  const diveFilter = ctx.createBiquadFilter()
  diveFilter.type = 'bandpass'
  diveFilter.Q.value = 1.6
  keep(noise(ctx, 'white')).connect(diveFilter)
  const dive = layer(diveFilter)

  // ---- the hidden circles: fragile high tones, each beating slowly against a twin
  const circleTone = ctx.createGain()
  const circle = layer(circleTone)
  const circleFreqs = [1567.98, 1760, 2349.32, 2637.02]
  const circleOscs = circleFreqs.map((f, i) => {
    const am = ctx.createGain()
    am.gain.value = 0.11
    wobble(am.gain, 0.13 + i * 0.07, 0.1)
    const pair = [keep(oscillator(ctx, 'sine', f)), keep(oscillator(ctx, 'sine', f, 3 + i))]
    for (const osc of pair) osc.connect(am)
    am.connect(circleTone)
    return pair
  })

  // ---- pinch-off: a soft breath drawn inward, cut off as the circle closes
  const suckFilter = ctx.createBiquadFilter()
  suckFilter.type = 'lowpass'
  suckFilter.Q.value = 2
  keep(noise(ctx, 'pink')).connect(suckFilter)
  const suck = layer(suckFilter)

  // ---- our galaxy: warmer, major, closer
  const homeFilter = ctx.createBiquadFilter()
  homeFilter.type = 'lowpass'
  homeFilter.frequency.value = 1800
  const home = layer(homeFilter)
  const homeVoices = [146.83, 185, 220, 293.66, 440].map((f, i) => voice('triangle', f, 0.24, homeFilter, (i % 2 ? 1 : -1) * 4))
  wobble(homeFilter.frequency, 0.09, 500)

  // ---- the Sun: a low roar of churning gas under two detuned saws
  const sunFilter = ctx.createBiquadFilter()
  sunFilter.type = 'lowpass'
  sunFilter.Q.value = 0.9
  const sun = layer(sunFilter)
  voice('sawtooth', 55, 0.2, sunFilter, -7)
  voice('sawtooth', 55, 0.2, sunFilter, 7)
  voice('triangle', 82.41, 0.3, sunFilter)
  const roarFilter = ctx.createBiquadFilter()
  roarFilter.type = 'bandpass'
  roarFilter.frequency.value = 220
  roarFilter.Q.value = 0.8
  const roarGain = ctx.createGain()
  roarGain.gain.value = 1.4
  keep(noise(ctx, 'brown')).connect(roarFilter).connect(roarGain).connect(sunFilter)
  wobble(roarGain.gain, 0.21, 0.5)

  // ---- Earth: a soft dyad over the sound of the sea
  const earthTone = ctx.createGain()
  const earth = layer(earthTone)
  voice('sine', 146.83, 0.35, earthTone)
  voice('sine', 220.5, 0.22, earthTone)
  const seaFilter = ctx.createBiquadFilter()
  seaFilter.type = 'lowpass'
  seaFilter.frequency.value = 700
  const sea = ctx.createGain()
  sea.gain.value = 0.6
  keep(noise(ctx, 'pink')).connect(seaFilter).connect(sea).connect(earthTone)
  wobble(sea.gain, 0.12, 0.45)

  // ---- afterwards: hollow, airless, far away
  const farTone = ctx.createGain()
  const far = layer(farTone)
  const hollow = ctx.createBiquadFilter()
  hollow.type = 'bandpass'
  hollow.frequency.value = 330
  hollow.Q.value = 9
  const hollowGain = ctx.createGain()
  hollowGain.gain.value = 2.2
  keep(noise(ctx, 'pink')).connect(hollow).connect(hollowGain).connect(farTone)
  wobble(hollow.frequency, 0.04, 40)
  voice('sine', 36.71, 0.5, farTone)
  voice('sine', 55.1, 0.25, farTone)

  return {
    update(p) {
      glide(ctx, web.gain, webLevel(p), 0.4)
      glide(ctx, webFilter.frequency, webCutoff(p), 0.4)
      // Galaxies swallowed one after another: each takes a voice with it.
      webVoices.forEach((v, i) => glide(ctx, v.gain.gain, v.amount * (p < 0.2 ? 1 : until(p, WEB_CUTS[i])), 0.012))

      glide(ctx, dive.gain, diveLevel(p), 0.15)
      glide(ctx, diveFilter.frequency, diveFreq(p), 0.15)

      glide(ctx, circle.gain, circleLevel(p), 0.25)
      // The circles shrink as they pinch, so their notes rise a little.
      const squeeze = smoothstep(P.pinch, P.nucleate, p) * (p < P.edge ? 1 : 0)
      circleOscs.forEach((pair, i) => {
        for (const osc of pair) glide(ctx, osc.frequency, circleFreqs[i] * lerp(1, 1.12, squeeze), 0.3)
      })

      glide(ctx, suck.gain, p < P.nucleate ? suckLevel(p) : 0, p < P.nucleate ? 0.2 : 0.012)
      glide(ctx, suckFilter.frequency, suckCutoff(p), 0.2)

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
      for (const s of sources) s.stop()
    },
  }
}
