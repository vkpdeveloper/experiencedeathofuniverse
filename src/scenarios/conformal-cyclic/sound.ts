import { crossed, db, glide, impact, noise, oscillator, reverb } from '../../engine/audio/synth'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { keyframes, smoothstep } from '../../engine/mapping'
import { BhKind, blackHoles, largestLogMass } from './catalog'
import { P_CROSS, progressAtLogAge } from './physics'

// Serene and existential. Glassy tones while the stars live; a soft bell for
// each black hole's final burst (smaller holes are hotter, so they ring
// higher); after the last, deepest bell, only a pure, sourceless hum. The
// rescaling is one slow, impossible rise from low and cold to high and
// blinding, and the new aeon opens as a warm, vast chord. Every continuous
// layer is a function of progress, so scrubbing sounds right.

/** Level curve in dB over progress; -60 and below is silent. */
const level = (points: [number, number][]) => {
  const f = keyframes(points)
  return (p: number) => {
    const d = f(p)
    return d <= -60 ? 0 : db(d)
  }
}

const padLevel = level([
  [0, -20], [0.03, -18], [0.2, -19], [0.28, -25], [0.34, -31], [0.45, -36], [0.484, -43], [0.487, -60],
  [0.765, -60], [0.8, -27], [0.9, -24], [0.97, -25], [1, -37],
])
const padCutoff = keyframes([[0, 2600], [0.215, 1100], [0.28, 520], [0.45, 420], [0.765, 600], [0.85, 1800], [1, 1300]])
const glassLevel = level([[0, -26], [0.215, -29], [0.28, -36], [0.33, -60], [0.77, -60], [0.82, -29], [1, -32]])
// Gravity: a low drone under the black-hole era, cut dead at the last burst.
const droneLevel = level([[0.25, -60], [0.3, -18], [0.45, -16], [0.4845, -15], [0.486, -60]])
const humLevel = level([[0.488, -60], [0.505, -18], [0.555, -15], [0.6, -21], [0.64, -60]])
const riseLevel = level([[0.55, -60], [0.575, -24], [0.64, -16], [0.6645, -11], [0.6655, -60]])
const shepardLevel = level([[0.56, -60], [0.6, -26], [0.66, -17], [0.6645, -15], [0.6655, -60]])
const hissLevel = level([[0.6, -60], [0.64, -36], [0.6645, -22], [0.6655, -60]])
const swellLevel = level([[0.6645, -60], [0.672, -10], [0.7, -11], [0.765, -13], [0.86, -15], [0.9, -19], [1, -27]])
// The swell darkens as the new aeon's light cools (cutoff follows temperature).
const swellCutoff = keyframes([[P_CROSS, 5000], [0.69, 3400], [0.765, 1200], [0.86, 800], [0.9, 600], [1, 480]])
const roarLevel = level([[0.6645, -60], [0.667, -10], [0.69, -16], [0.75, -22], [0.775, -60]])

/** Nearest note of A minor pentatonic to a frequency. */
function pentatonic(hz: number) {
  const steps = [0, 3, 5, 7, 10]
  const semis = 12 * Math.log2(hz / 55)
  const octave = Math.floor(semis / 12)
  let best = 0
  for (const s of [...steps, 12]) if (Math.abs(octave * 12 + s - semis) < Math.abs(octave * 12 + best - semis)) best = s
  return 55 * 2 ** ((octave * 12 + best) / 12)
}

type Chime = { at: number; hz: number; gain: number; decay: number }

