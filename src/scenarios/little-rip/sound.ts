import { clamp, keyframes, smoothstep } from '../../engine/mapping'
import { crossed, db, filter, gain, glide, noise, oscillator, reverb, type Stoppable, wander } from '../../engine/audio/synth'
import { crackle, creak, flyby, impact, resonance, rumble, wind } from '../../engine/audio/textures'
import type { SoundtrackFactory } from '../../engine/audio/types'
import { whiteOut } from './HorizonGlow'
import {
  alphaOmega,
  clusterOmega,
  dwarfOmegaAt,
  galaxyOmega,
  h2Omega,
  heliumOmega1,
  heliumOmega2,
  horizonRadius,
  horizonTemperature,
  hydrogenOmega,
  ladder,
  planetOmega,
  planets,
  progressAt,
  protonOmega,
  pull,
  pullRatio,
  releaseTime,
  swell,
  timeAt,
} from './model'
import { stringSnaps } from './Nucleus'
import { pew, pluck } from './plucks'

// Patient, endless dread, and it starts almost silent. A low tone, sung by
// resonating air, whose overtones are pulled further and further apart while
// an endless rising glissando of howling wind climbs above it. Everything
// that is held together sings until the pull wins: the planets are a chord
// tuned to their real orbits, each note sagging as its orbit swells and
// snapping off like a wire when it lets go. The sky roars when it ignites.
// Three times the sound is taken away on purpose: after the star is gone,
// after the sky blinds, and as the edge of the visible universe closes on the
// last proton, so that the first quark string breaks in near silence. Nothing
// resolves: at the last frame everything is still rising.

const release = (omega: number) => progressAt(releaseTime(omega))
const P_CORE = release(dwarfOmegaAt(0))
const P_ALPHA = release(alphaOmega)
const P_PROTON = release(protonOmega)

/** Where on the timeline something that only ever grows first passes a mark. */
function firstProgress(passed: (p: number) => boolean) {
  let lo = 0
  let hi = 1
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2
    if (passed(mid)) hi = mid
    else lo = mid
  }
  return hi
}

/** The sky at its most blinding, just past the brightness of the Sun's surface. */
const P_WHITE = firstProgress((p) => horizonTemperature(timeAt(p)) > 7000)
/** The horizon sweeps in past the camera, which sits about 8 fm from the proton. */
const P_WALL = firstProgress((p) => horizonRadius(p) < 8.2)
/** The horizon, by now far smaller than the proton, winks out. */
const P_GONE = firstProgress((p) => horizonRadius(p) < 0.1)

/** 0 today, 1 at the end: how far the pull has grown, on a log scale, blended with progress. */
function dread(p: number) {
  const lnPull = Math.log(pull(timeAt(p)))
  return 0.55 * p + 0.45 * clamp((lnPull + 6) / 280)
}

/** Overall loudness in dB: a lonely, nearly silent start that never stops building. */
const loudness = keyframes([
  [0, -12],
  [0.14, -10],
  [0.4, -8],
  [0.52, -4],
  [0.72, -2],
  [0.9, 0],
  [1, 3],
])

type Creak = { at: number; pitch: number; rate: number; seconds: number; gain: number }

// Slow gravity lets go with a groan, like a ship's timber, at the moment it lets go on screen.
const CREAKS: Creak[] = [
  // Cluster galaxies, outermost first: distant, hollow groans.
  ...[2.2, 1.6, 1.1, 0.7, 0.4, 0.15].map((r, i) => ({ at: release(clusterOmega(r)), pitch: 260 - i * 18, rate: 9 + i, seconds: 3.2, gain: 0.5 })),
  // The galaxy, rim to core.
  ...[30, 20, 12, 7, 3, 0].map((r, i) => ({ at: release(galaxyOmega(r)), pitch: 340 - i * 30, rate: 12 + i * 2, seconds: 2.6, gain: 0.55 })),
  // The star's layers: deep, long groans.
  ...[1, 0.6, 0.3].map((x, i) => ({ at: release(dwarfOmegaAt(x)), pitch: 150 - i * 20, rate: 6 + i * 2, seconds: 4.5, gain: 0.8 })),
]

type Orbit = { omega: number; hz: number; from: number; level: number; ring: number }

