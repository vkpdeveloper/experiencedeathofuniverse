import { crossed, db, filter, gain, glide, noiseBuffer, oscillator, reverb, type Stoppable } from '../../engine/audio/synth'
import { resonance, rumble, wind } from '../../engine/audio/textures'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { smoothstep } from '../../engine/mapping'
import { P } from './model'

// The arc: a warm, peaceful chord of air, breathing like wind across open
// pipes, that makes you relax; one wrong, distant glass note when the bubble
// forms; a low, surging ground rumble with a beating undercurrent while it
// spreads (loudest in the god's-eye view, where a high glass cluster sings);
// the calm back for Earth's countdown, swelling a little in the last second;
// then, at the wall, absolute digital silence, instantly. After a short
// silent beat, a cold, distant drone for the far view.

// D major add9, spread wide: D2, A2, F#3, E4, A4.
const PAD = [73.42, 110, 185, 329.63, 440]
// The wrong tone: E-flat 6 against the D chord, a semitone off.
const WRONG = 1244.5

export const sound: SoundtrackFactory = (ctx, out) => {
  const parts: Stoppable[] = []
  const keep = <T extends Stoppable>(part: T) => {
    parts.push(part)
    return part
  }

  // Everything ends in one kill switch, after the reverb, so tails die too.
  const kill = gain(ctx, 1)
  kill.connect(out)
  const space = reverb(ctx, 7, 2.6)
  const wet = gain(ctx, 0.55)
  space.connect(wet).connect(kill)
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

  // Undercurrent: a deep surging rumble, two low resonances a fraction of a
  // hertz apart that beat slowly, a sub sine, and a dissonant high glass
  // cluster for the god's-eye view.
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

  // Cold drone for the far view: a bare low fifth and glassy partials sung by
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

  /** The single wrong note: struck glass with a slow bloom, far away in the reverb. */
  function wrongTone() {
    const t = ctx.currentTime
    const env = gain(ctx)
    env.gain.setValueAtTime(0, t)
    env.gain.linearRampToValueAtTime(db(-20), t + 0.04)
    env.gain.exponentialRampToValueAtTime(1e-4, t + 7)
    env.connect(space)
    env.connect(gain(ctx, 0.25)).connect(kill)
    // Glass partials, the high ones dying first, and the faint tick of the strike.
    for (const [ratio, level, life] of [[1, 1, 7], [2.76, 0.18, 3.5], [5.4, 0.06, 1.6]] as const) {
      const o = ctx.createOscillator()
      o.frequency.value = WRONG * ratio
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
    update(p) {
      // Silence is the event: the instant the wall arrives, everything stops.
      const nowSilent = p >= P.arrive && p < P.far
      if (nowSilent !== silent) {
        silent = nowSilent
        kill.gain.cancelScheduledValues(ctx.currentTime)
        kill.gain.setValueAtTime(nowSilent ? 0 : 1, ctx.currentTime)
      }

      const calm = p < P.arrive ? 1 : 0
      // The spread pushes the calm down; Earth's countdown brings it back.
      const unease = smoothstep(P.nucleate, 0.3, p) * (1 - smoothstep(P.seenStart, P.seenEnd + 0.02, p))
      const fadeIn = smoothstep(0, 0.02, p)
      const lastSwell = smoothstep(P.lastSecond, P.arrive, p)
      glide(ctx, pad.gain, calm * fadeIn * (1 - 0.75 * unease) * db(-20 + 4 * lastSwell), 0.6)
      glide(ctx, padFilter.frequency, 700 + 900 * lastSwell - 300 * unease, 0.6)
      glide(ctx, air.out.gain, calm * fadeIn * db(-33 + 4 * unease), 0.6)

      const godsEye = smoothstep(P.sweepEnd - 0.02, P.sweepEnd + 0.04, p) * (1 - smoothstep(P.seenStart, P.seenEnd, p))
      glide(ctx, under.gain, unease * db(-17 + 4 * godsEye), 0.8)
      glide(ctx, underFilter.frequency, 90 + 260 * unease + 300 * godsEye, 0.8)
      glide(ctx, cluster.gain, godsEye * db(-36), 1)

      // The cold drone rises out of the silence over about 3 s.
      const far = smoothstep(P.far, P.far + 0.03, p)
      glide(ctx, cold.gain, far * db(-17), 0.3)
      glide(ctx, thin.out.gain, far * db(-30 + 6 * smoothstep(0.9, 1, p)), 0.5)

      if (crossed(prev, p, P.nucleate)) wrongTone()
      prev = p
    },
    stop() {
      for (const part of parts) part.stop()
    },
  }
}
