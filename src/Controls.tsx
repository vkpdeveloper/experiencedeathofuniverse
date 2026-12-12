import { useEffect, useState } from 'react'
import { useSound } from './engine/audio/context'
import { navigate } from './engine/route'

export function Mark({ onHome, browse }: { onHome: () => void; browse: boolean }) {
  return (
    <button
      aria-label="Home"
      onClick={() => {
        onHome()
        navigate('')
      }}
    >
      <svg width="54" height="44" viewBox="0 0 56 44" fill="none" stroke="currentColor" strokeWidth="1.45" aria-hidden>
        <g transform="rotate(-26 28 22)">
          <circle cx="28" cy="22" r="15" />
          <ellipse cx="28" cy="22" rx="28" ry="6" />
          <ellipse cx="28" cy="22" rx="20" ry="3" />
          <circle cx="49" cy="18" r="2.1" fill="currentColor" />
        </g>
      </svg>
      {browse && (
        <>
          <Arrow back /> Home
        </>
      )}
    </button>
  )
}

export function Arrow({ back = false }: { back?: boolean }) {
  return (
    <svg
      width="21"
      height="21"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="1.5"
      fill="none"
      aria-hidden
      style={{ transform: back ? 'scaleX(-1)' : '' }}
    >
      <path d="M3 12h17m-7-7 7 7-7 7" />
    </svg>
  )
}

export function Controls() {
  const muted = useSound((s) => s.muted)
  const [expanded, setExpanded] = useState(!!document.fullscreenElement)
  useEffect(() => {
    const update = () => setExpanded(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', update)
    return () => document.removeEventListener('fullscreenchange', update)
  }, [])
  return (
    <div className="tools">
      <button onClick={useSound.getState().toggleMuted} aria-pressed={!muted} aria-label="Sound">
        <svg
          viewBox="0 0 24 24"
          width="22"
          height="22"
          aria-hidden
          strokeWidth="1.65"
          strokeLinecap="round"
          stroke="currentColor"
        >
          {[4, 11, 18, 8, 14, 5].map((v, i) => {
            const h = muted ? v * 0.55 : v
            return <path key={i} d={`M${2 + 4 * i} ${12 - h / 2}v${h}`} />
          })}
        </svg>
        Sound {muted ? 'off' : 'on'}
      </button>
      {document.fullscreenEnabled && (
        <button
          aria-label={expanded ? 'Exit fullscreen' : 'Fullscreen'}
          onClick={() => (expanded ? document.exitFullscreen() : document.documentElement.requestFullscreen())}
        >
          <svg
            width="21"
            height="21"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.65"
            viewBox="0 0 24 24"
            aria-hidden
          >
            <path d={expanded ? 'M9 3v6H3m12-6v6h6M9 21v-6H3m12 6v-6h6' : 'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6'} />
          </svg>
        </button>
      )}
    </div>
  )
}

export function Pilot({ onExit }: { onExit: () => void }) {
  return (
    <div className="pilot">
      <span className="pointer-coarse:hidden">Drag to look around · WASD to fly · Q / E to descend or rise</span>
      <span className="hidden pointer-coarse:block">Drag to look around · Pinch to fly</span>
      <button className="secondary" onClick={onExit}>
        Exit free flight
      </button>
    </div>
  )
}
