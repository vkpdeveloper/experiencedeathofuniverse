import { useEffect, useRef, useState } from 'react'
import { Arrow, Controls, Mark, Pilot } from '../Controls'
import { CinematicEffects } from '../engine/CinematicEffects'
import { navigate, type Route } from '../engine/route'
import { Stage } from '../engine/Stage'
import { scenarios } from '../scenarios'
import { formatWidth, places } from './cosmos'
import { Universe } from './Universe'
import { useAmbience } from './useAmbience'
import { useExplore } from './useExplore'

const home = places.findIndex((p) => p.id === 'conformal-cyclic')

export function Menu({ route }: { route: Route }) {
  const browse = !!route.path
  const pick = places.findIndex((p) => p.id === route.params.get('at'))
  const [index, setIndex] = useState(pick < 0 ? home : pick)
  const [flying, setFlying] = useState(false)
  const [departing, setDeparting] = useState(false)
  const { view, free, reset } = useExplore(flying || departing)
  useAmbience(index)
  const selected = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    selected.current?.scrollIntoView({ block: 'nearest' })
  }, [index, browse, free])
  const width = useRef<HTMLSpanElement>(null)
  const place = places[index]
  const select = (i: number) => {
    setFlying(false)
    reset()
    setIndex(i)
  }
  const next = (n: number) => select((index + n + places.length) % places.length)
  const start = () => {
    if (browse) navigate(place.id)
    else if (matchMedia('(prefers-reduced-motion: reduce)').matches) navigate(scenarios[0].id + '?journey=1')
    else setDeparting(true)
  }
  useEffect(() => {
    if (!departing) return
    const startTime = performance.now()
    view.free = true
    let frame = requestAnimationFrame(function dive(now) {
      const t = Math.min(1, (now - startTime) / 950)
      view.zoom = 1 - 0.78 * t * t
      if (t < 1) frame = requestAnimationFrame(dive)
    })
    const timer = setTimeout(() => navigate(scenarios[0].id + '?journey=1'), 1150)
    return () => {
      clearTimeout(timer)
      cancelAnimationFrame(frame)
    }
  }, [departing, view])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (departing) return
      if (e.key === 'f' && free && !e.repeat) setFlying(!flying)
      if (flying) {
        if (e.key === 'Escape') setFlying(false)
        return
      }
      if (e.key === 'Escape') {
        if (free) reset()
        else navigate('')
      }
      if (e.key === 'ArrowRight') next(1)
      if (e.key === 'ArrowLeft') next(-1)
      if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) start()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  return (
    <main className={departing ? 'observatory departing' : 'observatory'}>
      <Stage interactive={false} flying={flying}>
        <Universe
          index={index}
          view={view}
          onWidth={(m) => {
            const text = formatWidth(m)
            if (width.current && width.current.textContent !== text) width.current.textContent = text
          }}
        />
        <CinematicEffects bloom={0.68} bloomThreshold={0.4} vignette={0.45} />
      </Stage>
      <div className={`shade ${free ? 'looking' : ''}`} />
      <header className="mast">
        <Mark browse={browse} onHome={() => select(home)} />
        <Controls />
      </header>
      {!free && !browse && (
        <section className="opening">
          <h1>
            Death <i>of the</i>
            <br />
            Universe
          </h1>
          <p>Experience twelve ways the universe could end.</p>
          <div className="actions">
            <button className="primary" onClick={start}>
              <svg width="15" height="16" viewBox="0 0 14 16" fill="currentColor" aria-hidden>
                <path d="M2 1.8Q2 .4 3.3 1.1L13 7.25Q14 8 13 8.75L3.3 14.9Q2 15.6 2 14.2Z" />
              </svg>
              Begin journey
            </button>
            <button className="secondary" onClick={() => navigate('menu')}>
              <svg
                width="17"
                height="17"
                viewBox="0 0 18 18"
                stroke="currentColor"
                strokeWidth="1.35"
                fill="none"
                aria-hidden
              >
                <path d="M1 1h6v6H1zM11 1h6v6h-6zM1 11h6v6H1zM11 11h6v6h-6z" />
              </svg>
              All endings
            </button>
          </div>
        </section>
      )}
      {!free && browse && (
        <section className="catalog">
          <h1>All endings</h1>
          <nav aria-label="All endings">
            {scenarios.map((s, i) => (
              <button
                key={s.id}
                ref={s.id === place.id ? selected : null}
                aria-current={s.id === place.id}
                onClick={() => select(places.findIndex((p) => p.id === s.id))}
              >
                <span>{String(i + 1).padStart(2, '0')}</span>
                {s.title}
                {s.id === place.id && <Arrow />}
              </button>
            ))}
          </nav>
          <button className="primary" onClick={start}>
            Play {place.title}
            <Arrow />
          </button>
          <small>
            Sky adapted from{' '}
            <a href="https://www.eso.org/public/images/eso0932a/" target="_blank" rel="noreferrer">
              ESO/S. Brunier
            </a>{' '}
            ·{' '}
            <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
              CC BY 4.0
            </a>
          </small>
        </section>
      )}
      {flying ? (
        <Pilot onExit={() => setFlying(false)} />
      ) : (
        <footer className="foot">
          {free ? (
            <div className="actions">
              <button className="secondary" onClick={reset}>
                <Arrow back />
                Return to view
              </button>
              <button className="secondary" onClick={() => setFlying(true)}>
                Free flight
              </button>
            </div>
          ) : (
            <div className="hint">
              <svg
                width="17"
                height="22"
                viewBox="0 0 17 22"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.35"
                aria-hidden
              >
                <rect x="1.5" y="1" rx="7" width="14" height="20" />
                <path d="M8.5 5v5" />
              </svg>
              Drag to orbit <span /> Scroll to zoom
            </div>
          )}
          <div className="locations">
            <div>
              <strong aria-live="polite">{place.where}</strong>
              <span ref={width}>{formatWidth(place.across)}</span>
            </div>
            <button className="round" aria-label="Previous location" onClick={() => next(-1)}>
              <Arrow back />
            </button>
            <button className="round" aria-label="Next location" onClick={() => next(1)}>
              <Arrow />
            </button>
          </div>
        </footer>
      )}
    </main>
  )
}
