import { gain, noiseBuffer } from '../../engine/audio/synth'

// One-shot sounds of things under tension letting go.

/**
 * A taut wire let go. Its overtones are a little sharper than harmonics, as
 * in any stiff string, and the pitch sags as the tension leaves it.
 */
export function pluck(
  ctx: BaseAudioContext,
  out: AudioNode,
  { hz, gain: level = 0.3, seconds = 3, sag = 0.8 }: { hz: number; gain?: number; seconds?: number; sag?: number },
) {
  const t = ctx.currentTime
  const end = t + seconds
  const env = gain(ctx, 1)
  env.connect(out)

  // The moment of release: a short click, brighter for a higher string.
  const click = ctx.createBufferSource()
  click.buffer = noiseBuffer(ctx, 'white')
  const clickTone = ctx.createBiquadFilter()
  clickTone.type = 'bandpass'
  clickTone.frequency.value = Math.min(hz * 6, 9000)
  clickTone.Q.value = 1.2
  const clickEnv = gain(ctx)
  clickEnv.gain.setValueAtTime(level * 1.6, t)
  clickEnv.gain.exponentialRampToValueAtTime(1e-4, t + 0.05)
  click.connect(clickTone).connect(clickEnv).connect(env)
  click.start(t, Math.random() * 5)
  click.stop(t + 0.06)

  for (let n = 1; n <= 6; n++) {
    const f = n * hz * Math.sqrt(1 + 0.004 * n * n)
    if (f > 10000) break
    const osc = ctx.createOscillator()
    osc.frequency.setValueAtTime(f, t)
    osc.frequency.exponentialRampToValueAtTime(f * sag, end)
    const g = gain(ctx)
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(level / n, t + 0.004)
    // Higher overtones die first, so the ring darkens as it fades.
    g.gain.exponentialRampToValueAtTime(1e-4, t + seconds / n ** 0.7)
    osc.connect(g).connect(env)
    osc.start(t)
    osc.stop(end)
    if (n === 1) osc.onended = () => env.disconnect()
  }
}

const pewCache = new WeakMap<BaseAudioContext, AudioBuffer>()

/**
 * The sound a stretched wire or a sheet of lake ice makes when it cracks. The
 * break sends every pitch down the line at once, but high pitches travel
 * faster, so a listener hears a falling chirp ("pew") instead of a click.
 */
function pewBuffer(ctx: BaseAudioContext) {
  const cached = pewCache.get(ctx)
  if (cached) return cached
  const rate = ctx.sampleRate
  const length = Math.floor(rate * 0.7)
  const buffer = ctx.createBuffer(2, length, rate)
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch)
    // A slightly different path length to each ear widens it.
    const t0 = 0.016 + 0.005 * ch
    let phase = 0
    let phase2 = 0
    for (let i = 0; i < length; i++) {
      const t = i / rate
      // Arrival time goes as 1 / sqrt(pitch), so pitch falls as 1 / t^2.
      const f = 240 + 6800 * (t0 / (t + t0)) ** 2
      phase += (2 * Math.PI * f) / rate
      phase2 += (2 * Math.PI * f * 1.507) / rate
      const attack = Math.min(1, t / 0.0015)
      const ring = Math.exp(-t / 0.11)
      const crack = i < rate * 0.004 ? (Math.random() * 2 - 1) * (1 - i / (rate * 0.004)) : 0
      data[i] = attack * ring * (0.6 * Math.sin(phase) + 0.25 * Math.sin(phase2)) + 0.5 * crack
    }
  }
  pewCache.set(ctx, buffer)
  return buffer
}

/** One string cracking. `rate` shifts its pitch and length together. */
export function pew(ctx: BaseAudioContext, out: AudioNode, { gain: level = 0.3, rate = 1, pan = 0 } = {}) {
  const src = ctx.createBufferSource()
  src.buffer = pewBuffer(ctx)
  src.playbackRate.value = rate
  const panner = ctx.createStereoPanner()
  panner.pan.value = pan
  src.connect(gain(ctx, level)).connect(panner).connect(out)
  src.start()
  src.onended = () => panner.disconnect()
}
