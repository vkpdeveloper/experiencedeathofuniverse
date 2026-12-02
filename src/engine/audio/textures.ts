import { filter, gain, glide, noise, noiseBuffer, type Stoppable, wander } from './synth'

// Physical sound textures, built the way the real things make sound: noise
// shaped by resonances and moved by irregular forces, not steady oscillators.
// Each continuous texture starts silent (`out.gain` is 0); set its level and
// call `stop()` from the soundtrack's own stop().

export type Texture = Stoppable & { out: GainNode }

const stopAll = (items: Stoppable[]) => () => {
  for (const item of items) item.stop()
}

/**
 * Deep ground rumble, like distant thunder or an earthquake: brown noise
 * through a steep lowpass, surging irregularly a couple of times a second.
 */
export function rumble(ctx: BaseAudioContext, cutoff = 120) {
  const out = gain(ctx)
  const a = filter(ctx, 'lowpass', cutoff, 0.9)
  const b = filter(ctx, 'lowpass', cutoff, 0.6)
  const body = gain(ctx, 1.6)
  const src = noise(ctx, 'brown')
  src.connect(a).connect(b).connect(body).connect(out)
  const parts = [src, wander(ctx, body.gain, 1, 2.2), wander(ctx, [a.detune, b.detune], 450, 0.7)]
  return {
    out,
    /** Move the rumble's top end (Hz). */
    tone: (hz: number, seconds = 0.3) => {
      glide(ctx, a.frequency, hz, seconds)
      glide(ctx, b.frequency, hz, seconds)
    },
    stop: stopAll(parts),
  }
}

/**
 * Rushing air or plasma: a broad band of pink noise plus a narrow whistling
 * band, both drifting in pitch, gusting irregularly.
 */
export function wind(ctx: BaseAudioContext, frequency = 600, { whistle = 0.8, gusts = 0.7 } = {}) {
  const out = gain(ctx)
  const src = noise(ctx, 'pink')
  const band = filter(ctx, 'bandpass', frequency, 0.9)
  // A second, gentler stage keeps pink noise's heavy lows out of the band.
  const band2 = filter(ctx, 'bandpass', frequency, 0.6)
  const narrow = filter(ctx, 'bandpass', frequency * 1.6, 6)
  const narrowLevel = gain(ctx, whistle)
  const gust = gain(ctx, 1)
  src.connect(band).connect(band2).connect(gain(ctx, 1.6)).connect(gust)
  src.connect(narrow).connect(narrowLevel).connect(gust)
  gust.connect(out)
  const parts = [
    src,
    wander(ctx, gust.gain, gusts, 0.35),
    wander(ctx, [band.detune, band2.detune], 600, 0.45),
    wander(ctx, narrow.detune, 900, 0.8),
  ]
  return {
    out,
    pitch: (hz: number, seconds = 0.3) => {
      glide(ctx, band.frequency, hz, seconds)
      glide(ctx, band2.frequency, hz, seconds)
      glide(ctx, narrow.frequency, hz * 1.6, seconds)
    },
    stop: stopAll(parts),
  }
}

const crackleCache = new WeakMap<BaseAudioContext, AudioBuffer>()

/**
 * 4 s of stereo crackle: random, independent tiny bursts (a Poisson process),
 * most faint and a few loud, like embers, static or a grain of ice cracking.
 */
function crackleBuffer(ctx: BaseAudioContext) {
  const cached = crackleCache.get(ctx)
  if (cached) return cached
  const rate = ctx.sampleRate
  const length = rate * 4
  const buffer = ctx.createBuffer(2, length, rate)
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch)
    let i = 0
    for (;;) {
      i += Math.ceil((-Math.log(1 - Math.random()) / 260) * rate)
      if (i >= length) break
      const amp = 0.9 * Math.random() ** 3.5 * (Math.random() < 0.5 ? -1 : 1)
      const tau = rate * (0.00015 + 0.0018 * Math.random() ** 2)
      for (let j = 0; j < tau * 5 && i + j < length; j++) {
        data[i + j] += amp * (Math.random() * 2 - 1) * Math.exp(-j / tau)
      }
    }
  }
  crackleCache.set(ctx, buffer)
  return buffer
}

/** Continuous crackle. `density` speeds it up (and brightens it), like heat. */
export function crackle(ctx: BaseAudioContext, tone = 3000) {
  const out = gain(ctx)
  const src = ctx.createBufferSource()
  src.buffer = crackleBuffer(ctx)
  src.loop = true
  const shape = filter(ctx, 'bandpass', tone, 0.5)
  src.connect(shape).connect(out)
  src.start(ctx.currentTime, Math.random() * 4)
  return { out, density: src.playbackRate, tone: shape.frequency, stop: () => src.stop() }
}

