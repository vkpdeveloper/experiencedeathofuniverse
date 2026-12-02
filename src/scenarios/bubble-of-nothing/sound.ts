import { db, filter, gain, glide, oscillator, reverb, type Stoppable, wander } from '../../engine/audio/synth'
import { crackle, resonance, rumble, wind } from '../../engine/audio/textures'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { keyframes, lerp, smoothstep } from '../../engine/mapping'
import { P } from './model'

// The quietest ending. Each thing on screen has its own sound: the web of
// galaxies a slow minor chord sung by air, the hidden circles fragile singing
// glass, our galaxy a warmer chord, the Sun a churning roar over a deep throb.
// Earth alone is real: recordings of birds, the sea and children playing.
// The edge itself makes no sound (it releases no energy). When it reaches
// something, that thing's voices stop dead, as if muted mid-note, and the
// room they rang in shrinks as there is less left to ring. Three times there
// is nothing at all: the instant the hole opens, when the edge takes the
// viewer after Earth, and at the end.
//
// Recordings (public/sounds/, each cut to a loop of about 20 seconds):
// - bubble-of-nothing-birds.mp3: "Dawnchorus-uk.ogg", a dawn chorus at
//   Shipton Gorge, Dorset, recorded by Silas S. Brown. Public domain, from
//   Wikimedia Commons.
// - bubble-of-nothing-sea.mp3: "On a pebble beach.ogg" by earthcalling
//   (PDSounds). Public domain, from Wikimedia Commons.
// - bubble-of-nothing-children.mp3: "Douzen kids on playground.ogg" by
//   stephan (PDSounds). Public domain, from Wikimedia Commons.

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
const HOLE_OPENS_SILENCE = 0.005
const CIRCLE_CUTS = [0.262, 0.271, 0.28, 0.289]
const WEB_CUTS = [0.37, 0.405, 0.44, 0.48, 0.515, 0.55]
const HOME_CUTS = [0.59, 0.62, 0.645, 0.67, 0.69]
// The edge touches the Sun; the picture leaves on the Sun's last sliver.
const SUN_HIT = P.sunCross + 0.017
const SUN_GONE = P.earth
// It crosses Earth day side first: the sea, then the children, then the birds.
const EARTH_CUTS = { sea: P.earthHit + 0.002, children: P.earthHit + 0.004, birds: P.earthGone }
const FAR_CUTS = [0.925, 0.937, 0.948]

const webLevel = level([[0, -24], [0.012, -17], [0.07, -18], [0.095, -34], [0.12, -32], [0.27, -32], [0.31, -19], [0.56, -19]])
const webCutoff = keyframes([[0, 900], [0.06, 1500], [0.1, 300], [0.29, 400], [0.33, 1300], [0.56, 1000]])
const diveLevel = level([[P.fly, -70], [P.dive - 0.005, -30], [0.1, -20], [P.circle, -34], [P.circle + 0.012, -80]])
const diveFreq = keyframes([[P.dive - 0.01, 250], [0.106, 7000], [P.circle + 0.01, 9000]])
const circleLevel = level([[0.1, -70], [P.circle + 0.01, -18], [P.pinch, -17], [P.nucleate - 0.012, -24], [P.nucleate, -28], [P.edge, -19], [0.3, -19]])
const suckLevel = level([[P.pinch + 0.01, -70], [P.nucleate - 0.02, -40], [P.nucleate - 0.001, -15]])
const suckCutoff = keyframes([[P.pinch + 0.01, 7000], [P.nucleate - 0.001, 180]])
const homeLevel = level([[0.548, -70], [0.566, -18], [0.69, -17]])
const sunLevel = level([[P.sun - 0.04, -50], [P.sun - 0.01, -24], [P.sunCross, -22], [SUN_GONE, -20]])
const throbLevel = level([[P.sun, -70], [P.sunCross, -28], [SUN_GONE, -23]])
// Half a second of nothing after the Sun, then Earth rises out of it.
const earthLevel = level([[P.earth + 0.005, -70], [P.earth + 0.012, -24], [P.earth + 0.03, -13], [P.earthGone, -11]])
const farLevel = level([[P.after, -80], [P.after + 0.025, -16], [P.engulf, -15], [P.end, -12]])
// How much of the room is left to ring.
const room = keyframes([[0, 0.35], [P.home, 0.3], [P.sun, 0.22], [P.sunCross, 0.12], [P.earth, 0.05], [P.after, 0.05], [P.after + 0.001, 0.55]])

/** Loops the middle `seconds` of a recording, clear of the padding an mp3 encoder adds at both ends. */
function loop(ctx: BaseAudioContext, name: string, seconds: number) {
  const out = gain(ctx, 1)
  let source: AudioBufferSourceNode | undefined
  let stopped = false
  const ready = fetch(`${import.meta.env.BASE_URL}sounds/${name}.mp3`)
    .then((response) => response.arrayBuffer())
    .then((data) => ctx.decodeAudioData(data))
    .then(
      (buffer) => {
        if (stopped) return
        source = ctx.createBufferSource()
        source.buffer = buffer
        source.loop = true
        source.loopStart = 0.1
        source.loopEnd = 0.1 + seconds
        source.connect(out)
        source.start(0, 0.1)
      },
      () => {
        // No recording: this layer stays silent.
      },
    )
  return {
    out,
    ready,
    stop: () => {
      stopped = true
      source?.stop()
    },
  }
}

