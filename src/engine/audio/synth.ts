// Small building blocks for procedural soundtracks (Web Audio only, no
// samples). Everything takes a BaseAudioContext so it also renders offline.

export type NoiseColor = 'white' | 'pink' | 'brown'

const noiseCache = new WeakMap<BaseAudioContext, Map<NoiseColor, AudioBuffer>>()

/** A few seconds of stereo noise (channels decorrelated), cached per context. */
export function noiseBuffer(ctx: BaseAudioContext, color: NoiseColor = 'white') {
  let byColor = noiseCache.get(ctx)
  if (!byColor) noiseCache.set(ctx, (byColor = new Map()))
  const cached = byColor.get(color)
  if (cached) return cached

  const length = Math.floor(ctx.sampleRate * 6)
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch)
    // Pink: Paul Kellet's filter. Brown: leaky integrated white noise.
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1
      if (color === 'white') {
        data[i] = white * 0.5
      } else if (color === 'pink') {
        b0 = 0.99886 * b0 + white * 0.0555179
        b1 = 0.99332 * b1 + white * 0.0750759
        b2 = 0.969 * b2 + white * 0.153852
        b3 = 0.8665 * b3 + white * 0.3104856
        b4 = 0.55 * b4 + white * 0.5329522
        b5 = -0.7616 * b5 - white * 0.016898
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11
        b6 = white * 0.115926
      } else {
        last = (last + 0.02 * white) / 1.02
        data[i] = last * 3.5
      }
    }
  }
  byColor.set(color, buffer)
  return buffer
}

/** A looping, already started noise source. */
export function noise(ctx: BaseAudioContext, color: NoiseColor = 'white') {
  const source = ctx.createBufferSource()
  source.buffer = noiseBuffer(ctx, color)
  source.loop = true
  // Random start point so two layers of the same colour don't phase together.
  source.start(ctx.currentTime, Math.random() * 5)
  return source
}

/** An already started oscillator. */
export function oscillator(ctx: BaseAudioContext, type: OscillatorType, frequency: number, detune = 0) {
  const osc = ctx.createOscillator()
  osc.type = type
  osc.frequency.value = frequency
  osc.detune.value = detune
  osc.start()
  return osc
}

/** A large, dark stereo space: exponentially decaying noise as the impulse response. */
export function reverb(ctx: BaseAudioContext, seconds = 6, decay = 3) {
  const length = Math.floor(ctx.sampleRate * seconds)
  const ir = ctx.createBuffer(2, length, ctx.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch)
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** decay
    }
  }
  const convolver = ctx.createConvolver()
  convolver.buffer = ir
  return convolver
}

const lastTarget = new WeakMap<AudioParam, number>()

/**
 * Smoothly move a param toward `value` (time constant `seconds / 3`, so it is
 * ~95% there after `seconds`). Safe to call every frame: repeated targets are
 * skipped so the param's event list stays short.
 */
export function glide(ctx: BaseAudioContext, param: AudioParam, value: number, seconds = 0.2) {
  const last = lastTarget.get(param)
  if (last !== undefined && Math.abs(value - last) <= 1e-4 * Math.max(Math.abs(value), 1e-3)) return
  lastTarget.set(param, value)
  param.setTargetAtTime(value, ctx.currentTime, Math.max(seconds / 3, 1e-3))
}

/**
 * True when playback moved forward across `at` this frame. Big jumps
 * (scrubbing, seeking) don't count, so one-shots only fire while watching.
 */
export const crossed = (prev: number, now: number, at: number) => prev < at && now >= at && now - prev < 0.02

/** Decibels to gain. */
export const db = (decibels: number) => 10 ** (decibels / 20)

/**
 * A one-shot boom: a falling sine thump plus a burst of filtered noise.
 * Cleans itself up when it ends.
 */
export function impact(
  ctx: BaseAudioContext,
  out: AudioNode,
  { gain = 1, pitch = 45, decay = 3, noiseAmount = 0.5, brightness = 1200 } = {},
) {
  const t = ctx.currentTime
  const env = ctx.createGain()
  env.gain.setValueAtTime(0, t)
  env.gain.linearRampToValueAtTime(gain, t + 0.01)
  env.gain.exponentialRampToValueAtTime(1e-4, t + decay)
  env.connect(out)

  const thump = ctx.createOscillator()
  thump.frequency.setValueAtTime(pitch * 3, t)
  thump.frequency.exponentialRampToValueAtTime(pitch, t + 0.25)
  thump.connect(env)
  thump.start(t)
  thump.stop(t + decay)

  const burst = ctx.createBufferSource()
  burst.buffer = noiseBuffer(ctx, 'pink')
  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(brightness, t)
  filter.frequency.exponentialRampToValueAtTime(80, t + decay)
  const burstGain = ctx.createGain()
  burstGain.gain.value = noiseAmount
  burst.connect(filter).connect(burstGain).connect(env)
  burst.start(t)
  burst.stop(t + decay)

  thump.onended = () => env.disconnect()
}
