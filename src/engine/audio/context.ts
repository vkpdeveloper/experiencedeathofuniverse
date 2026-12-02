import { create } from 'zustand'

// One AudioContext for the whole app. Browsers only allow audio to start from
// a user gesture, so the context is created and resumed on the first tap, click
// or key press (the intro needs taps, so it is unlocked before any ending).

/**
 * A soft clipper for whatever the limiter's 2 ms attack lets through (the
 * crack at the front of an impact): straight up to -2 dBFS, then a smooth
 * knee that never passes -0.1 dBFS. It reads its input at half level, so
 * peaks up to +6 dBFS still land on the curve instead of its flat ends.
 */
function softClip(ctx: BaseAudioContext) {
  const n = 2048
  const curve = new Float32Array(n)
  const knee = 0.794 // -2 dBFS
  const ceiling = 0.989 // -0.1 dBFS
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * 2
    const a = Math.abs(x)
    const y = a <= knee ? a : knee + (ceiling - knee) * Math.tanh((a - knee) / (ceiling - knee))
    curve[i] = Math.sign(x) * y
  }
  const pre = ctx.createGain()
  pre.gain.value = 0.5
  const shaper = ctx.createWaveShaper()
  shaper.curve = curve
  pre.connect(shaper)
  return { input: pre, output: shaper }
}

/**
 * The master chain every soundtrack plays through: a gentle compressor, a
 * limiter and a soft clipper so a loud moment can never clip. Shared with the
 * offline renderer.
 */
export function createMasterChain(ctx: BaseAudioContext) {
  const input = ctx.createGain()
  input.gain.value = 0.8
  const glue = ctx.createDynamicsCompressor()
  glue.threshold.value = -18
  glue.ratio.value = 3
  glue.attack.value = 0.02
  glue.release.value = 0.4
  const limiter = ctx.createDynamicsCompressor()
  limiter.threshold.value = -2
  limiter.knee.value = 0
  limiter.ratio.value = 20
  limiter.attack.value = 0.002
  limiter.release.value = 0.1
  const clip = softClip(ctx)
  input.connect(glue).connect(limiter).connect(clip.input)
  clip.output.connect(ctx.destination)
  return input
}

let audio: { ctx: AudioContext; master: GainNode } | undefined

export function getAudio() {
  if (!audio) {
    const ctx = new AudioContext({ latencyHint: 'playback' })
    audio = { ctx, master: createMasterChain(ctx) }
  }
  return audio
}

/** True once a tap, click or key press has let sound start. */
export const audioRunning = () => audio?.ctx.state === 'running'

function unlock() {
  // iOS: play through the silent switch, like a video would.
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession
  if (session) session.type = 'playback'
  const { ctx } = getAudio()
  if (ctx.state !== 'running') void ctx.resume()
}

export function installAudioUnlock() {
  for (const type of ['pointerdown', 'keydown', 'touchend'] as const) {
    window.addEventListener(type, unlock, { passive: true })
  }
}

const MUTED_KEY = 'eotu-muted'

function readMuted() {
  try {
    return localStorage.getItem(MUTED_KEY) === '1'
  } catch {
    return false
  }
}

export const useSound = create<{ muted: boolean; toggleMuted: () => void }>((set, get) => ({
  muted: readMuted(),
  toggleMuted: () => {
    const muted = !get().muted
    try {
      localStorage.setItem(MUTED_KEY, muted ? '1' : '0')
    } catch {
      // Private mode: the choice just isn't remembered.
    }
    set({ muted })
  },
}))
