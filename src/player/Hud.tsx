import { useEffect, useRef, useState } from 'react'
import { Arrow, Controls, Pilot } from '../Controls'
import { useSound } from '../engine/audio/context'
import { navigate } from '../engine/route'
import { useTimeline } from '../engine/timeline'
import type { Scenario } from '../engine/types'
import { scenarios, type ScenarioMeta } from '../scenarios'
import { Timeline } from './Timeline'

type Props = {
  scenario: Scenario
  meta: ScenarioMeta
  journey: boolean
  flying: boolean
  setFlying: (active: boolean) => void
}

function Finish({ next, journey }: { next?: ScenarioMeta; journey: boolean }) {
  const [seconds, setSeconds] = useState(6)
  // Fetch the next module during the interval, before its canvas is mounted.
  useEffect(() => {
    if (journey && next)
      void next.load().catch(() => {
        // Player will retry the load and surface a persistent failure.
      })
  }, [journey, next])
  const destination = next ? next.id + (journey ? '?journey=1' : '') : ''
  useEffect(() => {
    if (!journey || !next || seconds < 0) return
    if (!seconds) {
      navigate(destination)
      return
    }
    const timer = setTimeout(() => setSeconds((n) => n - 1), 1000)
    return () => clearTimeout(timer)
  }, [destination, seconds, next, journey])
  return (
    <section className="interlude">
      <h1>{next ? next.title : 'The End'}</h1>
      <div className="actions">
        <button className="primary" onClick={() => navigate(destination)}>
          {next ? 'Next ending' : 'Back home'}
          {next && journey && seconds > 0 && ` in ${seconds}s`}
          <Arrow />
        </button>
        {next && journey && seconds > 0 ? (
          <button className="secondary" onClick={() => setSeconds(-1)}>
            Stay here
          </button>
        ) : (
          <button className="secondary" onClick={useTimeline.getState().play}>
            Replay
          </button>
        )}
      </div>
    </section>
  )
}

function Chapter({ scenario }: { scenario: Scenario }) {
  const chapter = useTimeline(
    (s) => scenario.chapters.findLast((c) => c.at <= s.progress + 1e-6) ?? scenario.chapters[0],
  )
  const visible = useTimeline((s) => !s.playing || (s.progress - chapter.at) * s.duration < 6.5)
  return (
    <div className={`chapter ${visible ? '' : 'hidden-ui'}`} key={chapter.at}>
      <p>{chapter.fact}</p>
    </div>
  )
}

function Clock({ scenario }: { scenario: Scenario }) {
  const clock = useTimeline((s) => scenario.clock(Math.round(s.progress * 2000) / 2000))
  const title = useTimeline((s) => scenario.chapters.findLast((c) => c.at <= s.progress + 1e-6)?.title)
  return (
    <div className="time">
      {title !== clock && <strong>{title}</strong>}
      <span>{clock}</span>
    </div>
  )
}

export function Hud({ scenario, meta, journey, flying, setFlying }: Props) {
  const playing = useTimeline((s) => s.playing)
  const ended = useTimeline((s) => s.progress >= 1)
  const [recent, setRecent] = useState(true)
  const resume = useRef(false)
  const index = scenarios.indexOf(meta)
  const next = scenarios[index + 1]
  const controls = playing && !recent ? 'hidden-ui' : ''
  const menu = () => navigate('menu?at=' + meta.id)
  const flight = () => {
    const t = useTimeline.getState()
    if (flying) {
      if (resume.current) t.play()
    } else {
      resume.current = t.playing
      t.pause()
    }
    setFlying(!flying)
  }
  useEffect(() => {
    let timer = setTimeout(() => setRecent(false), 3500)
    const wake = () => {
      setRecent(true)
      clearTimeout(timer)
      timer = setTimeout(() => setRecent(false), 3500)
    }
    const events = ['pointermove', 'pointerdown', 'wheel', 'keydown', 'focusin'] as const
    for (const event of events) window.addEventListener(event, wake, { passive: true })
    return () => {
      for (const event of events) window.removeEventListener(event, wake)
      clearTimeout(timer)
    }
  }, [])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'm') useSound.getState().toggleMuted()
      if (e.key === 'Escape') {
        if (flying) flight()
        else menu()
      }
      if (e.key === 'f' && !ended && !e.repeat) flight()
      if (flying || e.target instanceof HTMLInputElement) return
      const t = useTimeline.getState()
      const chapters = scenario.chapters
      const current = chapters.findLastIndex((c) => c.at <= t.progress + 1e-6)
      if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault()
        t.toggle()
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const step = e.key === 'ArrowRight' ? 1 : -1
        t.pause()
        t.setProgress(e.shiftKey ? (chapters[current + step]?.at ?? (step > 0 ? 1 : 0)) : t.progress + step * 0.005)
      }
      if (e.key === 'Home') t.setProgress(0)
      if (e.key === 'End') {
        t.pause()
        t.setProgress(1)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  return (
    <main className="hud">
      <header className={`mast ${controls}`}>
        <button className="round" onClick={menu} aria-label="All endings">
          <Arrow back />
        </button>
        <div className="episode">
          <span>
            {String(index + 1).padStart(2, '0')} / {scenarios.length}
          </span>
          <strong>{meta.title}</strong>
        </div>
        <Controls />
      </header>
      {ended ? <Finish next={next} journey={journey} /> : !flying && <Chapter scenario={scenario} />}
      {flying ? (
        <Pilot onExit={flight} />
      ) : (
        <footer className={`transport ${controls}`}>
          <div className="readout">
            <Clock scenario={scenario} />
            {!ended && (
              <button onClick={flight} title="Free flight (F)">
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  aria-hidden
                >
                  <circle cx="12" cy="12" r="10" />
                  <path d="M8 16l2-6 6-2-2 6Z" />
                </svg>
                Free flight
              </button>
            )}
          </div>
          <Timeline chapters={scenario.chapters} />
        </footer>
      )}
    </main>
  )
}
