import { clamp, smoothstep } from '../../engine/mapping'
import { crossed, db, filter, gain, glide, noise, noiseBuffer, oscillator, reverb, type Stoppable, wander } from '../../engine/audio/synth'
import { crackle, creak, impact, resonance, rumble, wind } from '../../engine/audio/textures'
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

// Patient, endless dread. A low tone, sung by resonating air, whose partials
// are stretched further and further apart (and slowly sinks) while an
// endless rising glissando of howling wind tones climbs above it: the
// spectrum itself is pulled apart. A wind that grows with the pull; a thin
// friction squeal on whatever is about to break; each bond creaks like a
// ship's timber as it lets go, at the moment it lets go on screen. Nothing
// resolves: at the last frame everything is still rising.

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
  const parts: Stoppable[] = []
  const keep = <T extends Stoppable>(part: T) => {
    parts.push(part)
    return part
  }
  const bus = gain(ctx, 1)
  bus.connect(out)
  // A ducking stage after everything, for the silence when the protons tear.
  const duck = gain(ctx, 1)
  duck.connect(bus)
  const space = reverb(ctx, 7, 2.5)
  const wet = gain(ctx, db(-6))
  space.connect(wet).connect(duck)
  const send = gain(ctx, 1)
  send.connect(space)
  send.connect(duck)

  // --- The stretched tone: partials at f0 * n^(1 + stretch), slowly sinking,
  // sung by air with a faint pure fundamental under them.
  const toneFilter = filter(ctx, 'lowpass', 140, 0.7)
  const toneGain = gain(ctx)
  toneFilter.connect(toneGain).connect(duck)
  toneGain.connect(space)
  const PARTIALS = [1, 2, 3, 4, 5]
  const partials = keep(resonance(ctx, PARTIALS.map((n) => 41.2 * n), { q: 50, tilt: -4, drift: 0.4 }))
  partials.out.gain.value = 1.3
  partials.out.connect(toneFilter)
  const fundamental = keep(oscillator(ctx, 'sine', 41.2))
  fundamental.connect(gain(ctx, 0.4)).connect(toneFilter)
  // A twin of the fundamental that drifts out of tune: slow beating that grows rough.
  const twin = keep(oscillator(ctx, 'triangle', 41.2))
  twin.connect(gain(ctx, 0.25)).connect(toneFilter)

  // --- Endless rising glissando (Shepard-Risset): octave-spaced bands of
  // howling wind under a fixed bell.
  const shepardGain = gain(ctx)
  shepardGain.connect(duck)
  shepardGain.connect(space)
  const howl = keep(noise(ctx, 'pink'))
  const shepard = Array.from({ length: SHEPARD }, () => {
    const band = filter(ctx, 'bandpass', 110, 30)
    const g = gain(ctx)
    howl.connect(band).connect(gain(ctx, 8)).connect(g).connect(shepardGain)
    const osc = keep(oscillator(ctx, 'sine', 110))
    osc.connect(gain(ctx, 0.15)).connect(g)
    keep(wander(ctx, band.detune, 15, 1.1))
    return { band, osc, g, last: 0 }
  })

  // --- The pull itself: wind whose pitch and force follow the growing pull.
  const gale = keep(wind(ctx, 180, { whistle: 0.9, gusts: 0.8 }))
  gale.out.connect(duck)
  gale.out.connect(space)

  // --- Strain: a thin friction squeal, rising while the next bond is being stretched.
  const strainFilter = filter(ctx, 'lowpass', 2000, 0.7)
  const strainGain = gain(ctx)
  const squeal = keep(resonance(ctx, [200, 200 * 1.01], { q: 120, tilt: 0, drift: 0.8, rate: 2 }))
  squeal.out.gain.value = 2
  squeal.out.connect(strainFilter).connect(strainGain).connect(send)

  // --- A star being emptied: deep roaring rumble.
  const roar = keep(rumble(ctx, 220))
  roar.out.connect(duck)
  roar.out.connect(space)

  // --- The glowing sky: a high, airy sizzle that brightens with its temperature.
  const sky = keep(crackle(ctx, 6000))
  sky.out.connect(send)
  const skyHiss = keep(wind(ctx, 8000, { whistle: 0.2, gusts: 0.4 }))
  skyHiss.out.connect(send)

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
      PARTIALS.forEach((n, i) => partials.pitch(i, f0 * n ** (1 + stretch), 0.3))
      glide(ctx, fundamental.frequency, f0, 0.3)
      glide(ctx, twin.frequency, f0, 0.3)
      glide(ctx, twin.detune, 3 + 70 * d * d, 0.3)
      glide(ctx, toneFilter.frequency, 140 + 1400 * d * d, 0.4)
      glide(ctx, toneGain.gain, db(-19 + 6 * d), 0.4)

      // Shepard: accelerating climb, about 5.5 octaves over the film.
      const phase = 2.5 * p + 3 * p * p
      for (let i = 0; i < SHEPARD; i++) {
        const s = shepard[i]
        const x = (((i + phase) % SHEPARD) + SHEPARD) % SHEPARD
        const f = SHEPARD_BASE * 2 ** x
        for (const param of [s.osc.frequency, s.band.frequency]) {
          if (Math.abs(x - s.last) > 1) {
            param.cancelScheduledValues(ctx.currentTime)
            param.setValueAtTime(f, ctx.currentTime)
          } else {
            glide(ctx, param, f, 0.1)
          }
        }
        s.last = x
        const bell = Math.exp(-0.5 * ((x - 3.6) / 1.1) ** 2)
        glide(ctx, s.g.gain, bell * 0.2, 0.1)
      }
      glide(ctx, shepardGain.gain, db(-30 + 12 * d + climb), 0.4)

      // Wind: higher and stronger as the pull grows.
      gale.pitch(180 * 2 ** (4 * d), 0.4)
      glide(ctx, gale.out.gain, db(-31 + 14 * d + climb), 0.4)

      // Strain on whatever is next to break: rises over the last two decades of the pull ratio.
      const next = ladder.find((step) => step.gone > t) ?? ladder[ladder.length - 1]
      const rise = clamp((Math.log10(Math.max(pullRatio(t, next.omega), 1e-30)) + 2) / 2)
      const strainF = 160 * 2 ** (2.2 * rise + 2 * d)
      squeal.pitch(0, strainF, 0.25)
      squeal.pitch(1, strainF * 1.01, 0.25)
      glide(ctx, strainFilter.frequency, strainF * (2 + 3 * rise), 0.25)
      glide(ctx, strainGain.gain, db(-32 + 10 * d + climb) * rise ** 1.5, 0.25)

      // The star roars while its layers pour off (surface 0.565 to core 0.609).
      const roarLevel = smoothstep(0.55, 0.58, p) * (1 - smoothstep(0.61, 0.64, p))
      glide(ctx, roar.out.gain, roarLevel * db(-8), 0.3)
      roar.tone(140 + 400 * roarLevel)

      // The sky sizzles once it glows.
      const glow = glowLevel(horizonTemperature(t)) / 0.3
      glide(ctx, sky.out.gain, glow * db(-26), 0.4)
      glide(ctx, sky.tone, 9000 - 6000 * glow, 0.4)
      glide(ctx, sky.density, 0.8 + 1.5 * glow, 0.4)
      glide(ctx, skyHiss.out.gain, glow * db(-34), 0.4)
      skyHiss.pitch(9000 - 5000 * glow, 0.4)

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
      for (const part of parts) part.stop()
    },
  }
}
