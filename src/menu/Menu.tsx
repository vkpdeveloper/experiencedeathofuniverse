import { useCallback, useEffect, useRef, useState, type PointerEvent, type WheelEvent } from 'react'
import { CinematicEffects } from '../engine/CinematicEffects'
import { navigate } from '../engine/route'
import { Stage } from '../engine/Stage'
import { Backdrop } from '../engine/universe/Backdrop'
import { scenarios } from '../scenarios'
import { Orbit, type Spin } from './Orbit'

const COUNT = scenarios.length
const wrap = (i: number) => ((i % COUNT) + COUNT) % COUNT

// Coming back from an ending puts that ending at the front again.
let lastPick = 0

/**
 * The endings orbit the black hole from the intro. Turn the ring by
 * dragging, swiping, scrolling or with the arrow keys; the ending at the
 * front is the pick. The row of names along the bottom lists all twelve.
 */
export function Menu() {
  const spin = useRef<Spin>({ target: lastPick, value: lastPick }).current
  const [index, setIndex] = useState(lastPick)
  const drag = useRef<{ x: number; from: number } | null>(null)
  const wheel = useRef({ sum: 0, at: 0 })
  const names = useRef<HTMLElement>(null)

  /** Turn the ring the short way round to ending `i`. */
  const select = useCallback(
    (i: number) => {
      const from = Math.round(spin.target)
      spin.target = from + wrap(i - from + COUNT / 2) - COUNT / 2
      setIndex(wrap(i))
    },
    [spin],
  )

  const open = useCallback((i: number) => {
    lastPick = i
    navigate(scenarios[i].id)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault()
        select(index + 1)
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault()
        select(index - 1)
      } else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
        open(index)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, select, open])

  // On narrow screens the row of names scrolls; keep the pick in the middle.
  useEffect(() => {
    const row = names.current
    const item = row?.children[index]
    if (!row || !(item instanceof HTMLElement)) return
    row.scrollTo({ left: item.offsetLeft - (row.clientWidth - item.clientWidth) / 2, behavior: 'smooth' })
  }, [index])

  const onPointerDown = (e: PointerEvent) => {
    drag.current = { x: e.clientX, from: spin.target }
  }
  const onPointerMove = (e: PointerEvent) => {
    if (!drag.current) return
    // Dragging about a third of the screen (at most 320px) moves one ending.
    const perEnding = Math.min(320, window.innerWidth / 3)
    spin.target = drag.current.from - (e.clientX - drag.current.x) / perEnding
    setIndex(wrap(Math.round(spin.target)))
  }
  const endDrag = () => {
    if (!drag.current) return
    drag.current = null
    spin.target = Math.round(spin.target)
  }

  const onWheel = (e: WheelEvent) => {
    const now = performance.now()
    // One step per flick: trackpads keep sending small deltas after it.
    if (now - wheel.current.at < 220) return
    wheel.current.sum += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
    if (Math.abs(wheel.current.sum) < 40) return
    select(index + Math.sign(wheel.current.sum))
    wheel.current = { sum: 0, at: now }
  }

  const arrow =
    'pointer-events-auto grid size-11 shrink-0 place-items-center rounded-full text-2xl text-white/50 transition-colors hover:text-white'

  return (
    <main
      className="fixed inset-0 touch-none overflow-hidden select-none"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onPointerLeave={endDrag}
      onWheel={onWheel}
    >
      <Stage interactive={false}>
        <Backdrop />
        <Orbit spin={spin} index={index} onPick={(i) => (i === index ? open(i) : select(i))} />
        <CinematicEffects bloom={0.9} bloomThreshold={0.3} />
      </Stage>

      <h1 className="sr-only">Choose an ending</h1>

      <div className="menu-in pointer-events-none fixed inset-x-0 bottom-0 flex flex-col items-center pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex w-full max-w-xl items-center justify-between px-2">
          <button tabIndex={-1} aria-label="Previous ending" onClick={() => select(index - 1)} className={arrow}>
            ‹
          </button>
          <button
            onClick={() => open(index)}
            className="pointer-events-auto flex min-w-0 flex-col items-center gap-3 rounded-lg px-3 py-2 focus-visible:outline-2 focus-visible:outline-white/70"
          >
            <span className="text-center text-3xl font-light text-white text-shadow-lg sm:text-4xl">
              {scenarios[index].title}
            </span>
            <span className="rounded-full border border-white/30 px-4 py-1 text-xs tracking-[0.2em] text-white/80 uppercase">
              Watch
            </span>
          </button>
          <button tabIndex={-1} aria-label="Next ending" onClick={() => select(index + 1)} className={arrow}>
            ›
          </button>
        </div>

        <nav
          ref={names}
          aria-label="All endings"
          className="pointer-events-auto relative mt-5 flex max-w-full touch-pan-x [scrollbar-width:none] gap-1 overflow-x-auto px-3 sm:mt-7"
        >
          {scenarios.map((s, i) => (
            <button
              key={s.id}
              onClick={() => open(i)}
              // Tabbing through the names turns the ring to each one.
              onFocus={(e) => e.currentTarget.matches(':focus-visible') && select(i)}
              aria-current={i === index}
              className={`shrink-0 rounded-full px-2.5 py-2 text-[13px] whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white/70 ${
                i === index ? 'text-white' : 'text-white/45 hover:text-white/80'
              }`}
            >
              {s.title}
            </button>
          ))}
        </nav>
      </div>
    </main>
  )
}
