import { crossed, db, filter, gain, glide, noiseBuffer, oscillator, reverb, type Stoppable } from '../../engine/audio/synth'
import { resonance, rumble, wind } from '../../engine/audio/textures'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { smoothstep } from '../../engine/mapping'
import { lastViewProgress, P } from './model'

// The arc: a warm, peaceful chord of air that makes you relax; one wrong,
// distant glass note when the bubble forms, after which the chord never quite
// comes back in tune; a low, surging ground rumble with a beating undercurrent
// while it spreads (loudest in the god's-eye view, where a glass cluster
// sings); then the calm again for Earth, with a real dawn chorus. In the last
// second the film's clock slows a millionfold, and the birds slow with it,
// sinking into long low moans. At the wall: absolute digital silence, at once,
// for more than four seconds. Then a cold drone for the last view, with the
// rumble closing in under it, and the same cut again. Nothing after it.

// D major add9, spread wide: D2, A2, F#3, E4, A4.
const PAD = [73.42, 110, 185, 329.63, 440]
// The wrong tone: E-flat 6 against the D chord, a semitone off.
const WRONG = 1244.5

/**
 * A looping recording whose speed can be bent (the engine's `recording` keeps
 * its source to itself). Silent until loaded, and for good if loading fails.
 */
function tape(ctx: BaseAudioContext, path: string) {
  const out = gain(ctx)
  let src: AudioBufferSourceNode | undefined
  let stopped = false
  let speed = 1
  const ready = fetch(`${import.meta.env.BASE_URL}${path}`)
    .then((res) => res.arrayBuffer())
    .then((data) => ctx.decodeAudioData(data))
    .then(
      (buffer) => {
        if (stopped) return
        src = ctx.createBufferSource()
        src.buffer = buffer
        src.loop = true
        src.playbackRate.value = speed
        src.connect(out)
        src.start()
      },
      () => {
        // No recording: this layer stays silent.
      },
    )
  return {
    out,
    ready,
    rate: (value: number) => {
      speed = value
      if (src) glide(ctx, src.playbackRate, value, 0.15)
    },
    stop: () => {
      stopped = true
      src?.stop()
    },
  }
}

