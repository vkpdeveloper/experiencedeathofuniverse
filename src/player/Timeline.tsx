import { useRef, type PointerEvent, type WheelEvent } from 'react'
import type { Chapter } from '../engine/types'
import { SPEEDS, useTimeline } from '../engine/timeline'

const icon = 'size-5 fill-current'

function PlayIcon() {
  return (
    <svg viewBox="0 0 24 24" className={icon} aria-hidden>
      <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" />
    </svg>
  )
}
function PauseIcon() {
  return (
    <svg viewBox="0 0 24 24" className={icon} aria-hidden>
      <rect x="6.5" y="5" width="4" height="14" rx="1" />
      <rect x="13.5" y="5" width="4" height="14" rx="1" />
    </svg>
  )
}
function StartIcon() {
  return (
    <svg viewBox="0 0 24 24" className={icon} aria-hidden>
      <rect x="5" y="5" width="2.5" height="14" rx="1" />
      <path d="M19 6.2v11.6a1 1 0 0 1-1.53.85L9.6 13.7a1 1 0 0 1 0-1.7l7.87-5.1A1 1 0 0 1 19 6.2Z" />
    </svg>
  )
}
function EndIcon() {
  return (
    <svg viewBox="0 0 24 24" className={icon} aria-hidden>
      <rect x="16.5" y="5" width="2.5" height="14" rx="1" />
      <path d="M5 6.2v11.6a1 1 0 0 0 1.53.85l7.87-4.95a1 1 0 0 0 0-1.7L6.53 6.9A1 1 0 0 0 5 6.2Z" />
    </svg>
  )
}

const button =
  'grid size-10 shrink-0 place-items-center rounded-full text-white/80 transition hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-white/60'

export function Timeline({ chapters }: { chapters: Chapter[] }) {
  // Quantised so the bar re-renders ~20 times a second, not every frame.
  const progress = useTimeline((s) => Math.round(s.progress * 4000) / 4000)
  const playing = useTimeline((s) => s.playing)
  const speed = useTimeline((s) => s.speed)
  const { toggle, setProgress, pause, setSpeed } = useTimeline.getState()
  const track = useRef<HTMLDivElement>(null)

  const seekFromPointer = (e: PointerEvent) => {
    const rect = track.current!.getBoundingClientRect()
    setProgress((e.clientX - rect.left) / rect.width)
  }

  const onWheel = (e: WheelEvent) => {
    // Scrolling the timeline scrubs through time like a film reel.
    pause()
    const delta = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX
    setProgress(useTimeline.getState().progress + delta * 0.0004)
  }

  const nextSpeed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]

  return (
    <div className="flex items-center gap-1 sm:gap-2" onWheel={onWheel}>
      <button className={button} onClick={() => setProgress(0)} aria-label="Go to start">
        <StartIcon />
      </button>
      <button className={button} onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
        {playing ? <PauseIcon /> : <PlayIcon />}
      </button>
      <button className={button} onClick={() => { pause(); setProgress(1) }} aria-label="Go to end">
        <EndIcon />
      </button>

      <div
        ref={track}
        className="group relative mx-2 h-10 flex-1 cursor-pointer touch-none"
        role="slider"
        aria-label="Timeline"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          pause()
          seekFromPointer(e)
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) seekFromPointer(e)
        }}
      >
        <div className="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-white/15">
          <div className="h-full rounded-full bg-white/80" style={{ width: `${progress * 100}%` }} />
        </div>
        {chapters.slice(1).map((c) => (
          <button
            key={c.at}
            className="absolute top-1/2 h-3 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/40 transition hover:h-4 hover:bg-white"
            style={{ left: `${c.at * 100}%` }}
            title={c.title}
            aria-label={`Jump to ${c.title}`}
            onPointerDown={(e) => {
              e.stopPropagation()
              pause()
              setProgress(c.at)
            }}
          />
        ))}
        <div
          className="pointer-events-none absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_12px_rgba(255,255,255,0.6)] transition-transform group-hover:scale-125"
          style={{ left: `${progress * 100}%` }}
        />
      </div>

      <button
        className="h-10 w-14 shrink-0 rounded-full text-sm font-medium tabular-nums text-white/80 transition hover:bg-white/10 hover:text-white"
        onClick={() => setSpeed(nextSpeed)}
        aria-label={`Speed ${speed}x, switch to ${nextSpeed}x`}
      >
        {speed}×
      </button>
    </div>
  )
}
