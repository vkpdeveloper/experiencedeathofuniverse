import { crossed, db, filter, gain as gainNode, glide, noiseBuffer, oscillator, reverb, type Stoppable } from '../../engine/audio/synth'
import { crackle, impact, resonance, rumble, wind } from '../../engine/audio/textures'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { keyframes, smoothstep } from '../../engine/mapping'
import { BhKind, blackHoles, largestLogMass } from './catalog'
import { zoomOctaves } from './director'
import { P_BANG, P_CROSS, P_LAST, progressAtLogAge } from './physics'

// Serene and existential. Air singing in glassy chords while the stars live
// (the high glass sinks and thins as distant light is stretched away), a deep
// gravitational groan under the black-hole era, and a struck glass bowl for
// each black hole's final burst (smaller holes are hotter, so they ring
// higher). The last hole is heard alone: one thin note climbing as it
// shrinks, cut off by the deepest bell, then nothing. With no matter left to
// make a sound, the tones that come back are pure, a sourceless hum. The
// rescaling is an endless rise that turns at the same rate as the picture
// shrinks. It stops dead at the crossover, the white sky hangs in silence,
// and the new aeon breaks in as a vast chord of air over the fireball's roar
// while the same endless tone now falls and slows to rest. Every continuous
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
  [0, -20], [0.03, -18], [0.2, -19], [0.28, -25], [0.34, -31], [0.425, -36], [0.455, -60],
  [0.765, -60], [0.8, -27], [0.9, -24], [0.97, -25], [1, -37],
])
const padCutoff = keyframes([[0, 2600], [0.215, 1100], [0.28, 520], [0.45, 420], [0.765, 600], [0.85, 1800], [1, 1300]])
const glassLevel = level([[0, -26], [0.09, -27], [0.17, -40], [0.19, -60], [0.77, -60], [0.82, -29], [1, -32]])
// Redshift: the high glass falls an octave as the galaxies' light is stretched.
const glassCents = keyframes([[0.04, 0], [0.17, -1200], [0.2, -1200], [0.76, 0]])
// Gravity: a low drone under the black-hole era, cut dead at the last burst.
const droneLevel = level([[0.25, -60], [0.3, -18], [0.45, -18], [P_LAST - 0.0005, -14], [P_LAST + 0.001, -60]])
// The last black hole, alone: a thin note that climbs as the hole shrinks.
const lastLevel = level([[0.45, -60], [0.462, -32], [P_LAST - 0.0008, -17], [P_LAST + 0.0004, -60]])
const lastPitch = keyframes([[0.45, 110], [0.47, 165], [P_LAST, 1760]])
const humLevel = level([[0.518, -60], [0.538, -20], [0.565, -15], [0.6, -21], [0.64, -60]])
const riseLevel = level([[0.55, -60], [0.575, -24], [0.64, -15], [P_CROSS - 0.0005, -9], [P_CROSS + 0.0004, -60]])
const shepardLevel = level([
  [0.515, -60], [0.56, -30], [0.6, -24], [0.66, -13], [P_CROSS - 0.0005, -11], [P_CROSS + 0.0004, -60],
  [P_BANG - 0.0004, -60], [P_BANG + 0.002, -15], [0.72, -20], [0.765, -60],
])
const hissLevel = level([[0.6, -60], [0.64, -34], [P_CROSS - 0.0005, -18], [P_CROSS + 0.0004, -60]])
// The room itself goes quiet twice: after the last bell, and between the
// crossover and the bang (no echo of the rise).
const wetLevel = keyframes([[P_LAST + 0.003, 0.75], [P_LAST + 0.022, 0], [0.516, 0], [0.524, 0.75], [P_CROSS - 0.0005, 0.75], [P_CROSS + 0.0004, 0], [P_BANG - 0.0008, 0], [P_BANG, 0.75]])
const swellLevel = level([[P_BANG - 0.0004, -60], [P_BANG + 0.006, -8], [0.7, -10], [0.765, -13], [0.86, -15], [0.9, -19], [1, -27]])
// The swell darkens as the new aeon's light cools (cutoff follows temperature).
const swellCutoff = keyframes([[P_BANG, 5000], [0.69, 3400], [0.765, 1200], [0.86, 800], [0.9, 600], [1, 480]])
const roarLevel = level([[P_BANG - 0.0004, -60], [P_BANG + 0.002, -7], [0.7, -14], [0.75, -22], [0.775, -60]])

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
// a sample of them: every stellar-mass 40th, every galaxy 10th plus the 14
// heaviest, and every cluster hole. Pitch falls with mass (T ~ 1/M).
const chimes: Chime[] = (() => {
  const out: Chime[] = []
  const heavy = new Set(
    blackHoles
      .filter((b) => b.kind === BhKind.Galaxy)
      .toSorted((a, b) => b.logMass - a.logMass)
      .slice(0, 14),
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
        out.push({ at, hz: pentatonic(1320 * 2 ** (-2 * t)), gain: 0.05 + 0.07 * t, decay: 3 + 3 * t })
      }
    } else if (b.kind === BhKind.Home) {
      out.push({ at, hz: 220, gain: 0.2, decay: 9 })
    } else if (b.logMass === largestLogMass) {
      // The very last black hole in this patch: 10^100 years. A short ring,
      // so the dark after it is truly silent.
      out.push({ at, hz: 55, gain: 0.4, decay: 5 })
    } else {
      out.push({ at, hz: pentatonic(220 * 2 ** (-(b.logMass - 10))), gain: 0.09, decay: 8 })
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
  // The soft tick of the strike.
  const strike = ctx.createBufferSource()
  strike.buffer = noiseBuffer(ctx, 'white')
  const strikeEnv = ctx.createGain()
  strikeEnv.gain.setValueAtTime(gain * 0.6, t)
  strikeEnv.gain.exponentialRampToValueAtTime(1e-4, t + 0.02)
  strike.connect(filter(ctx, 'bandpass', Math.min(hz * 4, 9000), 1.5)).connect(strikeEnv).connect(pan)
  strike.start(t, Math.random() * 5)
  strike.stop(t + 0.03)
  if (last) last.onended = () => pan.disconnect()
}

export const sound: SoundtrackFactory = (ctx, destination) => {
  // Overall trim: the layer levels below are relative to each other.
  const out = ctx.createGain()
  out.gain.value = db(-10)
  out.connect(destination)
  const sources: Stoppable[] = []
  const start = <T extends Stoppable>(node: T) => {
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

  // Glassy pad: A minor add 9, sung by air, over a faint pure core.
  const pad = bus(0.8)
  const padFilter = filter(ctx, 'lowpass', 2600, 0.3)
  padFilter.connect(pad)
  const PAD = [110, 164.8, 246.9, 261.6, 329.6]
  const padAir = start(resonance(ctx, PAD, { q: 70, tilt: -1.5, rate: 0.14 }))
  padAir.out.gain.value = 2.5
  padAir.out.connect(padFilter)
  for (const hz of PAD.slice(0, 2)) start(oscillator(ctx, 'sine', hz)).connect(gainNode(ctx, 0.3)).connect(padFilter)

  // Eerie high glass, each partial swelling in and out on its own.
  const glass = bus(1.6)
  const glassAir = start(resonance(ctx, [1318.5, 1975.5], { q: 200, tilt: 0, drift: 1, rate: 0.12 }))
  glassAir.out.gain.value = 2.5
  glassAir.out.connect(glass)

  // Gravity: a deep groan of air and ground under the black-hole era.
  const drone = bus(0.5)
  const groan = start(resonance(ctx, [55, 82.4, 110], { q: 80, tilt: -4, drift: 0.3, rate: 0.1 }))
  groan.out.gain.value = 1.5
  groan.out.connect(drone)
  start(oscillator(ctx, 'sine', 55)).connect(gainNode(ctx, 0.5)).connect(drone)
  const ground = start(rumble(ctx, 90))
  ground.out.gain.value = 0.5
  ground.out.connect(drone)

  // The last black hole: air whistling through one narrow, climbing gap.
  const last = bus(0.9)
  const whine = start(resonance(ctx, [110, 165.4], { q: 160, tilt: -4, drift: 0.6, rate: 0.5 }))
  whine.out.gain.value = 2
  whine.out.connect(last)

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
  // The blinding approach: a high rushing wind, the new aeon's heat.
  const hiss = bus(0.4)
  const glare = start(wind(ctx, 6000, { whistle: 0.4, gusts: 0.4 }))
  glare.out.gain.value = 1
  glare.out.connect(hiss)

  // The new aeon: a warm, vast D major chord of air (two detuned choirs over
  // a pure core) and the fireball's roar and crackle.
  const swell = bus(0.9)
  const swellFilter = filter(ctx, 'lowpass', 5000, 0.5)
  swellFilter.connect(swell)
  const SWELL = [73.4, 110, 146.8, 185, 220, 293.7]
  for (const [cents, q] of [[-6, 40], [6, 75]] as const) {
    const choir = start(resonance(ctx, SWELL, { q, tilt: -1, rate: 0.2 }))
    choir.out.gain.value = 1.3
    choir.tune(cents, 0.01)
    choir.out.connect(swellFilter)
  }
  for (const hz of SWELL.slice(0, 3)) start(oscillator(ctx, 'sine', hz)).connect(gainNode(ctx, 0.17)).connect(swellFilter)
  const roar = bus(0.5)
  const fireball = start(rumble(ctx, 500))
  fireball.out.gain.value = 0.6
  fireball.out.connect(roar)
  const sparks = start(crackle(ctx, 3000))
  sparks.out.gain.value = 0.4
  sparks.out.connect(roar)

  const chimeBus = bus(1.2)
  chimeBus.gain.value = 1

  let prev = Number.NaN
  return {
    update(p) {
      const g = (param: AudioParam, v: number, s = 0.15) => glide(ctx, param, v, s)
      g(pad.gain, padLevel(p))
      g(padFilter.frequency, padCutoff(p), 0.5)
      g(glass.gain, glassLevel(p))
      glassAir.tune(glassCents(p), 0.3)
      g(drone.gain, droneLevel(p), 0.04)
      g(last.gain, lastLevel(p), 0.04)
      whine.pitch(0, lastPitch(p), 0.1)
      whine.pitch(1, lastPitch(p) * 1.504, 0.1)
      g(wet.gain, wetLevel(p), 0.03)
      g(hum.gain, humLevel(p), 0.4)

      const t = smoothstep(0.555, P_CROSS, p)
      const f = 55 * 2 ** (5 * t * t)
      riseOscs.forEach((o, i) => g(o.frequency, f * [1, 1.5, 2][i], 0.08))
      g(rise.gain, riseLevel(p), 0.05)
      // One step per halving of the picture, so eye and ear turn together.
      const phase = zoomOctaves(p)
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
      // After the silence of the crossover, the new Big Bang.
      if (crossed(prev, p, P_BANG)) impact(ctx, out, { gain: 1.8, pitch: 36, decay: 7, noiseAmount: 0.9, brightness: 7000 })
      // Recombination: the fog lifts.
      if (crossed(prev, p, 0.766)) {
        for (const hz of [587.3, 880, 1174.7]) bell(ctx, chimeBus, { hz, gain: 0.07, decay: 7 })
      }
      // Facing the spot the last black hole left: its bell, once more, faint.
      if (crossed(prev, p, 0.918)) bell(ctx, chimeBus, { ...LAST_CHIME, gain: 0.3, decay: 12 })
      prev = p
    },
    stop() {
      for (const s of sources) s.stop()
    },
  }
}
