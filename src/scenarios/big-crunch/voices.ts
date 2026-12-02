import { filter, gain, noise, noiseBuffer, oscillator } from '../../engine/audio/synth'

/**
 * A pitch that climbs forever (a Shepard-Risset glissando): bands of singing
 * air an octave apart, each fading in at the bottom and out at the top, so the
 * ear always hears a rise and never a top. It stands for the blueshift, which
 * also has no ceiling.
 */
export function riser(ctx: BaseAudioContext, lowest = 55, voices = 7) {
  const out = gain(ctx)
  const src = noise(ctx, 'pink')
  const q = 26
  const bands = Array.from({ length: voices }, () => {
    const a = filter(ctx, 'bandpass', lowest, q)
    const b = filter(ctx, 'bandpass', lowest, q)
    // A faint pure tone inside each band keeps the pitch readable in the roar.
    const tone = oscillator(ctx, 'sine', lowest)
    const level = gain(ctx)
    // A narrow band keeps little of the noise's power: make it up.
    src.connect(a).connect(b).connect(gain(ctx, 20)).connect(level)
    tone.connect(gain(ctx, 0.12)).connect(level)
    level.connect(out)
    return { params: [a.frequency, b.frequency, tone.frequency], level, tone, position: 0 }
  })
  return {
    out,
    /** Set how far it has climbed, in octaves (any number, up or down). */
    climb: (octaves: number) => {
      const t = ctx.currentTime
      bands.forEach((band, i) => {
        const position = (((i + octaves) % voices) + voices) % voices
        const hz = lowest * 2 ** position
        // A band that wraps from the top to the bottom is silent at both ends, so it can jump.
        const wrapped = Math.abs(position - band.position) > voices / 2
        band.position = position
        for (const param of band.params) {
          if (wrapped) {
            param.cancelScheduledValues(t)
            param.setValueAtTime(hz, t)
          } else {
            param.setTargetAtTime(hz, t, 0.03)
          }
        }
        band.level.gain.setTargetAtTime(Math.sin((Math.PI * position) / voices) ** 2, t, 0.03)
      })
    },
    stop: () => {
      src.stop()
      for (const band of bands) band.tone.stop()
    },
  }
}

/** One knock of a huge clock: a short low thump with a woody click on its front. Cleans itself up. */
export function tock(ctx: BaseAudioContext, out: AudioNode, { gain: level = 0.5, pitch = 140 } = {}) {
  const t = ctx.currentTime
  const env = gain(ctx, 1)
  env.connect(out)

  const body = ctx.createOscillator()
  body.frequency.setValueAtTime(pitch * 1.8, t)
  body.frequency.exponentialRampToValueAtTime(pitch, t + 0.025)
  const bodyEnv = gain(ctx)
  bodyEnv.gain.setValueAtTime(level, t)
  bodyEnv.gain.exponentialRampToValueAtTime(1e-4, t + 0.28)
  body.connect(bodyEnv).connect(env)
  body.start(t)
  body.stop(t + 0.3)

  const click = ctx.createBufferSource()
  click.buffer = noiseBuffer(ctx, 'white')
  const clickEnv = gain(ctx)
  clickEnv.gain.setValueAtTime(level * 1.5, t)
  clickEnv.gain.exponentialRampToValueAtTime(1e-4, t + 0.03)
  click.connect(filter(ctx, 'bandpass', pitch * 9, 2)).connect(clickEnv).connect(env)
  click.start(t, Math.random() * 5)
  click.stop(t + 0.04)

  body.onended = () => env.disconnect()
}
