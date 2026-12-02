import { crossed, db, filter, gain, glide, noise, oscillator, reverb, type Stoppable, wander } from '../../engine/audio/synth'
import { crackle, flyby, impact, resonance, rumble, wind } from '../../engine/audio/textures'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { clamp, keyframes, smoothstep } from '../../engine/mapping'
import { secondsPerYear } from '../../engine/physics/constants'
import { ANDROMEDA, cosmicState, progressAtYearsFromNow } from './model'
import { at, CRUSH_END, CRUSH_START, DURATION_SECONDS } from './moments'
import { riser, tock } from './voices'

// The universe catching fire, in six movements that follow the picture.
//
// 1. Today: a calm, wide chord of resonating air and a glitter of starlight.
//    Andromeda passes with a long low Doppler sweep. The chord sinks as space
//    stretches (like the light reddening) and thins out.
// 2. The turning point: everything fades to nothing. The universe stops, and
//    for a moment so does the sound. It comes back wrong: a flat second and a
//    tritone under the chord, and galaxies rushing in past us, rising in
//    pitch as they come (blueshift).
// 3. One star, alone: near silence, and a clock. It knocks once every time
//    the time left drops tenfold, so it is slow at first (centuries, years,
//    days) and a rattle at the end (fifty powers of ten in the last seconds).
// 4. The sky heats: a roar that opens as it gets hotter, fire, hiss. When the
//    fog closes in (the universe turns opaque at ~3000 K) the sound goes dull
//    and close, as if heard through a wall, until the sky outshines the Sun.
// 5. The star: the roar holds its breath for half a second before the star
//    explodes. After that a pitch that never stops rising (the blueshift)
//    climbs over everything, with a blow at each threshold where matter
//    breaks.
// 6. The crush: all of it swells and screams upward, and is cut dead the
//    instant the sky closes to a point. The last light goes out in silence.

/** Andromeda's close pass, as timeline progress. */
const ANDROMEDA_PASS = progressAtYearsFromNow(ANDROMEDA.pericentreYears)
const ANDROMEDA_MERGED = progressAtYearsFromNow(ANDROMEDA.mergedYears)
/** Length of Andromeda's fly-by. It is loudest halfway through, so it starts half of this before the pass. */
const ANDROMEDA_SECONDS = 9

/** Galaxies falling back toward us: more of them, faster, as the collapse speeds up. */
const INFALL = (() => {
  const list: { at: number; pitch: number; speed: number; seconds: number; pan: number; gain: number }[] = []
  let seed = 5
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let p = at.fallingBack + 0.005; p < at.freezing; p += 0.02 - 0.011 * clamp((p - at.fallingBack) / (at.freezing - at.fallingBack)) + 0.006 * rand()) {
    const k = clamp((p - at.fallingBack) / (at.freezing - at.fallingBack))
    list.push({ at: p, pitch: 350 + 600 * rand() + 400 * k, speed: 0.3 + 0.35 * k, seconds: 4 - 1.6 * k, pan: rand() < 0.5 ? -1 : 1, gain: 0.2 + 0.15 * k })
  }
  return list
})()

/** The blows: each threshold of the collapse lands as one. */
const BLOWS = [
  { at: ANDROMEDA_MERGED, gain: 0.3, pitch: 40, decay: 8, noiseAmount: 0.15, brightness: 300 },
  { at: at.fallingBack, gain: 0.5, pitch: 32, decay: 6, noiseAmount: 0.3, brightness: 600 },
  { at: at.clustersMerge, gain: 0.6, pitch: 40, decay: 5, noiseAmount: 0.6, brightness: 1500 },
  { at: at.sunSurface, gain: 0.7, pitch: 45, decay: 6, noiseAmount: 0.8, brightness: 3000 },
  { at: at.matterBreaks, gain: 0.45, pitch: 42, decay: 4, noiseAmount: 0.7, brightness: 4000 },
  { at: at.starsIgnite, gain: 1.3, pitch: 34, decay: 8, noiseAmount: 1, brightness: 9000 },
  { at: at.nucleiBreak, gain: 0.8, pitch: 40, decay: 4, noiseAmount: 1, brightness: 5000 },
  { at: at.quarks, gain: 0.95, pitch: 34, decay: 4, noiseAmount: 1, brightness: 6500 },
  { at: at.end, gain: 1.1, pitch: 28, decay: 3, noiseAmount: 1, brightness: 8000 },
]