// One chime per final burst. Thousands of holes go, so the sparse sound follows
// a sample of them: every stellar-mass 40th, every galaxy 10th plus the 30
// heaviest, and every cluster hole. Pitch falls with mass (T ~ 1/M).
const chimes: Chime[] = (() => {
  const out: Chime[] = []
  const heavy = new Set(
    blackHoles
      .filter((b) => b.kind === BhKind.Galaxy)
      .toSorted((a, b) => b.logMass - a.logMass)
      .slice(0, 30),
  )
  let stellar = 0
  let galaxy = 0
  for (const b of blackHoles) {
    const at = progressAtLogAge(b.logTau)
    if (b.kind === BhKind.Stellar) {
      if (stellar++ % 40 === 0) out.push({ at, hz: pentatonic(1760 * 2 ** (1 - (b.logMass - 0.5) / 1.3)), gain: 0.05, decay: 1.6 })
    } else if (b.kind === BhKind.Galaxy) {
      if (galaxy++ % 10 === 0 || heavy.has(b)) {
        const t = (b.logMass - 6) / 3.5
        out.push({ at, hz: pentatonic(1320 * 2 ** (-2 * t)), gain: 0.07 + 0.1 * t, decay: 3 + 3 * t })
      }
    } else if (b.kind === BhKind.Home) {
      out.push({ at, hz: 220, gain: 0.3, decay: 9 })
    } else if (b.logMass === largestLogMass) {
      // The very last black hole in this patch: 10^100 years.
      out.push({ at, hz: 55, gain: 0.5, decay: 16 })
    } else {
      out.push({ at, hz: pentatonic(220 * 2 ** (-(b.logMass - 10))), gain: 0.15, decay: 8 })
    }
  }
  // Collisions in the dissolving galaxy: faint, high glints.
  for (let i = 0; i < 22; i++) out.push({ at: 0.218 + i * 0.0028 + 0.0012 * Math.sin(i * 7.3), hz: pentatonic(2400 + 900 * Math.sin(i * 3.1)), gain: 0.025, decay: 1.2 })
  return out
})()

const LAST_CHIME = chimes.reduce((a, b) => (b.gain > a.gain ? b : a))

// Inharmonic partials of a struck glass bowl.
const PARTIALS = [
  [1, 1, 1],
  [2.76, 0.45, 0.6],
  [5.4, 0.22, 0.4],
  [8.93, 0.1, 0.25],
] as const

function bell(ctx: BaseAudioContext, dest: AudioNode, { hz, gain, decay }: Omit<Chime, 'at'>) {
  const t = ctx.currentTime
  const pan = ctx.createStereoPanner()
  pan.pan.value = Math.sin(hz * 12.9898) * 0.6
  pan.connect(dest)
  let last: OscillatorNode | undefined
  for (const [ratio, amp, life] of PARTIALS) {
    const f = hz * ratio
    if (f > 12000) continue
    const env = ctx.createGain()
    env.gain.setValueAtTime(0, t)
    env.gain.linearRampToValueAtTime(gain * amp, t + 0.006)
    env.gain.exponentialRampToValueAtTime(1e-4, t + decay * life)
    env.connect(pan)
    const osc = ctx.createOscillator()
    osc.frequency.value = f
    osc.connect(env)
    osc.start(t)
    osc.stop(t + decay * life)
    last = osc
  }
  if (last) last.onended = () => pan.disconnect()
}

