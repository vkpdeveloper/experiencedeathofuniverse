import { getAudio, useSound } from '../engine/audio/context'
import { db, gain, glide, reverb } from '../engine/audio/synth'
import { impact, resonance, rumble, wind } from '../engine/audio/textures'
import type { SoundtrackFactory } from '../engine/audio/types'
import { smoothstep } from '../engine/mapping'
import { act, DURATION, fallAt, HORIZON_AT, lineAt, LINES, OPEN, talkAt } from './story'

// The star hums a warm chord, and each line she says strikes one soft note:
// a slow walk down the scale that comes home on her last one. Under her the
// hole rumbles, louder as she drifts in. When she lets go her chord slides
// down in pitch (her light redshifting), gas rushes, and the hole booms as
// it takes her. Then nothing.

const CHORD = [146.83, 220, 293.66, 369.99]
const NOTES = [739.99, 659.25, 587.33, 493.88, 440, 293.66]

export const introSound: SoundtrackFactory = (ctx, out) => {
  const hall = reverb(ctx, 5, 3)
  const send = gain(ctx, 0.35)
  send.connect(hall).connect(out)

  const hum = resonance(ctx, CHORD, { q: 40, tilt: -4 })
  const deep = rumble(ctx, 85)
  const rush = wind(ctx, 420, { whistle: 0.3 })
  for (const layer of [hum, rush]) {
    layer.out.connect(out)
    layer.out.connect(send)
  }
  deep.out.connect(out)

  /** One struck note, like a soft bell. */
  const strike = (hz: number) => {
    const t = ctx.currentTime
    const env = gain(ctx)
    env.gain.setValueAtTime(0, t)
    env.gain.linearRampToValueAtTime(db(-15), t + 0.006)
    env.gain.exponentialRampToValueAtTime(1e-4, t + 2.4)
    env.connect(out)
    env.connect(send)
    for (const [ratio, level] of [[1, 1], [2, 0.28], [3.01, 0.1]]) {
      const osc = ctx.createOscillator()
      osc.frequency.value = hz * ratio
      osc.connect(gain(ctx, level)).connect(env)
      osc.start(t)
      osc.stop(t + 2.5)
      if (ratio === 1) osc.onended = () => env.disconnect()
    }
  }

  // Sound can start late (it needs a first tap): whatever line is up then gets its note.
  let line = -2
  let last = 0

  return {
    update(progress) {
      const t = progress * DURATION
      const talk = talkAt(t)
      const fall = fallAt(t)
      const since = t - HORIZON_AT
      const awake = smoothstep(0.2, OPEN, t)
      const taken = since > 0 ? Math.exp(-since * 2.5) : 1

      glide(ctx, hum.out.gain, db(-29 + 7 * act(t).speak) * awake * (1 - smoothstep(0.7, 1, fall)), 0.12)
      hum.tune(-1700 * fall ** 1.6, 0.1)
      glide(ctx, deep.out.gain, db(-27 + 8 * talk + 7 * fall) * awake * taken, 0.25)
      deep.tone(85 + 60 * talk + 120 * fall)
      glide(ctx, rush.out.gain, db(-46 + 12 * talk + 16 * fall) * awake * taken, 0.2)
      rush.pitch(420 - 260 * fall)

      const now = lineAt(t)
      if (now !== line) {
        line = now
        if (now >= 0 && now < LINES.length) strike(NOTES[now])
      }
      // Only when watched through: skipping past it stays quiet.
      if (last < HORIZON_AT && since >= 0 && t - last < 0.5) {
        impact(ctx, out, { gain: 0.65, pitch: 36, decay: 3.2, noiseAmount: 0.35, brightness: 700 })
        impact(ctx, send, { gain: 0.4, pitch: 36, decay: 3.2, noiseAmount: 0.35, brightness: 700 })
      }
      last = t
    },
    stop() {
      for (const layer of [hum, deep, rush]) layer.stop()
    },
  }
}

/** Plays the intro's sound through the app's speakers. `update` takes story time in seconds. */
export function playIntroSound() {
  const { ctx, master } = getAudio()
  const bus = gain(ctx, 0)
  bus.connect(master)
  const track = introSound(ctx, bus)
  return {
    update(t: number) {
      glide(ctx, bus.gain, useSound.getState().muted ? 0 : 1, 0.3)
      track.update(t / DURATION, true)
    },
    /** Lets the last boom ring out over the menu, then stops. */
    release() {
      bus.gain.setTargetAtTime(0, ctx.currentTime + 1.5, 0.7)
      setTimeout(() => {
        track.stop()
        bus.disconnect()
      }, 5000)
    },
  }
}
