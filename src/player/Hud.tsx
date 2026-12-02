import { useEffect, useState } from 'react'
import { useSound } from '../engine/audio/context'
import { navigate } from '../engine/route'
import { useTimeline } from '../engine/timeline'
import type { Scenario } from '../engine/types'
import { Timeline } from './Timeline'

function useKeyboard(chapters: Scenario['chapters']) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return
      const t = useTimeline.getState()
      const current = chapters.findLastIndex((c) => c.at <= t.progress + 1e-6)
      switch (e.key) {
        case ' ':
          e.preventDefault()
          t.toggle()
          break
        case 'ArrowRight':
          t.pause()
          t.setProgress(e.shiftKey ? (chapters[current + 1]?.at ?? 1) : t.progress + 0.005)
          break
        case 'ArrowLeft':
          t.pause()
          t.setProgress(e.shiftKey ? (chapters[Math.max(0, current - 1)]?.at ?? 0) : t.progress - 0.005)
          break
        case 'Home':
          t.setProgress(0)
          break
        case 'End':
          t.pause()
          t.setProgress(1)
          break
        case 'm':
          useSound.getState().toggleMuted()
          break
        case 'Escape':
          navigate('menu')
          break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [chapters])
}

/** Controls show while paused, or for a few seconds after any interaction. */
function useControlsVisible() {
  const playing = useTimeline((s) => s.playing)
  const [recent, setRecent] = useState(true)
  useEffect(() => {
    let timer = setTimeout(() => setRecent(false), 3000)
    const poke = () => {
      setRecent(true)
      clearTimeout(timer)
      timer = setTimeout(() => setRecent(false), 3000)
    }
    const events = ['pointermove', 'pointerdown', 'wheel', 'keydown'] as const
    for (const type of events) window.addEventListener(type, poke, { passive: true })
    return () => {
      clearTimeout(timer)
      for (const type of events) window.removeEventListener(type, poke)
    }
  }, [])
  return !playing || recent
}

function Clock({ clock }: { clock: Scenario['clock'] }) {
  const progress = useTimeline((s) => Math.round(s.progress * 2000) / 2000)
  return <p className={`${shadow} px-3 text-sm tabular-nums text-white/80`}>{clock(progress)}</p>
}

const shadow = 'text-shadow-[0_1px_2px_rgb(0_0_0/0.9),0_0_16px_rgb(0_0_0/0.75)]'

/** One short fact, shown for a few seconds as each chapter begins. */
function Fact({ chapters }: { chapters: Scenario['chapters'] }) {
  const index = useTimeline((s) => Math.max(0, chapters.findLastIndex((c) => c.at <= s.progress + 1e-6)))
  return (
    <p
      key={index}
      // The soft dark glow behind the words keeps them readable over the
      // brightest skies (Big Crunch, flashes) without drawing a box.
      className={`${shadow} fact-in pointer-events-none absolute inset-x-0 bottom-[22%] isolate mx-auto max-w-md px-6 text-center text-xl leading-snug text-balance text-white before:absolute before:-inset-x-4 before:-inset-y-8 before:-z-10 before:bg-[radial-gradient(closest-side,rgb(0_0_0/0.5),transparent)] sm:bottom-[20%] sm:max-w-2xl sm:text-3xl sm:font-light`}
    >
      {chapters[index].fact}
    </p>
  )
}

const iconButton =
  'grid size-11 place-items-center rounded-full text-white/75 transition hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-white/60'

function SoundIcon({ muted }: { muted: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="size-5 fill-none stroke-current" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4Z" className="fill-current" />
      {muted ? (
        <path d="m16 9.5 5 5m0-5-5 5" />
      ) : (
        <>
          <path d="M15.5 9a4 4 0 0 1 0 6" />
          <path d="M18 6.5a7.5 7.5 0 0 1 0 11" />
        </>
      )}
    </svg>
  )
}

export function Hud({ scenario }: { scenario: Scenario }) {
  useKeyboard(scenario.chapters)
  const visible = useControlsVisible()
  const muted = useSound((s) => s.muted)
  const toggleMuted = useSound((s) => s.toggleMuted)
  const controls = `transition-opacity duration-500 ${visible ? 'opacity-100' : 'pointer-events-none opacity-0'}`

  return (
    <div className="pointer-events-none fixed inset-0">
      <Fact chapters={scenario.chapters} />

      <header className={`absolute inset-x-0 top-0 flex justify-between p-3 sm:p-5 ${controls}`}>
        <button onClick={() => navigate('menu')} className={`pointer-events-auto ${iconButton}`} aria-label="All endings">
          <svg viewBox="0 0 24 24" className="size-5 fill-none stroke-current" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M19 12H5m6-6-6 6 6 6" />
          </svg>
        </button>
        <button onClick={toggleMuted} className={`pointer-events-auto ${iconButton}`} aria-label={muted ? 'Sound on' : 'Sound off'}>
          <SoundIcon muted={muted} />
        </button>
      </header>

      <footer className={`absolute inset-x-0 bottom-0 flex flex-col gap-2 p-3 sm:p-5 ${controls}`}>
        <Clock clock={scenario.clock} />
        <div className="pointer-events-auto rounded-full bg-black/35 px-2 py-1 ring-1 ring-white/10 backdrop-blur-md">
          <Timeline chapters={scenario.chapters} />
        </div>
      </footer>
    </div>
  )
}