// Things in orbit sing at a pitch set by how fast they go round.
const ORBITS = [
  // Seven planets, pitched in the true ratios of their years (TRAPPIST-1's
  // near-resonant chain), the outermost at 110 Hz.
  ...planets.map(
    (planet): Orbit => ({
      omega: planetOmega(planet.periodDays),
      hz: (110 * planets[6].periodDays) / planet.periodDays,
      from: 0.395,
      level: -25,
      ring: 4.5,
    }),
  ),
  // A molecule's bond and three electrons. Their real pitches span far too
  // wide a range to hear together, so the ratios are squeezed (square root).
  ...[h2Omega, hydrogenOmega, heliumOmega1, heliumOmega2].map(
    (omega): Orbit => ({ omega, hz: 1320 * Math.sqrt(omega / hydrogenOmega), from: 0.648, level: -30, ring: 2.5 }),
  ),
].map((orbit) => ({ ...orbit, at: release(orbit.omega) }))

const SHEPARD = 7
const SHEPARD_BASE = 27.5

export const sound: SoundtrackFactory = (ctx, out) => {
  const parts: Stoppable[] = []
  const keep = <T extends Stoppable>(part: T) => {
    parts.push(part)
    return part
  }
  const bus = gain(ctx, db(loudness(0)))
  bus.connect(out)
  const space = reverb(ctx, 7, 2.5)
  space.connect(gain(ctx, db(-6))).connect(bus)
  // Everything continuous passes through `duck` on its way in, so the film
  // can fall silent while the hall still rings. `muffle` is the deafness
  // after the sky's flash.
  const duck = gain(ctx, 1)
  const muffle = filter(ctx, 'lowpass', 20000, 0.5)
  duck.connect(muffle)
  muffle.connect(bus)
  muffle.connect(space)
  // The few sounds that must cut through a silence skip it.
  const direct = gain(ctx, 1)
  direct.connect(bus)
  direct.connect(space)

  // --- The stretched tone: partials at f0 * n^(1 + stretch), slowly sinking,
  // sung by air with a faint pure fundamental under them.
  const toneFilter = filter(ctx, 'lowpass', 140, 0.7)
  const toneGain = gain(ctx)
  toneFilter.connect(toneGain).connect(duck)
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

  // --- Strain: a thin friction squeal, rising while the next bond is being stretched.
  const strainFilter = filter(ctx, 'lowpass', 2000, 0.7)
  const strainGain = gain(ctx)
  const squeal = keep(resonance(ctx, [200, 200 * 1.01], { q: 120, tilt: 0, drift: 0.8, rate: 2 }))
  squeal.out.gain.value = 2
  squeal.out.connect(strainFilter).connect(strainGain).connect(duck)

  // --- Orbits: each a note of singing air with a faint pure tone inside it.
  const orbits = ORBITS.map((orbit) => {
    const air = keep(resonance(ctx, [orbit.hz], { q: 90, tilt: 0, drift: 0.6, rate: 0.35 }))
    const tone = keep(oscillator(ctx, 'sine', orbit.hz))
    tone.connect(gain(ctx, 0.5)).connect(air.out)
    air.out.connect(duck)
    return { ...orbit, air, tone }
  })

  // --- A star being emptied: deep roaring rumble.
  const roar = keep(rumble(ctx, 220))
  roar.out.connect(duck)

  // --- The glowing sky: embers sizzle, then the whole sky roars like a furnace.
  const sizzle = keep(crackle(ctx, 6000))
  sizzle.out.connect(duck)
  const furnace = keep(wind(ctx, 300, { whistle: 0.25, gusts: 0.5 }))
  furnace.out.connect(direct)
  const furnaceLow = keep(rumble(ctx, 180))
  furnaceLow.out.connect(direct)
  const hiss = keep(wind(ctx, 8000, { whistle: 0.2, gusts: 0.4 }))
  hiss.out.connect(duck)
  // Ears ring after the flash, as eyes swim.
  const ringing = keep(oscillator(ctx, 'sine', 5300))
  const ringingGain = gain(ctx)
  ringing.connect(ringingGain).connect(direct)

  // --- The closing horizon: a glass tone that climbs as the shell shrinks.
  const horizon = keep(resonance(ctx, [55, 82.5], { q: 80, tilt: -3, drift: 0.5, rate: 0.5 }))
  const horizonTone = keep(oscillator(ctx, 'sine', 55))
  horizonTone.connect(gain(ctx, 0.35)).connect(horizon.out)
  horizon.out.connect(direct)

  // --- The cascade: far too many breaks to hear one by one.
  const breaking = keep(crackle(ctx, 2500))
  breaking.out.connect(duck)

  // The same breaks the scene draws, in order.
  const snaps = stringSnaps()
  const firstWatched = snaps.find((s) => s.distance < 1)
  let cursor = 0
  let lastPew = 0
  let prev = 0

  return {
    update(p) {
      const d = dread(p)
      const t = timeAt(p)
      const now = ctx.currentTime
      // The last stretch keeps climbing right up to the final frame.
      const climb = 8 * smoothstep(0.9, 1, p)
      glide(ctx, bus.gain, db(loudness(p)), 0.5)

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
            param.cancelScheduledValues(now)
            param.setValueAtTime(f, now)
          } else {
            glide(ctx, param, f, 0.1)
          }
        }
        s.last = x
        const bell = Math.exp(-0.5 * ((x - 3.6) / 1.1) ** 2)
        glide(ctx, s.g.gain, bell * 0.2, 0.1)
      }
      // It is not there at the start: the wind arrives as the clusters let go.
      const arrived = smoothstep(0.06, 0.2, p)
      glide(ctx, shepardGain.gain, arrived * db(-30 + 12 * d + climb), 0.4)

      // Wind: higher and stronger as the pull grows.
      gale.pitch(180 * 2 ** (4 * d), 0.4)
      glide(ctx, gale.out.gain, (0.25 + 0.75 * arrived) * db(-31 + 14 * d + climb), 0.4)

      // Strain on whatever is next to break: rises over the last two decades of the pull ratio.
      const next = ladder.find((step) => step.gone > t) ?? ladder[ladder.length - 1]
      const rise = clamp((Math.log10(Math.max(pullRatio(t, next.omega), 1e-30)) + 2) / 2)
      const strainF = 160 * 2 ** (2.2 * rise + 2 * d)
      squeal.pitch(0, strainF, 0.25)
      squeal.pitch(1, strainF * 1.01, 0.25)
      glide(ctx, strainFilter.frequency, strainF * (2 + 3 * rise), 0.25)
      glide(ctx, strainGain.gain, db(-32 + 10 * d + climb) * rise ** 1.5, 0.25)

      // Orbits: an orbit that swells goes round more slowly (as 1 / size^2),
      // so its note sags, most of all in the last second before it lets go.
      for (const orbit of orbits) {
        const held = p < orbit.at
        const size = swell(pullRatio(t, orbit.omega))
        const hz = orbit.hz / (size * size)
        orbit.air.pitch(0, hz, 0.1)
        glide(ctx, orbit.tone.frequency, hz, 0.1)
        const level = held ? smoothstep(orbit.from, orbit.from + 0.03, p) * db(orbit.level) * (110 / orbit.hz) ** 0.25 : 0
        glide(ctx, orbit.air.out.gain, level, held ? 0.8 : 0.04)
        // Let go: the note snaps off like a wire, from the pitch it had sagged to.
        if (crossed(prev, p, orbit.at)) pluck(ctx, duck, { hz, gain: 0.5 * (110 / orbit.hz) ** 0.3, seconds: orbit.ring })
      }

      // The star roars while its layers pour off (surface 0.565 to core 0.609).
      const roarLevel = smoothstep(0.55, 0.58, p) * (1 - smoothstep(P_CORE, P_CORE + 0.006, p))
      glide(ctx, roar.out.gain, roarLevel * db(-7), 0.3)
      roar.tone(140 + 400 * roarLevel)

      // The sky: embers, then a furnace in every direction, then the eye and ear recover.
      const kelvin = horizonTemperature(t)
      const logK = Math.log10(Math.max(kelvin, 1e-40))
      const ember = smoothstep(2.75, 3.3, logK) * (1 - smoothstep(0.79, 0.83, p))
      const white = whiteOut(kelvin)
      glide(ctx, sizzle.out.gain, ember * db(-27), 0.4)
      glide(ctx, sizzle.tone, 7000 - 3500 * white, 0.4)
      glide(ctx, sizzle.density, 0.7 + 1.8 * white, 0.4)
      glide(ctx, furnace.out.gain, white ** 1.5 * db(-4), 0.25)
      furnace.pitch(260 * 2 ** (3.2 * white), 0.25)
      glide(ctx, furnaceLow.out.gain, white ** 2 * db(-5), 0.25)
      glide(ctx, hiss.out.gain, ember * (1 - white) * smoothstep(3.3, 4.2, logK) * db(-36), 0.4)
      const deaf = smoothstep(P_WHITE - 0.002, P_WHITE + 0.004, p) * (1 - smoothstep(P_WHITE + 0.008, P_WHITE + 0.05, p))
      glide(ctx, ringingGain.gain, deaf * db(-37), 0.3)
      glide(ctx, muffle.frequency, 20000 * 0.03 ** deaf, 0.3)

      // The horizon: silent while far off, a rising glass note as it closes,
      // cut off when it shrinks to nothing.
      const radius = horizonRadius(p)
      const closeness = clamp(Math.log(140 / radius) / Math.log(140 / 0.1))
      const horizonHz = 55 * 2 ** (5 * closeness)
      horizon.pitch(0, horizonHz, 0.15)
      horizon.pitch(1, horizonHz * 1.5, 0.15)
      glide(ctx, horizonTone.frequency, horizonHz, 0.15)
      const open = p < P_GONE ? 1 : 0
      glide(ctx, horizon.out.gain, open * smoothstep(0, 0.25, closeness) * db(-35 + 13 * closeness), open ? 0.3 : 0.03)

      // The cascade thickens into a continuous crackle of breaking.
      const cascade = smoothstep(P_GONE, 1, p)
      glide(ctx, breaking.out.gain, cascade * db(-27 + 12 * cascade), 0.3)
      glide(ctx, breaking.density, 0.5 + 3 * cascade * cascade, 0.3)
      glide(ctx, breaking.tone, 2200 + 4500 * cascade, 0.3)

      // The silences. After the star's core goes; while the sky blinds; and from
      // the moment the horizon passes the camera, when nothing out there can
      // reach it any more, until after the horizon itself is gone.
      const afterStar = smoothstep(P_CORE + 0.004, P_CORE + 0.014, p) * (1 - smoothstep(0.638, 0.66, p))
      const cutOff = smoothstep(P_WALL, P_PROTON + 0.006, p) * (1 - smoothstep(P_GONE + 0.006, P_GONE + 0.04, p))
      glide(ctx, duck.gain, (1 - 0.97 * afterStar) * (1 - 0.55 * white) * (1 - 0.97 * cutOff), 0.3)

      for (const c of CREAKS) if (crossed(prev, p, c.at)) creak(ctx, duck, c)
      if (crossed(prev, p, P_CORE)) impact(ctx, direct, { gain: 0.8, pitch: 32, decay: 4.5, noiseAmount: 0.8, brightness: 1400 })
      if (crossed(prev, p, P_ALPHA)) impact(ctx, duck, { gain: 0.5, pitch: 38, decay: 5, noiseAmount: 0.6, brightness: 900 })
      // The wall of the horizon rushes in past the camera (closest half way through).
      if (crossed(prev, p, P_WALL - 1.6 / 120)) flyby(ctx, direct, { gain: 0.5, seconds: 3.2, pitch: 260, speed: 0.5, q: 1.4 })
      if (crossed(prev, p, P_PROTON)) impact(ctx, direct, { gain: 0.3, pitch: 30, decay: 4, noiseAmount: 0.3, brightness: 500 })

      // Quark strings, each crack at the frame its string breaks on screen.
      if (p < prev || p - prev >= 0.02) {
        cursor = snaps.findIndex((s) => s.at > p)
        if (cursor < 0) cursor = snaps.length
      }
      for (; cursor < snaps.length && snaps[cursor].at <= p; cursor++) {
        const s = snaps[cursor]
        if (s === firstWatched) {
          // The peak: the one proton the film has been watching tears, in silence.
          impact(ctx, direct, { gain: 0.9, pitch: 36, decay: 6, noiseAmount: 0.5, brightness: 2600 })
          pew(ctx, direct, { gain: 0.9, rate: 0.55 })
          pew(ctx, direct, { gain: 0.6, rate: 1 })
        } else if (s.distance < 1 && p < P_GONE + 0.01) {
          // Its other two strings, moments later.
          pew(ctx, direct, { gain: 0.7, rate: 0.7 + 0.3 * Math.random() })
          pluck(ctx, direct, { hz: 70 + 30 * Math.random(), gain: 0.4, seconds: 2.5, sag: 0.6 })
        } else if (now - lastPew > 0.03) {
          // Later there are hundreds a second: play as many as can be told apart.
          lastPew = now
          const near = 1 / (1 + s.distance / 6)
          pew(ctx, duck, { gain: 0.1 + 0.28 * near, rate: 0.8 + 1.4 * Math.random() ** 2 + cascade, pan: Math.random() * 1.6 - 0.8 })
        }
      }
      prev = p
    },
    stop() {
      for (const part of parts) part.stop()
    },
  }
}
