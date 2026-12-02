import { clamp, smoothstep } from '../../engine/mapping'
import { crossed, db, glide, impact, noise, noiseBuffer, oscillator, reverb } from '../../engine/audio/synth'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { glowLevel } from './HorizonGlow'
import {
  alphaOmega,
  clusterOmega,
  dwarfOmegaAt,
  galaxyOmega,
  h2Omega,
  heliumOmega1,
  heliumOmega2,
  horizonTemperature,
  hydrogenOmega,
  ladder,
  planetOmega,
  planets,
  progressAt,
  progressAtK,
  protonOmega,
  pull,
  pullRatio,
  releaseTime,
  stretchK,
  timeAt,
} from './model'

// Patient, endless dread. A low tone whose partials are stretched further and
// further apart (and slowly sinks) while an endless rising glissando climbs
// above it: the spectrum itself is pulled apart. Each bond creaks as it lets
// go, at the moment it lets go on screen. Nothing resolves: at the last frame
// everything is still rising.

const release = (omega: number) => progressAt(releaseTime(omega))
const P_PROTON = release(protonOmega)
const P_ALPHA = release(alphaOmega)

/** 0 today, 1 at the end: how far the pull has grown, on a log scale, blended with progress. */
function dread(p: number) {
  const lnPull = Math.log(pull(timeAt(p)))
  return 0.55 * p + 0.45 * clamp((lnPull + 6) / 280)
}

type Creak = { at: number; pitch: number; rate: number; seconds: number; gain: number }
type Snap = { at: number; gain: number; brightness: number }

// Every release that creaks, from the same physics that drives the visuals.
const CREAKS: Creak[] = [
  // Cluster galaxies, outermost first: distant, hollow groans.
  ...[2.2, 1.6, 1.1, 0.7, 0.4, 0.15].map((r, i) => ({ at: release(clusterOmega(r)), pitch: 260 - i * 18, rate: 9 + i, seconds: 3.2, gain: 0.5 })),
  // The galaxy, rim to core.
  ...[30, 20, 12, 7, 3, 0].map((r, i) => ({ at: release(galaxyOmega(r)), pitch: 340 - i * 30, rate: 12 + i * 2, seconds: 2.6, gain: 0.55 })),
  // Seven planets, outermost first, each a little higher.
  ...planets.map((pl, i) => ({ at: release(planetOmega(pl.periodDays)), pitch: 900 - i * 70, rate: 22 + i * 3, seconds: 1.6, gain: 0.5 })),
  // The star's layers: deep, long groans.
  ...[1, 0.6, 0.3, 0].map((x, i) => ({ at: release(dwarfOmegaAt(x)), pitch: 150 - i * 20, rate: 6 + i * 2, seconds: 4.5, gain: 0.8 })),
  // Molecule and atoms: short, glassy, high.
  ...[h2Omega, hydrogenOmega, heliumOmega1, heliumOmega2].map((w, i) => ({ at: release(w), pitch: 1800 + i * 300, rate: 45 + i * 10, seconds: 1.2, gain: 0.45 })),
]

// Quark strings snap when stretched to ~1.25 fm: the first at ~0.73 e-folds after
// the protons let go, then every ~ln 2 as each piece doubles (see Nucleus.tsx).
// The sound follows that rhythm with a handful of snaps per generation.
const SNAPS: Snap[] = []
{
  const k0 = stretchK(P_PROTON)
  let seed = 7
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  for (let gen = 0; gen < 6; gen++) {
    const count = Math.min(3 * 2 ** gen, 14)
    for (let i = 0; i < count; i++) {
      const k = 0.73 + gen * Math.LN2 + (rand() - 0.5) * 0.5
      const at = progressAtK(k0 + k)
      if (at < 1) SNAPS.push({ at, gain: 0.35 + 0.25 * rand(), brightness: 3000 + 5000 * rand() })
    }
  }
}

/** Stick-slip creak: a slow sawtooth (each tooth a slip) ringing a resonant body. */
function creak(ctx: BaseAudioContext, out: AudioNode, { pitch, rate, seconds, gain }: Creak) {
  const t = ctx.currentTime
  const env = ctx.createGain()
  env.gain.setValueAtTime(0, t)
  env.gain.linearRampToValueAtTime(gain, t + 0.15)
  env.gain.setValueAtTime(gain, t + seconds * 0.45)
  env.gain.exponentialRampToValueAtTime(1e-4, t + seconds)
  env.connect(out)

  const slip = ctx.createOscillator()
  slip.type = 'sawtooth'
  // The slips speed up as the bond gives, then the last few come slowly.
  slip.frequency.setValueAtTime(rate * 0.6, t)
  slip.frequency.linearRampToValueAtTime(rate * 1.8, t + seconds * 0.5)
  slip.frequency.exponentialRampToValueAtTime(rate * 0.4, t + seconds)
  for (const [ratio, q] of [[1, 14], [1.53, 10]] as const) {
    const body = ctx.createBiquadFilter()
    body.type = 'bandpass'
    body.Q.value = q
    body.frequency.setValueAtTime(pitch * ratio, t)
    body.frequency.exponentialRampToValueAtTime(pitch * ratio * 0.72, t + seconds)
    slip.connect(body).connect(env)
  }
  slip.start(t)
  slip.stop(t + seconds)
  slip.onended = () => env.disconnect()
}