export const sound: SoundtrackFactory = (ctx, out) => {
  const parts: Stoppable[] = []
  const keep = <T extends Stoppable>(part: T) => {
    parts.push(part)
    return part
  }

  // Everything passes through `hush`, which closes completely for the silences.
  const hush = gain(ctx, 1)
  hush.connect(out)
  const trim = gain(ctx, db(8))
  trim.connect(hush)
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

  // ---- the hidden circles: fragile singing glass, each note drifting on its
  // own, each with its own gain so the growing hole can take them one by one
  const circleFreqs = [1567.98, 1760, 2349.32, 2637.02]
  const circleMix = gain(ctx, 1)
  const circle = layer(circleMix)
  const glasses = circleFreqs.map((f) => {
    const glass = keep(resonance(ctx, [f], { q: 220, tilt: 0, drift: 1, rate: 0.35 }))
    glass.out.gain.value = 0.6
    glass.out.connect(circleMix)
    return glass
  })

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
  // Two low tones 2.5 Hz apart beat against each other: a slow throb felt
  // more than heard, which swells as the edge closes in.
  const throb = gain(ctx)
  throb.connect(trim)
  for (const f of [41.2, 43.7]) keep(oscillator(ctx, 'sine', f)).connect(throb)

  // ---- Earth: what was there. Dry and close, with almost no room left.
  const birds = keep(loop(ctx, 'bubble-of-nothing-birds', 22))
  const sea = keep(loop(ctx, 'bubble-of-nothing-sea', 20))
  const children = keep(loop(ctx, 'bubble-of-nothing-children', 22))
  // Birdsong is all short peaks. Evening them out lets it sit as loud as the
  // rest without clipping.
  const earthMix = ctx.createDynamicsCompressor()
  earthMix.threshold.value = -30
  earthMix.ratio.value = 8
  earthMix.attack.value = 0.003
  earthMix.release.value = 0.12
  const earth = layer(earthMix)
  const amounts = { birds: 1, sea: 0.9, children: 0.5 }
  const life = { birds: gain(ctx), sea: gain(ctx), children: gain(ctx) }
  birds.out.connect(life.birds).connect(earthMix)
  sea.out.connect(life.sea).connect(earthMix)
  children.out.connect(life.children).connect(earthMix)

  // ---- afterwards: what is left of the web's chord, hollow and far away,
  // thinning to one note over a deep hum
  const farFilter = filter(ctx, 'lowpass', 700, 0.7)
  const far = layer(farFilter)
  const farVoices = [329.63, 220, 110].map((f) => voice(f, 0.4, farFilter, 30))
  voice(146.83, 0.5, farFilter, 30)
  keep(oscillator(ctx, 'sine', 36.71)).connect(gain(ctx, 0.3)).connect(farFilter)

  return {
    ready: Promise.all([birds.ready, sea.ready, children.ready]),
    update(p) {
      const silent = (p >= P.nucleate && p < P.nucleate + HOLE_OPENS_SILENCE) || (p >= P.earthGone && p < P.after) || p >= P.end
      glide(ctx, hush.gain, silent ? 0 : 1, 0.004)
      glide(ctx, wet.gain, room(p), 0.3)

      glide(ctx, web.gain, webLevel(p), 0.4)
      glide(ctx, webFilter.frequency, webCutoff(p), 0.4)
      // Galaxies swallowed one after another: each takes a voice with it.
      webVoices.forEach((v, i) => glide(ctx, v.gain.gain, v.amount * (p < 0.2 ? 1 : until(p, WEB_CUTS[i])), 0.012))

      glide(ctx, dive.gain, diveLevel(p), 0.15)
      rush.pitch(diveFreq(p), 0.15)

      glide(ctx, circle.gain, p < 0.3 ? circleLevel(p) : 0, 0.25)
      // The circles shrink as they pinch, so their notes rise a little. Once
      // the hole is open it swallows them, highest first.
      const squeeze = smoothstep(P.pinch, P.nucleate, p) * (p < P.edge ? 1 : 0)
      glasses.forEach((glass, i) => {
        glass.pitch(0, circleFreqs[i] * lerp(1, 1.12, squeeze), 0.3)
        glide(ctx, glass.out.gain, 0.6 * until(p, CIRCLE_CUTS[glasses.length - 1 - i]), 0.012)
      })

      glide(ctx, suck.gain, p < P.nucleate ? suckLevel(p) : 0, p < P.nucleate ? 0.2 : 0.012)
      breath.pitch(suckCutoff(p) * 0.6, 0.2)

      glide(ctx, home.gain, homeLevel(p), 0.4)
      homeVoices.forEach((v, i) => glide(ctx, v.gain.gain, v.amount * until(p, HOME_CUTS[i]), 0.012))

      // The Sun's roar narrows as it is cut away, then stops dead.
      const sunLeft = 1 - smoothstep(SUN_HIT, SUN_GONE, p)
      glide(ctx, sunFilter.frequency, 250 + 1100 * sunLeft, 0.2)
      glide(ctx, sun.gain, sunLevel(p) * until(p, SUN_GONE), p < SUN_GONE ? 0.3 : 0.012)
      glide(ctx, throb.gain, throbLevel(p) * until(p, SUN_GONE), p < SUN_GONE ? 0.3 : 0.012)

      glide(ctx, earth.gain, p < P.earthGone ? earthLevel(p) : 0, p < P.earthGone ? 0.3 : 0.012)
      glide(ctx, life.sea.gain, amounts.sea * until(p, EARTH_CUTS.sea), 0.012)
      glide(ctx, life.children.gain, amounts.children * until(p, EARTH_CUTS.children), 0.012)
      glide(ctx, life.birds.gain, amounts.birds * until(p, EARTH_CUTS.birds), 0.012)

      glide(ctx, far.gain, p >= P.after ? farLevel(p) : 0, p >= P.after ? 0.6 : 0.012)
      farVoices.forEach((v, i) => glide(ctx, v.gain.gain, v.amount * until(p, FAR_CUTS[i]), 0.012))
    },
    stop() {
      for (const part of parts) part.stop()
    },
  }
}
