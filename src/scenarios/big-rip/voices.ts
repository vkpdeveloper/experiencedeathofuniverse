import { filter, gain, noise, noiseBuffer, oscillator } from '../../engine/audio/synth'

// Two sounds only this ending needs.

const BEATS = 8
const pulseCache = new WeakMap<BaseAudioContext, AudioBuffer>()

/** 8 s of heartbeat envelope, 0..1: a thump and a softer echo once a second, never quite even. */
function pulseBuffer(ctx: BaseAudioContext) {
  const cached = pulseCache.get(ctx)
  if (cached) return cached
  const rate = 8000
  const buffer = ctx.createBuffer(1, rate * BEATS, rate)
  const data = buffer.getChannelData(0)
  const thump = (at: number, level: number) => {
    const start = Math.floor(at * rate)
    const attack = 0.012 * rate
    for (let i = 0; i < 0.6 * rate && start + i < data.length; i++) {
      const env = i < attack ? i / attack : Math.exp(-(i - attack) / (0.085 * rate))
      data[start + i] = Math.min(1, data[start + i] + level * env)
    }
  }
  for (let beat = 0; beat < BEATS; beat++) {
    const at = beat + 0.03 * Math.random()
    const level = 0.7 + 0.3 * Math.random()
    thump(at, level)
    thump(at + 0.27 + 0.02 * Math.random(), level * 0.55)
  }
  pulseCache.set(ctx, buffer)
  return buffer
}

/**
 * A heavy pulse, like a heart heard from inside: a low body of tone and
 * rumble, opened by a heartbeat envelope. `rate` is beats per second; pushed
 * past ~20 the beats fuse into a tearing roar. Starts silent (`out.gain` 0).
 */
export function throb(ctx: BaseAudioContext) {
  const out = gain(ctx)
  const beat = ctx.createBufferSource()
  beat.buffer = pulseBuffer(ctx)
  beat.loop = true
  const body = gain(ctx, 0)
  beat.connect(body.gain)
  const tone = oscillator(ctx, 'sine', 40)
  const air = noise(ctx, 'brown')
  const airTone = filter(ctx, 'lowpass', 120, 0.8)
  tone.connect(gain(ctx, 0.9)).connect(body)
  air.connect(airTone).connect(gain(ctx, 1.4)).connect(body)
  body.connect(out)
  beat.start()
  return {
    out,
    rate: beat.playbackRate,
    pitch: tone.frequency,
    stop: () => {
      beat.stop()
      tone.stop()
      air.stop()
    },
  }
}

/** A one-shot rush of air falling in pitch: a plunge down through the scales. */
export function plunge(ctx: BaseAudioContext, out: AudioNode, { seconds = 1.6, gain: level = 0.5 } = {}) {
  const t = ctx.currentTime
  const end = t + seconds
  const src = ctx.createBufferSource()
  src.buffer = noiseBuffer(ctx, 'pink')
  const band = filter(ctx, 'bandpass', 2600, 1.1)
  band.frequency.setValueAtTime(2600, t)
  band.frequency.exponentialRampToValueAtTime(90, end)
  const env = gain(ctx)
  env.gain.setValueAtTime(0, t)
  env.gain.linearRampToValueAtTime(level * 4, t + seconds * 0.4)
  env.gain.exponentialRampToValueAtTime(1e-4, end)
  src.connect(band).connect(env).connect(out)
  src.start(t, Math.random() * 4)
  src.stop(end)
  src.onended = () => env.disconnect()
}