export const sound: SoundtrackFactory = (ctx, destination) => {
  // Overall trim: the layer levels below are relative to each other.
  const out = ctx.createGain()
  out.gain.value = db(-10)
  out.connect(destination)
  const sources: AudioScheduledSourceNode[] = []
  const start = <T extends AudioScheduledSourceNode>(node: T) => {
    sources.push(node)
    return node
  }

  const space = reverb(ctx, 8, 2.4)
  const wet = ctx.createGain()
  wet.gain.value = 0.75
  space.connect(wet).connect(out)
  /** A gain routed both dry and into the reverb. */
  const bus = (send: number) => {
    const g = ctx.createGain()
    g.gain.value = 0
    g.connect(out)
    const s = ctx.createGain()
    s.gain.value = send
    g.connect(s).connect(space)
    return g
  }

  // Glassy pad: A minor add 9, soft triangles.
  const pad = bus(0.8)
  const padFilter = ctx.createBiquadFilter()
  padFilter.type = 'lowpass'
  padFilter.Q.value = 0.3
  padFilter.connect(pad)
  for (const [hz, detune] of [[110, -4], [164.8, 3], [246.9, -2], [261.6, 5], [329.6, -3]] as const) {
    start(oscillator(ctx, 'triangle', hz, detune)).connect(padFilter)
  }

  // Eerie high glass, swelling slowly in and out.
  const glass = bus(1.6)
  start(oscillator(ctx, 'sine', 1318.5)).connect(glass)
  start(oscillator(ctx, 'sine', 1975.5, 6)).connect(glass)
  const glassLfo = start(oscillator(ctx, 'sine', 0.09))
  const glassDepth = ctx.createGain()
  glassDepth.gain.value = 0
  glassLfo.connect(glassDepth).connect(glass.gain)

  const drone = bus(0.5)
  start(oscillator(ctx, 'sine', 55)).connect(drone)
  start(oscillator(ctx, 'sine', 82.4, 4)).connect(drone)

  // Only light: a pure hum with no source, beating slowly between the ears.
  const hum = bus(0.3)
  for (const [hz, side] of [[220, -0.7], [220.35, 0.7], [330, 0]] as const) {
    const p = ctx.createStereoPanner()
    p.pan.value = side
    p.connect(hum)
    start(oscillator(ctx, 'sine', hz)).connect(p)
  }

  // The rescaling: one voice gliding five octaves up...
  const rise = bus(0.6)
  const riseOscs = [1, 1.5, 2].map((k) => {
    const o = start(oscillator(ctx, 'sine', 55 * k))
    o.connect(rise)
    return o
  })
  // ...over an endlessly rising Shepard tone: the impossible part.
  const shepard = bus(0.9)
  const SHEP = 6
  const shepVoices = Array.from({ length: SHEP }, () => {
    const g = ctx.createGain()
    g.gain.value = 0
    g.connect(shepard)
    const o = start(oscillator(ctx, 'sine', 40))
    o.connect(g)
    return { o, g }
  })
  const hiss = bus(0.4)
  const hissFilter = ctx.createBiquadFilter()
  hissFilter.type = 'highpass'
  hissFilter.frequency.value = 4000
  start(noise(ctx, 'white')).connect(hissFilter).connect(hiss)

  // The new aeon: a warm, vast D major chord and the fireball's roar.
  const swell = bus(0.9)
  const swellFilter = ctx.createBiquadFilter()
  swellFilter.type = 'lowpass'
  swellFilter.Q.value = 0.5
  swellFilter.connect(swell)
  for (const [hz, detune] of [[73.4, -6], [110, 5], [146.8, -3], [185, 7], [220, -5], [293.7, 4]] as const) {
    start(oscillator(ctx, 'sawtooth', hz, detune)).connect(swellFilter)
  }
  const roar = bus(0.5)
  const roarFilter = ctx.createBiquadFilter()
  roarFilter.type = 'lowpass'
  roarFilter.frequency.value = 500
  start(noise(ctx, 'brown')).connect(roarFilter).connect(roar)

  const chimeBus = bus(1.2)
  chimeBus.gain.value = 1

  let prev = Number.NaN
  return {
    update(p) {
      const g = (param: AudioParam, v: number, s = 0.15) => glide(ctx, param, v, s)
      g(pad.gain, padLevel(p))
      g(padFilter.frequency, padCutoff(p), 0.5)
      const glassBase = glassLevel(p)
      g(glass.gain, glassBase * 0.6)
      g(glassDepth.gain, glassBase * 0.4)
      g(drone.gain, droneLevel(p), 0.04)
      g(hum.gain, humLevel(p), 0.4)

      const t = smoothstep(0.555, P_CROSS, p)
      const f = 55 * 2 ** (5 * t * t)
      riseOscs.forEach((o, i) => g(o.frequency, f * [1, 1.5, 2][i], 0.08))
      g(rise.gain, riseLevel(p), 0.05)
      const phase = 5 * t
      shepVoices.forEach(({ o, g: vg }, i) => {
        const pos = (i + phase) % SHEP
        g(o.frequency, 40 * 2 ** pos, 0.05)
        g(vg.gain, Math.sin((Math.PI * pos) / SHEP) ** 2 * 0.35, 0.05)
      })
      g(shepard.gain, shepardLevel(p), 0.05)
      g(hiss.gain, hissLevel(p), 0.05)
      g(swell.gain, swellLevel(p), 0.12)
      g(swellFilter.frequency, swellCutoff(p), 0.3)
      g(roar.gain, roarLevel(p), 0.1)

      for (const c of chimes) if (crossed(prev, p, c.at)) bell(ctx, chimeBus, c)
      // The crossover: a blinding flash that blooms into the new Big Bang.
      if (crossed(prev, p, P_CROSS)) impact(ctx, out, { gain: 1.4, pitch: 36, decay: 7, noiseAmount: 0.9, brightness: 7000 })
      // Recombination: the fog lifts.
      if (crossed(prev, p, 0.766)) {
        for (const hz of [587.3, 880, 1174.7]) bell(ctx, chimeBus, { hz, gain: 0.07, decay: 7 })
      }
      // Facing the spot the last black hole left: its bell, once more, faint.
      if (crossed(prev, p, 0.918)) bell(ctx, chimeBus, { ...LAST_CHIME, gain: 0.3 })
      prev = p
    },
    stop() {
      for (const s of sources) s.stop()
    },
  }
}
