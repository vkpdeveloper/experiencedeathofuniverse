import { crossed, db, glide, noise, oscillator, reverb } from '../../engine/audio/synth'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { smoothstep } from '../../engine/mapping'
import { P } from './model'

// The arc: a warm, peaceful pad that makes you relax; one wrong, distant tone
// when the bubble forms; a low, beating undercurrent while it spreads (loudest
// in the god's-eye view); the calm pad back for Earth's countdown, swelling a
// little in the last second; then, at the wall, absolute digital silence,
// instantly. After a short silent beat, a cold, distant drone for the far view.

// D major add9, spread wide: D2, A2, F#3, E4, A4.
const PAD = [73.42, 110, 185, 329.63, 440]
// The wrong tone: E-flat 6 against the D chord, a semitone off.
const WRONG = 1244.5

export const sound: SoundtrackFactory = (ctx, out) => {
  // Everything ends in one kill switch, after the reverb, so tails die too.
  const kill = ctx.createGain()
  kill.connect(out)
  const space = reverb(ctx, 7, 2.6)
  const wet = ctx.createGain()
  wet.gain.value = 0.55
  space.connect(wet).connect(kill)
  const bus = ctx.createGain()
  bus.connect(kill)
  bus.connect(space)

  // Calm pad: soft triangles through a gentle lowpass.
  const padFilter = ctx.createBiquadFilter()
  padFilter.type = 'lowpass'
  padFilter.frequency.value = 900
  padFilter.Q.value = 0.3
  const pad = ctx.createGain()
  pad.gain.value = 0
  padFilter.connect(pad).connect(bus)
  const padOscs = PAD.flatMap((f, i) => {
    const level = ctx.createGain()
    level.gain.value = db(-6 - i * 1.5)
    level.connect(padFilter)
    // Two slightly detuned voices per note give a slow, living shimmer.
    const spread = i < 2 ? 1.5 : 6 // low notes beat too slowly and audibly if detuned more
    return [-spread, spread].map((cents) => {
      const o = oscillator(ctx, i < 2 ? 'sine' : 'triangle', f, cents)
      o.connect(level)
      return o
    })
  })

  // Soft air: pink noise, band-limited, like distant wind.
  const air = noise(ctx, 'pink')
  const airFilter = ctx.createBiquadFilter()
  airFilter.type = 'bandpass'
  airFilter.frequency.value = 700
  airFilter.Q.value = 0.6
  const airGain = ctx.createGain()
  airGain.gain.value = 0
  air.connect(airFilter).connect(airGain).connect(bus)

  // Undercurrent: two low saws a fraction of a hertz apart (slow beating),
  // a sub sine, and a dissonant high cluster for the god's-eye view.
  const underFilter = ctx.createBiquadFilter()
  underFilter.type = 'lowpass'
  underFilter.frequency.value = 120
  underFilter.Q.value = 4
  const under = ctx.createGain()
  under.gain.value = 0
  underFilter.connect(under).connect(bus)
  const underOscs = [oscillator(ctx, 'sawtooth', 51.9), oscillator(ctx, 'sawtooth', 52.45), oscillator(ctx, 'sine', 38.9)]
  for (const o of underOscs) o.connect(underFilter)
  const cluster = ctx.createGain()
  cluster.gain.value = 0
  cluster.connect(space)
  const clusterOscs = [1244.5, 1318.5, 1396.9].map((f) => {
    const o = oscillator(ctx, 'sine', f)
    o.connect(cluster)
    return o
  })

  // Cold drone for the far view: a bare low fifth, glassy partials, thin wind.
  const cold = ctx.createGain()
  cold.gain.value = 0
  cold.connect(bus)
  const coldOscs = [55, 82.4, 659.3, 987.8].map((f, i) => {
    const o = oscillator(ctx, 'sine', f, i * 3)
    const g = ctx.createGain()
    g.gain.value = db([-4, -9, -24, -28][i])
    o.connect(g).connect(cold)
    return o
  })
  const wind = noise(ctx, 'white')
  const windFilter = ctx.createBiquadFilter()
  windFilter.type = 'bandpass'
  windFilter.frequency.value = 3200
  windFilter.Q.value = 3
  const windGain = ctx.createGain()
  windGain.gain.value = 0
  wind.connect(windFilter).connect(windGain).connect(cold)

  const sources = [...padOscs, air, ...underOscs, ...clusterOscs, ...coldOscs, wind]
  let prev = 0
  let silent: boolean | undefined

  /** The single wrong note: a glassy tone with a slow bloom, far away in the reverb. */
  function wrongTone() {
    const t = ctx.currentTime
    const env = ctx.createGain()
    env.gain.setValueAtTime(0, t)
    env.gain.linearRampToValueAtTime(db(-20), t + 0.04)
    env.gain.exponentialRampToValueAtTime(1e-4, t + 7)
    env.connect(space)
    const dry = ctx.createGain()
    dry.gain.value = 0.25
    env.connect(dry).connect(kill)
    for (const [f, level] of [[WRONG, 1], [WRONG * 2.76, 0.18]] as const) {
      const o = ctx.createOscillator()
      o.frequency.value = f
      const g = ctx.createGain()
      g.gain.value = level
      o.connect(g).connect(env)
      o.start(t)
      o.stop(t + 7)
      o.onended = () => {
        g.disconnect()
        env.disconnect()
      }
    }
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
      glide(ctx, pad.gain, calm * fadeIn * (1 - 0.75 * unease) * db(-23 + 4 * lastSwell), 0.6)
      glide(ctx, padFilter.frequency, 700 + 900 * lastSwell - 300 * unease, 0.6)
      glide(ctx, airGain.gain, calm * fadeIn * db(-40 + 4 * unease), 0.6)

      const godsEye = smoothstep(P.sweepEnd - 0.02, P.sweepEnd + 0.04, p) * (1 - smoothstep(P.seenStart, P.seenEnd, p))
      glide(ctx, under.gain, unease * db(-21 + 4 * godsEye), 0.8)
      glide(ctx, underFilter.frequency, 90 + 260 * unease + 300 * godsEye, 0.8)
      glide(ctx, cluster.gain, godsEye * db(-42), 1)

      // The cold drone rises out of the silence over about 3 s.
      const far = smoothstep(P.far, P.far + 0.03, p)
      glide(ctx, cold.gain, far * db(-19), 0.3)
      glide(ctx, windGain.gain, far * db(-28 + 6 * smoothstep(0.9, 1, p)), 0.5)

      if (crossed(prev, p, P.nucleate)) wrongTone()
      prev = p
    },
    stop() {
      for (const s of sources) s.stop()
    },
  }
}
