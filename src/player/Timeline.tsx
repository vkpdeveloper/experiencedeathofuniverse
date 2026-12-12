import { type WheelEvent } from 'react'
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
      <button
        className={button}
        onClick={() => {
          pause()
          setProgress(1)
        }}
        aria-label="Go to end"
      >
        <EndIcon />
      </button>

      <div className="scrub">
        <div className="rail">
          <div style={{ width: `${progress * 100}%` }} />
        </div>
        <input
          type="range"
          aria-label="Timeline"
          min={0}
          max={1}
          step={0.0001}
          value={progress}
          aria-valuetext={`${Math.round(progress * 100)}%`}
          onPointerDown={pause}
          onChange={(e) => {
            pause()
            setProgress(e.target.valueAsNumber)
          }}
        />
        {chapters.slice(1).map((c) => (
          <button
            key={c.at}
            className="cue"
            style={{ left: `${c.at * 100}%` }}
            title={c.title}
            aria-label={`Jump to ${c.title}`}
            onClick={() => {
              pause()
              setProgress(c.at)
            }}
          />
        ))}
        <span style={{ left: `${progress * 100}%` }} />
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