/** A string snapping: a sharp crack with a short ringing tail. */
function snap(ctx: BaseAudioContext, out: AudioNode, { gain, brightness }: Snap) {
  const t = ctx.currentTime
  const src = ctx.createBufferSource()
  src.buffer = noiseBuffer(ctx, 'white')
  const hp = ctx.createBiquadFilter()
  hp.type = 'bandpass'
  hp.Q.value = 3
  hp.frequency.setValueAtTime(brightness, t)
  hp.frequency.exponentialRampToValueAtTime(brightness * 0.3, t + 0.4)
  const env = ctx.createGain()
  env.gain.setValueAtTime(gain, t)
  env.gain.exponentialRampToValueAtTime(1e-4, t + 0.45)
  src.connect(hp).connect(env).connect(out)
  src.start(t, Math.random() * 4)
  src.stop(t + 0.5)
  src.onended = () => env.disconnect()
}

const SHEPARD = 7
const SHEPARD_BASE = 27.5

export const sound: SoundtrackFactory = (ctx, out) => {
  const bus = ctx.createGain()
  bus.connect(out)
  // A ducking stage after everything, for the silence when the protons tear.
  const duck = ctx.createGain()
  duck.connect(bus)
  const space = reverb(ctx, 7, 2.5)
  const wet = ctx.createGain()
  wet.gain.value = db(-6)
  space.connect(wet).connect(duck)
  const send = ctx.createGain()
  send.connect(space)
  send.connect(duck)

  // --- The stretched tone: partials at f0 * n^(1 + stretch), slowly sinking.
  const toneFilter = ctx.createBiquadFilter()
  toneFilter.type = 'lowpass'
  toneFilter.Q.value = 0.7
  const toneGain = ctx.createGain()
  toneGain.gain.value = 0
  toneFilter.connect(toneGain).connect(duck)
  toneGain.connect(space)
  const partials = [1, 2, 3, 4, 5].map((n) => {
    const osc = oscillator(ctx, n === 1 ? 'sawtooth' : 'triangle', 41.2 * n)
    const g = ctx.createGain()
    g.gain.value = (n === 1 ? 0.5 : 0.7) / n
    osc.connect(g).connect(toneFilter)
    return { n, osc }
  })
  // A twin of the fundamental that drifts out of tune: slow beating that grows rough.
  const twin = oscillator(ctx, 'sawtooth', 41.2)
  const twinGain = ctx.createGain()
  twinGain.gain.value = 0.4
  twin.connect(twinGain).connect(toneFilter)

  // --- Endless rising glissando (Shepard-Risset): octave-spaced sines under a fixed bell.
  const shepardGain = ctx.createGain()
  shepardGain.gain.value = 0
  shepardGain.connect(duck)
  shepardGain.connect(space)
  const shepard = Array.from({ length: SHEPARD }, () => {
    const osc = oscillator(ctx, 'sine', 110)
    const g = ctx.createGain()
    g.gain.value = 0
    osc.connect(g).connect(shepardGain)
    return { osc, g, last: 0 }
  })

  // --- The pull itself: wind whose pitch and force follow the growing pull.
  const wind = noise(ctx, 'pink')
  const windFilter = ctx.createBiquadFilter()
  windFilter.type = 'bandpass'
  windFilter.Q.value = 1.6
  const windGain = ctx.createGain()
  windGain.gain.value = 0
  wind.connect(windFilter).connect(windGain).connect(duck)
  windGain.connect(space)
  // Slow gusts, a few seconds apart.
  const gust = oscillator(ctx, 'sine', 0.13)
  const gustDepth = ctx.createGain()
  gust.connect(gustDepth).connect(windGain.gain)

  // --- Strain: a thin, rising whine while the next bond is being stretched.
  const strain = oscillator(ctx, 'sawtooth', 200)
  const strain2 = oscillator(ctx, 'sawtooth', 200, 9)
  const strainFilter = ctx.createBiquadFilter()
  strainFilter.type = 'bandpass'
  strainFilter.Q.value = 9
  const strainGain = ctx.createGain()
  strainGain.gain.value = 0
  strain.connect(strainFilter)
  strain2.connect(strainFilter)
  strainFilter.connect(strainGain).connect(send)

  // --- A star being emptied: deep roaring rumble.
  const roar = noise(ctx, 'brown')
  const roarFilter = ctx.createBiquadFilter()
  roarFilter.type = 'lowpass'
  roarFilter.frequency.value = 220
  const roarGain = ctx.createGain()
  roarGain.gain.value = 0
  roar.connect(roarFilter).connect(roarGain).connect(duck)
  roarGain.connect(space)

  // --- The glowing sky: a high, airy hiss that brightens with its temperature.
  const sky = noise(ctx, 'white')
  const skyFilter = ctx.createBiquadFilter()
  skyFilter.type = 'highpass'
  const skyGain = ctx.createGain()
  skyGain.gain.value = 0
  sky.connect(skyFilter).connect(skyGain).connect(send)

  const sources: (AudioScheduledSourceNode)[] = [...partials.map((x) => x.osc), twin, ...shepard.map((s) => s.osc), wind, gust, strain, strain2, roar, sky]
  let prev = 0

  return {
    update(p) {
      const d = dread(p)
      const t = timeAt(p)
      // The last stretch keeps climbing right up to the final frame.
      const climb = 7 * smoothstep(0.9, 1, p)

      // Stretched tone: sinks a quarter octave and its overtones spread apart.
      const f0 = 41.2 * 2 ** (-0.3 * d)
      const stretch = 0.1 * d ** 1.4
      for (const { n, osc } of partials) glide(ctx, osc.frequency, f0 * n ** (1 + stretch), 0.3)
      glide(ctx, twin.frequency, f0, 0.3)
      glide(ctx, twin.detune, 3 + 70 * d * d, 0.3)
      glide(ctx, toneFilter.frequency, 140 + 1400 * d * d, 0.4)
      glide(ctx, toneGain.gain, db(-16 + 6 * d), 0.4)

      // Shepard: accelerating climb, about 5.5 octaves over the film.
      const phase = 2.5 * p + 3 * p * p
      for (let i = 0; i < SHEPARD; i++) {
        const s = shepard[i]
        const x = (((i + phase) % SHEPARD) + SHEPARD) % SHEPARD
        const f = SHEPARD_BASE * 2 ** x
        if (Math.abs(x - s.last) > 1) {
          s.osc.frequency.cancelScheduledValues(ctx.currentTime)
          s.osc.frequency.setValueAtTime(f, ctx.currentTime)
        } else {
          glide(ctx, s.osc.frequency, f, 0.1)
        }
        s.last = x
        const bell = Math.exp(-0.5 * ((x - 3.6) / 1.1) ** 2)
        glide(ctx, s.g.gain, bell * 0.2, 0.1)
      }
      glide(ctx, shepardGain.gain, db(-30 + 12 * d + climb), 0.4)

      // Wind: higher and stronger as the pull grows.
      glide(ctx, windFilter.frequency, 180 * 2 ** (4 * d), 0.4)
      const windLevel = db(-28 + 14 * d + climb)
      glide(ctx, windGain.gain, windLevel, 0.4)
      glide(ctx, gustDepth.gain, windLevel * 0.5, 0.4)

      // Strain on whatever is next to break: rises over the last two decades of the pull ratio.
      const next = ladder.find((step) => step.gone > t) ?? ladder[ladder.length - 1]
      const rise = clamp((Math.log10(Math.max(pullRatio(t, next.omega), 1e-30)) + 2) / 2)
      const strainF = 160 * 2 ** (2.2 * rise + 2 * d)
      glide(ctx, strain.frequency, strainF, 0.25)
      glide(ctx, strain2.frequency, strainF, 0.25)
      glide(ctx, strainFilter.frequency, strainF * (2 + 3 * rise), 0.25)
      glide(ctx, strainGain.gain, db(-34 + 10 * d + climb) * rise ** 1.5, 0.25)

      // The star roars while its layers pour off (surface 0.565 to core 0.609).
      const roarLevel = smoothstep(0.55, 0.58, p) * (1 - smoothstep(0.61, 0.64, p))
      glide(ctx, roarGain.gain, roarLevel * db(-6), 0.3)
      glide(ctx, roarFilter.frequency, 140 + 400 * roarLevel, 0.3)

      // The sky sizzles once it glows.
      const glow = glowLevel(horizonTemperature(t)) / 0.3
      glide(ctx, skyGain.gain, glow * db(-30), 0.4)
      glide(ctx, skyFilter.frequency, 9000 - 6000 * glow, 0.4)

      // When the protons tear, everything drops out for a breath, then returns rising.
      const silence = smoothstep(P_PROTON, P_PROTON + 0.002, p) * (1 - smoothstep(P_PROTON + 0.008, P_PROTON + 0.02, p))
      glide(ctx, duck.gain, 1 - 0.94 * silence, silence > 0.5 ? 0.05 : 0.3)

      for (const c of CREAKS) if (crossed(prev, p, c.at)) creak(ctx, send, c)
      for (const s of SNAPS) if (crossed(prev, p, s.at)) snap(ctx, send, s)
      if (crossed(prev, p, P_ALPHA)) impact(ctx, send, { gain: 0.5, pitch: 38, decay: 5, noiseAmount: 0.6, brightness: 900 })
      if (crossed(prev, p, P_PROTON)) impact(ctx, bus, { gain: 0.6, pitch: 30, decay: 6, noiseAmount: 0.9, brightness: 2400 })
      prev = p
    },
    stop() {
      for (const s of sources) s.stop()
    },
  }
}
