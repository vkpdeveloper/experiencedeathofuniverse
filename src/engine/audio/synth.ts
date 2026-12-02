// Small building blocks for procedural soundtracks (Web Audio only, no
// samples). Everything takes a BaseAudioContext so it also renders offline.
// The physical textures built from these live in textures.ts.

export type NoiseColor = 'white' | 'pink' | 'brown'

/** Anything a soundtrack has to end in stop(): sources and textures alike. */
export type Stoppable = { stop: () => void }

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

export function gain(ctx: BaseAudioContext, value = 0) {
  const g = ctx.createGain()
  g.gain.value = value
  return g
}

export function filter(ctx: BaseAudioContext, type: BiquadFilterType, frequency: number, q = 0.7) {
  const f = ctx.createBiquadFilter()
  f.type = type
  f.frequency.value = frequency
  f.Q.value = q
  return f
}

/**
 * A huge stereo space, modelled on a real hall: a short pre-delay, a few
 * discrete early echoes that differ per ear, then a dense diffuse tail that
 * decays exponentially and darkens as it goes (air and walls swallow the
 * highs first). `decay` is how fast the tail falls (higher is shorter).
 * The convolver normalizes its loudness, so send levels keep their meaning.
 */
export function reverb(ctx: BaseAudioContext, seconds = 6, decay = 3) {
  const rate = ctx.sampleRate
  const length = Math.floor(rate * seconds)
  const preDelay = Math.floor(rate * 0.032)
  const ir = ctx.createBuffer(2, length, rate)
  const k = 2 * decay
  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch)
    for (let e = 0; e < 9; e++) {
      const at = preDelay + Math.floor(rate * (0.006 + 0.11 * Math.random() ** 1.4))
      data[at] += (Math.random() < 0.5 ? -1 : 1) * 0.5 * (1 - e / 10)
    }
    let lp = 0
    for (let i = preDelay; i < length; i++) {
      const x = (i - preDelay) / (length - preDelay)
      const cutoff = 350 + 8500 * Math.exp(-4.5 * x)
      const a = 1 - Math.exp((-2 * Math.PI * cutoff) / rate)
      lp += a * (Math.random() * 2 - 1 - lp)
      // Diffuse build-up over ~70 ms, exponential fall, a soft fade at the very end.
      const swell = Math.min(1, (i - preDelay) / (rate * 0.07))
      const tailFade = Math.min(1, (1 - x) / 0.08)
      data[i] += lp * Math.sqrt((2 - a) / a) * 0.58 * swell * Math.exp(-k * x) * tailFade
    }
  }
  const convolver = ctx.createConvolver()
  convolver.buffer = ir
  return convolver
}

const WANDER_SECONDS = 32
const wanderCache = new WeakMap<BaseAudioContext, AudioBuffer>()

/** 32 s of smooth random motion in -1..1 (one new random point per second), looping seamlessly. */
function wanderBuffer(ctx: BaseAudioContext) {
  const cached = wanderCache.get(ctx)
  if (cached) return cached
  const rate = 8000
  const length = rate * WANDER_SECONDS
  const buffer = ctx.createBuffer(1, length, rate)
  const data = buffer.getChannelData(0)
  const n = WANDER_SECONDS
  const points = Array.from({ length: n }, () => Math.random() * 2 - 1)
  for (let i = 0; i < length; i++) {
    const t = (i / length) * n
    const j = Math.floor(t)
    const f = t - j
    const p0 = points[(j - 1 + n) % n]
    const p1 = points[j % n]
    const p2 = points[(j + 1) % n]
    const p3 = points[(j + 2) % n]
    // Catmull-Rom: smooth, no stop-start at the points.
    const v =
      0.5 * (2 * p1 + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (-p0 + 3 * p1 - 3 * p2 + p3) * f * f * f)
    data[i] = Math.max(-1, Math.min(1, v))
  }
  wanderCache.set(ctx, buffer)
  return buffer
}

/**
 * Adds smooth random motion to a param: about `rate` changes per second,
 * swinging up to `depth` either way. Real things drift and gust; sine LFOs
 * are what make a sound read as a synthesizer.
 */
export function wander(ctx: BaseAudioContext, target: AudioParam | readonly AudioParam[], depth: number, rate = 1) {
  const source = ctx.createBufferSource()
  source.buffer = wanderBuffer(ctx)
  source.loop = true
  source.playbackRate.value = rate
  const amount = gain(ctx, depth)
  source.connect(amount)
  for (const param of Array.isArray(target) ? target : [target]) amount.connect(param)
  source.start(ctx.currentTime, Math.random() * WANDER_SECONDS)
  return { depth: amount.gain, rate: source.playbackRate, stop: (when?: number) => source.stop(when) }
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