/**
 * Air sounding at fixed pitches, the way wind sings in pipes or a bowl hums
 * when rubbed: one noise source through narrow resonances, each swelling
 * and drifting on its own. Musical, but breathing like a real thing.
 * `tilt` is dB per octave above the lowest note (negative rolls off highs).
 */
export function resonance(
  ctx: BaseAudioContext,
  frequencies: readonly number[],
  { q = 45, tilt = -3, drift = 0.45, rate = 0.18, color = 'pink' as const } = {},
) {
  const out = gain(ctx)
  const src = noise(ctx, color)
  const parts: Stoppable[] = [src]
  // A narrow band of pink noise keeps ~1/(6.7 q) of the power: make it up.
  // Two resonators in series, so the skirts fall steeply and no broadband
  // hiss leaks around the notes.
  const makeup = 1.2 * Math.sqrt(q * 6.7)
  const lowest = Math.min(...frequencies)
  const bands = frequencies.map((hz) => {
    const pair = [filter(ctx, 'bandpass', hz, q * 0.65), filter(ctx, 'bandpass', hz, q * 0.65)]
    const level = gain(ctx, makeup * 10 ** ((tilt * Math.log2(hz / lowest)) / 20))
    src.connect(pair[0]).connect(pair[1]).connect(level).connect(out)
    parts.push(wander(ctx, level.gain, level.gain.value * drift, rate * (0.7 + 0.6 * Math.random())))
    parts.push(wander(ctx, [pair[0].detune, pair[1].detune], 7, rate * 0.5))
    return pair
  })
  return {
    out,
    /** Move note `i` to `hz`. */
    pitch: (i: number, hz: number, seconds = 0.4) => {
      for (const band of bands[i]) glide(ctx, band.frequency, hz, seconds)
    },
    /** Shift every note by `cents` (on top of their own drift). */
    tune: (cents: number, seconds = 0.4) => {
      for (const band of bands.flat()) glide(ctx, band.detune, cents, seconds)
    },
    stop: stopAll(parts),
  }
}

/** Starts `node` now and stops it at `end`. */
function play(node: AudioScheduledSourceNode, t: number, end: number, offset?: number) {
  if (node instanceof AudioBufferSourceNode) node.start(t, offset)
  else node.start(t)
  node.stop(end)
}

/**
 * A one-shot boom, built like a real explosion recording: a sharp crack,
 * a heavy body of noise that darkens as it decays and rolls irregularly
 * (like thunder), and a short low thump under it. Cleans itself up.
 */
export function impact(
  ctx: BaseAudioContext,
  out: AudioNode,
  { gain: level = 1, pitch = 45, decay = 3, noiseAmount = 0.5, brightness = 1200 } = {},
) {
  const t = ctx.currentTime
  const end = t + decay
  const env = gain(ctx)
  env.connect(out)

  const crack = ctx.createBufferSource()
  crack.buffer = noiseBuffer(ctx, 'white')
  const crackTone = filter(ctx, 'highpass', 900 + brightness * 0.3, 0.5)
  const crackEnv = gain(ctx)
  const crackLevel = level * 0.9 * Math.min(1, brightness / 2500) * (0.3 + noiseAmount)
  crackEnv.gain.setValueAtTime(crackLevel, t)
  crackEnv.gain.exponentialRampToValueAtTime(1e-4, t + 0.12)
  crack.connect(crackTone).connect(crackEnv).connect(env)
  play(crack, t, t + 0.15, Math.random() * 5)

  const body = ctx.createBufferSource()
  body.buffer = noiseBuffer(ctx, 'brown')
  const grit = ctx.createBufferSource()
  grit.buffer = noiseBuffer(ctx, 'pink')
  const gritLevel = gain(ctx, 0.35)
  const darken = filter(ctx, 'lowpass', brightness, 0.7)
  darken.frequency.setValueAtTime(brightness * 1.5, t)
  darken.frequency.exponentialRampToValueAtTime(Math.min(brightness, 260), t + decay * 0.35)
  darken.frequency.exponentialRampToValueAtTime(55, end)
  const roll = gain(ctx, 1)
  const rollMotion = wander(ctx, roll.gain, 0.65, 6)
  const bodyEnv = gain(ctx)
  bodyEnv.gain.setValueAtTime(0, t)
  bodyEnv.gain.linearRampToValueAtTime(level * (0.5 + 1.6 * noiseAmount), t + 0.012)
  bodyEnv.gain.exponentialRampToValueAtTime(level * (0.2 + 0.6 * noiseAmount), t + decay * 0.25)
  bodyEnv.gain.exponentialRampToValueAtTime(1e-4, end)
  body.connect(darken)
  grit.connect(gritLevel).connect(darken)
  darken.connect(roll).connect(bodyEnv).connect(env)
  play(body, t, end, Math.random() * 5)
  play(grit, t, end, Math.random() * 5)
  rollMotion.stop(end)

  const thump = ctx.createOscillator()
  thump.frequency.setValueAtTime(pitch * 2.2, t)
  thump.frequency.exponentialRampToValueAtTime(pitch, t + 0.18)
  thump.frequency.exponentialRampToValueAtTime(pitch * 0.8, t + decay * 0.5)
  const thumpEnv = gain(ctx)
  thumpEnv.gain.setValueAtTime(0, t)
  thumpEnv.gain.linearRampToValueAtTime(level * 0.55, t + 0.008)
  thumpEnv.gain.exponentialRampToValueAtTime(1e-4, t + Math.min(decay * 0.45, 2.5))
  thump.connect(thumpEnv).connect(env)
  play(thump, t, end)

  env.gain.value = 1
  body.onended = () => env.disconnect()
}