/** How far the endless rise has climbed, in octaves. */
const climbAt = keyframes([
  [at.freezing, 0],
  [0.6, 1],
  [at.starsIgnite, 3.5],
  [at.nucleiBreak, 6],
  [at.quarks, 9],
  [at.end, 13],
  [CRUSH_START, 16],
  [CRUSH_END, 24],
])

/** Hz of the lowpass over everything: closed by the fog, thrown open when the sky outshines the Sun. */
const muffleAt = keyframes([
  [at.fog - 0.02, Math.log(18000)],
  [at.fog, Math.log(380)],
  [at.sunSurface - 0.006, Math.log(520)],
  [at.sunSurface, Math.log(18000)],
])

export const soundtrack: SoundtrackFactory = (ctx, out) => {
  const parts: Stoppable[] = []
  const keep = <T extends Stoppable>(part: T) => {
    parts.push(part)
    return part
  }

  // Everything, reverb tail included, goes through `cut` so the end is true
  // silence, and through `hush` so the planned silences are real ones.
  const cut = gain(ctx, 1)
  cut.connect(out)
  const hush = gain(ctx, 1)
  hush.connect(cut)
  const muffle = filter(ctx, 'lowpass', 18000, 0.5)
  muffle.connect(hush)
  const bus = gain(ctx, 1)
  bus.connect(muffle)
  const space = reverb(ctx, 7, 2.5)
  const wet = gain(ctx, 0.45)
  space.connect(wet).connect(muffle)
  const route = (node: AudioNode, send = 1) => {
    node.connect(bus)
    if (send > 0) node.connect(gain(ctx, send)).connect(space)
  }

  // The chord: A and E in low octaves, sung by air, one voice slightly off
  // so it slowly beats, over a faint pure root.
  const padFilter = filter(ctx, 'lowpass', 500, 0.7)
  const pad = gain(ctx)
  padFilter.connect(pad)
  route(pad)
  const chordAir = keep(resonance(ctx, [55, 82.41, 110, 110.4, 164.81], { q: 55, tilt: -2 }))
  chordAir.out.gain.value = 0.9
  chordAir.out.connect(padFilter)
  const root = keep(oscillator(ctx, 'sine', 55))
  root.connect(gain(ctx, 0.45)).connect(padFilter)

  // The same chord two octaves up: the warmth of the sky as it is today. It
  // thins out as space stretches and never comes back.
  const warmth = keep(resonance(ctx, [220, 329.63, 440, 659.25], { q: 60, tilt: -5 }))
  route(warmth.out)

  // Faint high glitter of starlight, only in the reverb.
  const shimmerFilter = filter(ctx, 'bandpass', 4200, 3)
  keep(wander(ctx, shimmerFilter.detune, 500, 0.4))
  const shimmer = gain(ctx)
  keep(noise(ctx, 'pink')).connect(shimmerFilter).connect(shimmer).connect(space)

  // The ominous turn: a flat second and a tritone against the chord.
  const dissFilter = filter(ctx, 'lowpass', 420, 0.7)
  const diss = gain(ctx)
  dissFilter.connect(diss)
  route(diss)
  const dissonant = keep(resonance(ctx, [58.27, 77.78, 116.54, 155.56], { q: 45, tilt: -3, drift: 0.6 }))
  dissonant.out.gain.value = 1.6
  dissonant.out.connect(dissFilter)

  // The roar of the sky heating up: a surging rumble that opens as it gets hotter.
  const roar = keep(rumble(ctx, 80))
  route(roar.out, 0.3)

  // Fire: crackle that thickens with heat, and a band of flame fluttering irregularly.
  const embers = keep(crackle(ctx, 2500))
  route(embers.out, 0.6)
  const flame = keep(wind(ctx, 900, { whistle: 0.4, gusts: 0.9 }))
  route(flame.out, 0.5)
  const flutter = keep(wander(ctx, flame.out.gain, 0, 7))

  // The hiss of plasma: high rushing wind.
  const plasma = keep(wind(ctx, 6000, { whistle: 0.3, gusts: 0.4 }))
  route(plasma.out, 0.8)

  // A sub-bass weight under the collapse.
  const subOsc = keep(oscillator(ctx, 'sine', 31))
  const sub = gain(ctx)
  subOsc.connect(sub).connect(bus)

  // The pitch that never stops rising.
  const rise = keep(riser(ctx))
  route(rise.out, 0.5)

  // One thin high thread, all that is left in the half second before the star explodes.
  const thread = keep(resonance(ctx, [2093, 3135.96], { q: 90, tilt: -4, drift: 0.2 }))
  thread.out.connect(cut)

  // One-shots go through the reverb too.
  const hits = gain(ctx, 0.7)
  route(hits)

  let prev = 0
  let prevDecade = Infinity
  const update = (p: number) => {
    const s = cosmicState(Math.min(p, 1))
    // 0 today, 1 by the last chapter (log of how much hotter the sky is).
    const heat = clamp(Math.log10(s.temperature / 2.7255) / 14.85, 0, 1)
    // Pitch follows the stretching of light: down while space grows, then up
    // and up as it collapses (compressed so it stays musical).
    const semis = s.a >= 1 ? -7 * Math.log2(s.a) : 30 * (1 - Math.exp(-Math.log2(1 / s.a) / 22))
    const crush = smoothstep(CRUSH_START, CRUSH_END, p)
    const fadeIn = smoothstep(0, 0.02, p)
    // The planned silences: about a second around the turning point, and a
    // held breath before our star explodes.
    const stopped = smoothstep(at.turnaround - 0.014, at.turnaround - 0.003, p) * (1 - smoothstep(at.turnaround + 0.006, at.turnaround + 0.022, p))
    const breath = p < at.starsIgnite ? smoothstep(at.starsIgnite - 0.008, at.starsIgnite - 0.003, p) : 0
    // Alone with one star: the rush of galaxies is over and the sky is not yet glowing.
    const alone = smoothstep(at.freezing - 0.01, at.freezing + 0.01, p) * (1 - smoothstep(0.455, 0.49, p))

    chordAir.tune(semis * 100, 0.3)
    glide(ctx, root.detune, semis * 100, 0.3)
    dissonant.tune(semis * 100, 0.3)
    warmth.tune(semis * 100, 0.3)
    glide(ctx, pad.gain, db(-24) * fadeIn * (1 - 0.75 * alone) * (1 - 0.4 * smoothstep(0.6, 0.95, p)), 0.4)
    glide(ctx, padFilter.frequency, 500 + 2800 * heat, 0.3)
    glide(ctx, warmth.out.gain, db(-31) * fadeIn * (1 - smoothstep(0.06, at.turnaround - 0.02, p)), 0.4)
    // Starlight: today's sky, then again when the galaxies dissolve into a
    // sea of stars, until the fog swallows it.
    const starlight = (1 - smoothstep(0.25, 0.4, p)) + 1.6 * smoothstep(0.405, 0.44, p) * (1 - smoothstep(0.5, at.fog, p))
    glide(ctx, shimmer.gain, db(-30) * fadeIn * starlight, 0.4)
    glide(
      ctx,
      diss.gain,
      db(-27) * smoothstep(at.turnaround + 0.01, at.fallingBack + 0.03, p) * (1 - 0.6 * alone) * (1 - smoothstep(0.55, 0.7, p)),
      0.4,
    )

    // A low unease under the infall, almost gone beside the lone star, then
    // rising steadily in decibels from the first glow of the sky to the end.
    const unease = db(-27) * smoothstep(0.28, 0.4, p) * (1 - 0.85 * alone)
    const furnace = db(-26 + 20 * smoothstep(0.46, 0.97, p)) * smoothstep(0.45, 0.5, p)
    glide(ctx, roar.out.gain, Math.max(unease, furnace), 0.3)
    roar.tone(80 * 2 ** (heat * 7))
    const fire = smoothstep(0.47, 0.54, p) * (1 - 0.5 * smoothstep(0.75, 0.95, p))
    glide(ctx, flame.out.gain, db(-14) * fire, 0.3)
    glide(ctx, flutter.depth, db(-17) * fire, 0.3)
    flame.pitch(700 + 1600 * heat)
    glide(ctx, embers.out.gain, db(-17) * smoothstep(0.455, 0.52, p), 0.3)
    glide(ctx, embers.density, 0.6 + 2.8 * smoothstep(0.45, 0.97, p), 0.3)
    glide(ctx, embers.tone, 1800 + 4000 * heat, 0.3)
    // It arrives when the fog lifts and the sky goes blinding, and keeps growing.
    glide(ctx, plasma.out.gain, db(-21 + 8 * smoothstep(0.6, CRUSH_START, p)) * smoothstep(at.sunSurface - 0.004, at.sunSurface + 0.03, p), 0.3)
    plasma.pitch(5000 - 2500 * heat)
    glide(ctx, sub.gain, db(-19) * smoothstep(0.3, 0.95, p) * (1 - 0.7 * alone), 0.4)
    glide(ctx, subOsc.frequency, 31 * 2 ** (semis / 36), 0.3)

    rise.climb(climbAt(p))
    glide(ctx, rise.out.gain, db(-38 + 20 * smoothstep(0.5, CRUSH_START, p) + 6 * crush) * smoothstep(at.freezing, 0.5, p), 0.3)
    glide(ctx, thread.out.gain, db(-34) * breath, 0.15)

    glide(ctx, muffle.frequency, Math.exp(muffleAt(p)), 0.2)
    // Everything swells as the sky closes in, then stops dead.
    glide(ctx, bus.gain, 1 + 1.6 * crush * crush, 0.15)
    glide(ctx, hush.gain, (1 - stopped) * (1 - 0.95 * breath), 0.25)
    glide(ctx, cut.gain, p >= CRUSH_END ? 0 : 1, 0.01)

    if (crossed(prev, p, ANDROMEDA_PASS - ANDROMEDA_SECONDS / 2 / DURATION_SECONDS)) {
      flyby(ctx, hits, { pitch: 150, speed: 0.22, seconds: ANDROMEDA_SECONDS, pan: -1, gain: 0.5, q: 1.4 })
    }
    for (const f of INFALL) {
      if (crossed(prev, p, f.at)) flyby(ctx, hits, f)
    }
    for (const blow of BLOWS) {
      if (crossed(prev, p, blow.at)) impact(ctx, hits, blow)
    }
    // The clock: one knock each time the time left drops tenfold. Only while
    // watching: scrubbing across decades stays quiet, like the other one-shots.
    const decade = Math.floor(Math.log10(s.yearsLeft * secondsPerYear))
    const watching = p > prev && p - prev < 0.02
    if (watching && decade < prevDecade && p >= at.freezing && p < CRUSH_END) {
      tock(ctx, hits, { gain: db(-9 + 4 * smoothstep(at.freezing, 0.9, p)), pitch: 110 * 2 ** (1.2 * heat) })
    }
    prevDecade = decade
    prev = p
  }

  return {
    update,
    stop: () => {
      for (const part of parts) part.stop()
    },
  }
}
