import { create } from 'zustand'

// One AudioContext for the whole app. Browsers only allow audio to start from
// a user gesture, so the context is created and resumed on the first tap, click
// or key press (the intro needs taps, so it is unlocked before any ending).

/**
 * The master chain every soundtrack plays through: a gentle compressor and a
 * limiter so a loud moment can never clip. Shared with the offline renderer.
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
  input.connect(glue).connect(limiter).connect(ctx.destination)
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