/**
 * A stick-slip creak (a door hinge, a ship's hull, ice): a string of slips
 * whose timing jitters, ringing a resonant body that sags in pitch.
 */
export function creak(
  ctx: BaseAudioContext,
  out: AudioNode,
  { pitch = 300, rate = 12, seconds = 2.5, gain: level = 0.5 } = {},
) {
  const t = ctx.currentTime
  const end = t + seconds
  const env = gain(ctx)
  env.gain.setValueAtTime(0, t)
  env.gain.linearRampToValueAtTime(level, t + 0.15)
  env.gain.setValueAtTime(level, t + seconds * 0.45)
  env.gain.exponentialRampToValueAtTime(1e-4, end)
  env.connect(out)

  const slip = ctx.createOscillator()
  slip.type = 'sawtooth'
  // The slips speed up as the bond gives, then the last few come slowly.
  slip.frequency.setValueAtTime(rate * 0.6, t)
  slip.frequency.linearRampToValueAtTime(rate * 1.8, t + seconds * 0.5)
  slip.frequency.exponentialRampToValueAtTime(rate * 0.4, end)
  const jitter = wander(ctx, slip.detune, 350, 14)
  for (const [ratio, q] of [[1, 14], [1.53, 10], [2.71, 8]] as const) {
    const body = filter(ctx, 'bandpass', pitch * ratio, q)
    body.frequency.exponentialRampToValueAtTime(pitch * ratio * 0.72, end)
    const g = gain(ctx, ratio === 1 ? 1 : 0.6)
    slip.connect(body).connect(g).connect(env)
  }
  play(slip, t, end)
  jitter.stop(end)
  slip.onended = () => env.disconnect()
}

/**
 * Something tearing: a storm of tiny fibre snaps that speeds up as a
 * resonant shriek sweeps up through them, over a metallic groan.
 */
export function tear(
  ctx: BaseAudioContext,
  out: AudioNode,
  { gain: level = 1, from = 400, to = 4000, seconds = 2.5 } = {},
) {
  const t = ctx.currentTime
  const end = t + seconds
  const env = gain(ctx)
  env.gain.setValueAtTime(0, t)
  env.gain.linearRampToValueAtTime(level, t + 0.05)
  env.gain.linearRampToValueAtTime(level * 0.75, t + seconds * 0.55)
  env.gain.exponentialRampToValueAtTime(1e-4, end)
  env.connect(out)

  // Fibres: crackle, faster and faster, in a band that rises.
  const fibres = ctx.createBufferSource()
  fibres.buffer = crackleBuffer(ctx)
  fibres.playbackRate.setValueAtTime(1, t)
  fibres.playbackRate.exponentialRampToValueAtTime(3.5, end)
  const fibreBand = filter(ctx, 'bandpass', from * 2, 0.8)
  fibreBand.frequency.exponentialRampToValueAtTime(to * 1.5, end)
  const fibreLevel = gain(ctx, 2.4)
  fibres.connect(fibreBand).connect(fibreLevel).connect(env)
  play(fibres, t, end, Math.random() * 3)

  // The shriek: two resonances sweeping up, ragged in level.
  const air = ctx.createBufferSource()
  air.buffer = noiseBuffer(ctx, 'white')
  const ragged = gain(ctx, 1.2)
  const rag = wander(ctx, ragged.gain, 1.1, 24)
  for (const [ratio, q, amount] of [[1, 16, 2.8], [1.52, 12, 1.4]] as const) {
    const band = filter(ctx, 'bandpass', from * ratio, q)
    band.frequency.exponentialRampToValueAtTime(to * ratio, end)
    const g = gain(ctx, amount)
    air.connect(band).connect(g).connect(ragged)
  }
  ragged.connect(env)
  play(air, t, end, Math.random() * 5)
  rag.stop(end)

  // The groan of the structure giving way.
  creak(ctx, env, { pitch: from / 3, rate: 9, seconds, gain: 0.7 })
  air.onended = () => env.disconnect()
}

