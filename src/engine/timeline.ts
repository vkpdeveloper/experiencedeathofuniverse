import { create } from 'zustand'

// The single source of truth for "where are we in the movie". Scenes read
// `progress` inside useFrame via useTimeline.getState() (no React re-render),
// and must render as a pure function of it so scrubbing backwards works.

export const SPEEDS = [0.5, 1, 2, 4, 8, 16] as const

type TimelineState = {
  /** 0 = the universe today, 1 = the end. */
  progress: number
  playing: boolean
  speed: (typeof SPEEDS)[number]
  /** Real seconds the full timeline takes at 1x. */
  duration: number
  setProgress: (progress: number) => void
  play: () => void
  pause: () => void
  toggle: () => void
  setSpeed: (speed: TimelineState['speed']) => void
  load: (duration: number, progress?: number, playing?: boolean, speed?: TimelineState['speed']) => void
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

export const useTimeline = create<TimelineState>((set, get) => ({
  progress: 0,
  playing: false,
  speed: 1,
  duration: 90,
  setProgress: (progress) => set({ progress: clamp01(progress) }),
  play: () => set({ playing: true, progress: get().progress >= 1 ? 0 : get().progress }),
  pause: () => set({ playing: false }),
  toggle: () => (get().playing ? get().pause() : get().play()),
  setSpeed: (speed) => set({ speed }),
  load: (duration, progress = 0, playing = true, speed = 1) =>
    set({ duration, progress: clamp01(progress), playing, speed }),
}))

/** Current progress, for use inside useFrame. */
export const getProgress = () => useTimeline.getState().progress

declare global {
  interface Window {
    /** Dev only: lets scripts/previews.mjs step the timeline frame by frame. */
    __timeline?: typeof useTimeline
  }
}
if (import.meta.env.DEV) window.__timeline = useTimeline