export const sound: SoundtrackFactory = (ctx, out) => {
  const parts: Stoppable[] = []
  const keep = <T extends Stoppable>(part: T) => {
    parts.push(part)
    return part
  }

  // Everything ends in two kill switches, one of them after the reverb, so
  // tails die too. The reverb's stays shut a little longer after the first
  // silence, until the tail of the world that just ended has run out.
  const kill = gain(ctx, 1)
  kill.connect(out)
  const space = reverb(ctx, 7, 2.6)
  const wetKill = gain(ctx, 0.55)
  space.connect(wetKill).connect(out)
  const bus = gain(ctx, 1)
  bus.connect(kill)
  bus.connect(space)

  // Calm: air resonating at the chord's notes, a soft pure core under the
  // two lowest, through a gentle lowpass.
  const padFilter = filter(ctx, 'lowpass', 900, 0.3)
  const pad = gain(ctx)
  padFilter.connect(pad).connect(bus)
  const padAir = keep(resonance(ctx, PAD, { q: 70, tilt: -2.5, rate: 0.14, drift: 0.4 }))
  padAir.out.gain.value = 1
  padAir.out.connect(padFilter)
  for (const [f, level] of [[PAD[0], 0.3], [PAD[1], 0.18]] as const) {
    keep(oscillator(ctx, 'sine', f)).connect(gain(ctx, level)).connect(padFilter)
  }

  // Soft air: distant wind.
  const air = keep(wind(ctx, 700, { whistle: 0.3, gusts: 0.5 }))
  air.out.connect(bus)

  // Life: a dawn chorus in Shipton Gorge, Dorset, recorded 2 April 2008 by
  // Silas S. Brown and released into the public domain (30 s of it, filtered
  // to the birds): https://commons.wikimedia.org/wiki/File:Dawnchorus-uk.ogg
  const birds = keep(tape(ctx, 'sounds/vacuum-decay-dawn-chorus.mp3'))
  const birdTone = filter(ctx, 'lowpass', 9000, 0.5)
  birds.out.connect(birdTone).connect(bus)

  // Undercurrent: a deep surging rumble, two low resonances a fraction of a
  // hertz apart that beat slowly, a sub sine, and a dissonant high glass
  // cluster for the views that show where the wall really is.
  const underFilter = filter(ctx, 'lowpass', 120, 2)
  const under = gain(ctx)
  underFilter.connect(under).connect(bus)
  const ground = keep(rumble(ctx, 160))
  ground.out.gain.value = 0.6
  ground.out.connect(underFilter)
  const beating = keep(resonance(ctx, [51.9, 52.45, 103.8], { q: 90, tilt: -4, drift: 0.3 }))
  beating.out.gain.value = 0.8
  beating.out.connect(underFilter)
  keep(oscillator(ctx, 'sine', 38.9)).connect(gain(ctx, 0.5)).connect(underFilter)
  const cluster = gain(ctx)
  cluster.connect(space)
  const glassCluster = keep(resonance(ctx, [1244.5, 1318.5, 1396.9], { q: 160, tilt: 0, drift: 0.6, rate: 0.3 }))
  glassCluster.out.gain.value = 1
  glassCluster.out.connect(cluster)

  // Cold drone for the last view: a bare low fifth and glassy partials sung by
  // thin air, over a faint pure root and high, thin wind.
  const cold = gain(ctx)
  cold.connect(bus)
  const coldAir = keep(resonance(ctx, [55, 82.4, 659.3, 987.8], { q: 110, tilt: -5, rate: 0.1 }))
  coldAir.out.gain.value = 1
  coldAir.out.connect(cold)
  keep(oscillator(ctx, 'sine', 55)).connect(gain(ctx, 0.25)).connect(cold)
  const thin = keep(wind(ctx, 3200, { whistle: 1.2, gusts: 0.6 }))
  thin.out.connect(cold)

  let prev = 0
  let silent: boolean | undefined
  let wetSilent: boolean | undefined

  /** Opens or shuts a kill switch on the spot: no ramp, no click to soften it. */
  function cut(node: GainNode, open: number) {
    node.gain.cancelScheduledValues(ctx.currentTime)
    node.gain.setValueAtTime(open, ctx.currentTime)
  }

  /** The single wrong note: struck glass with a slow bloom, far away in the reverb. */
  function wrongTone() {
    const t = ctx.currentTime
    const env = gain(ctx)
    env.gain.setValueAtTime(0, t)
    env.gain.linearRampToValueAtTime(db(-18), t + 0.04)
    env.gain.exponentialRampToValueAtTime(1e-4, t + 9)
    env.connect(space)
    env.connect(gain(ctx, 0.25)).connect(kill)
    // Glass partials, the high ones dying first, and the faint tick of the strike.
    for (const [ratio, level, life] of [[1, 1, 9], [2.76, 0.18, 4], [5.4, 0.06, 1.6]] as const) {
      const o = ctx.createOscillator()
      o.frequency.value = WRONG * ratio
      // It sags a few cents as it rings, like something giving way.
      o.detune.setValueAtTime(0, t + 1.5)
      o.detune.linearRampToValueAtTime(-22, t + life)
      const g = gain(ctx)
      g.gain.setValueAtTime(level, t)
      g.gain.exponentialRampToValueAtTime(1e-4, t + life)
      o.connect(g).connect(env)
      o.start(t)
      o.stop(t + life)
      if (ratio === 1) o.onended = () => env.disconnect()
    }
    const strike = ctx.createBufferSource()
    strike.buffer = noiseBuffer(ctx, 'white')
    const strikeEnv = gain(ctx)
    strikeEnv.gain.setValueAtTime(0.5, t)
    strikeEnv.gain.exponentialRampToValueAtTime(1e-4, t + 0.03)
    strike.connect(filter(ctx, 'highpass', 5000)).connect(strikeEnv).connect(env)
    strike.start(t, Math.random() * 5)
    strike.stop(t + 0.04)
  }

  return {
    ready: birds.ready,
    update(p) {
      // Silence is the event: the instant a wall arrives, everything stops.
      const nowSilent = (p >= P.arrive && p < P.far) || p >= P.engulf
      if (nowSilent !== silent) {
        silent = nowSilent
        cut(kill, nowSilent ? 0 : 1)
      }
      // 0.025 of the timeline is 2.6 s: with the silence, as long as the reverb.
      const nowWetSilent = (p >= P.arrive && p < P.far + 0.025) || p >= P.engulf
      if (nowWetSilent !== wetSilent) {
        wetSilent = nowWetSilent
        cut(wetKill, nowWetSilent ? 0 : 0.55)
      }

      const calm = p < P.arrive ? 1 : 0
      // The spread pushes the calm down; Earth's countdown brings it back.
      const unease = smoothstep(P.nucleate, 0.3, p) * (1 - smoothstep(P.seenStart, P.seenEnd + 0.02, p))
      const fadeIn = smoothstep(0, 0.02, p)
      const lastSwell = smoothstep(P.lastSecond, P.arrive, p)
      glide(ctx, pad.gain, calm * fadeIn * (1 - 0.75 * unease) * db(-20 + 5 * lastSwell), 0.6)
      glide(ctx, padFilter.frequency, 700 + 1100 * lastSwell - 300 * unease, 0.6)
      glide(ctx, air.out.gain, calm * fadeIn * db(-33 + 4 * unease), 0.6)
      // From the wrong note on, the chord hangs a little flat, and never
      // fully recovers: 14 cents under by the time the wall is at the door.
      const sour = smoothstep(P.nucleate, P.nucleate + 0.04, p)
      padAir.tune(-26 * sour * (0.55 + 0.45 * unease), 4)

      // Birdsong from the cut to Earth. In the last second the film's clock
      // slows without limit; the tape slows with it, to an eighth of its
      // speed, three octaves down.
      const onEarth = p >= P.earth && p < P.arrive ? 1 : 0
      const slow = smoothstep(P.lastSecond, P.arrive - 0.004, p)
      birds.rate(2 ** (-3 * slow))
      glide(ctx, birds.out.gain, onEarth * smoothstep(P.earth, P.earth + 0.03, p) * db(-14 + 6 * slow), 0.25)
      glide(ctx, birdTone.frequency, 9000 - 6500 * slow, 0.25)

      const godsEye = smoothstep(P.sweepEnd - 0.02, P.sweepEnd + 0.04, p) * (1 - smoothstep(P.seenStart, P.seenEnd, p))
      // In the last view the wall is in sight again and coming: the rumble
      // rises with it, slowly, then all at once.
      const closing = p >= P.far ? lastViewProgress(p) ** 2.5 : 0
      glide(ctx, under.gain, unease * db(-17 + 4 * godsEye) + closing * db(-11), 0.5)
      glide(ctx, underFilter.frequency, 90 + 260 * unease + 300 * godsEye + 520 * closing, 0.5)
      glide(ctx, cluster.gain, godsEye * db(-36) + closing * db(-30), 0.8)

      // The cold drone rises out of the silence over about 3 s.
      const far = smoothstep(P.far, P.far + 0.03, p)
      glide(ctx, cold.gain, far * db(-17), 0.3)
      glide(ctx, thin.out.gain, far * db(-30 + 6 * closing), 0.5)

      if (crossed(prev, p, P.nucleate)) wrongTone()
      prev = p
    },
    stop() {
      for (const part of parts) part.stop()
    },
  }
}