/**
 * Something rushing past with a true Doppler shift: it approaches higher in
 * pitch and louder, passes, then falls away lower and duller, panning
 * across. `speed` is a fraction of the speed of sound (or light).
 */
export function flyby(
  ctx: BaseAudioContext,
  out: AudioNode,
  { gain: level = 0.5, seconds = 4, pitch = 700, speed = 0.35, pan = 1, q = 2.2 } = {},
) {
  const t = ctx.currentTime
  const n = 96
  const freq = new Float32Array(n)
  const dull = new Float32Array(n)
  const loud = new Float32Array(n)
  const side = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * 4 // along the path, closest approach at 0, distance 1
    const r = Math.hypot(x, 1)
    const ratio = 1 / (1 + (speed * x) / r) // approaching: x < 0, higher
    freq[i] = pitch * ratio
    dull[i] = Math.min(16000, 14000 / r ** 1.2)
    const edge = Math.min(1, (n - 1 - i) / 6, i / 6)
    loud[i] = (level / r ** 1.6) * edge
    side[i] = (pan * x) / r
  }
  const src = ctx.createBufferSource()
  src.buffer = noiseBuffer(ctx, 'pink')
  const band = filter(ctx, 'bandpass', pitch, q)
  band.frequency.setValueCurveAtTime(freq, t, seconds)
  const whine = filter(ctx, 'bandpass', pitch * 2.1, 12)
  whine.frequency.setValueCurveAtTime(freq.map((f) => f * 2.1), t, seconds)
  const whineLevel = gain(ctx, 1.4)
  const air = filter(ctx, 'lowpass', 12000, 0.5)
  air.frequency.setValueCurveAtTime(dull, t, seconds)
  const env = gain(ctx)
  env.gain.setValueCurveAtTime(loud, t, seconds)
  const panner = ctx.createStereoPanner()
  panner.pan.setValueCurveAtTime(side, t, seconds)
  src.connect(band).connect(air)
  src.connect(whine).connect(whineLevel).connect(air)
  air.connect(env).connect(panner).connect(out)
  play(src, t, t + seconds, Math.random() * 5)
  src.onended = () => panner.disconnect()
}

const recordings = new WeakMap<BaseAudioContext, Map<string, Promise<AudioBuffer>>>()

/** Fetches and decodes a file from public/, once per context. */
function loadRecording(ctx: BaseAudioContext, path: string) {
  let byPath = recordings.get(ctx)
  if (!byPath) recordings.set(ctx, (byPath = new Map()))
  let pending = byPath.get(path)
  if (!pending) {
    pending = fetch(`${import.meta.env.BASE_URL}${path}`)
      .then((res) => res.arrayBuffer())
      .then((data) => ctx.decodeAudioData(data))
    byPath.set(path, pending)
  }
  return pending
}

/**
 * A real recording from public/, looping once it has loaded (silent until
 * then, and for good if it fails to load: the rest of the soundtrack still
 * plays). `ready` settles when it is playing or has failed.
 */
export function recording(ctx: BaseAudioContext, path: string) {
  const out = gain(ctx)
  let src: AudioBufferSourceNode | undefined
  let stopped = false
  const ready = loadRecording(ctx, path).then(
    (buffer) => {
      if (stopped) return
      src = ctx.createBufferSource()
      src.buffer = buffer
      src.loop = true
      src.connect(out)
      src.start(ctx.currentTime, Math.random() * buffer.duration)
    },
    () => {
      // No recording: this layer stays silent.
    },
  )
  return {
    out,
    ready,
    stop: () => {
      stopped = true
      src?.stop()
    },
  }
}
