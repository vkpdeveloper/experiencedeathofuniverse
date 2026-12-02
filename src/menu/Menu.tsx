import { useCallback, useEffect, useRef, useState, type PointerEvent, type WheelEvent } from 'react'
import { CinematicEffects } from '../engine/CinematicEffects'
import { navigate } from '../engine/route'
import { Stage } from '../engine/Stage'
import { formatWidth, places } from './cosmos'
import { Universe } from './Universe'

const clamp = (i: number) => Math.min(places.length - 1, Math.max(0, i))

// Coming back from an ending puts you back at its place.
let lastPick = 0

/**
 * One universe, from all of it down to a single atom, with each ending at
 * the place where it happens. Stepping to the next ending dives deeper;
 * stepping back pulls out. Scroll, swipe, drag or use the arrow keys, or
 * pick a name from the row along the bottom.
 */
export function Menu() {
  const [index, setIndex] = useState(lastPick)
  const drag = useRef<{ x: number; y: number } | null>(null)
  const wheel = useRef({ sum: 0, at: 0 })
  const names = useRef<HTMLElement>(null)
  const width = useRef<HTMLSpanElement>(null)

  const select = useCallback((i: number) => setIndex(clamp(i)), [])
  const open = useCallback((i: number) => {
    lastPick = i
    navigate(places[i].id)
  }, [])

  // The size of the view ticks through the powers of ten during a flight,
  // far too often to go through React.
  const showWidth = useCallback((metres: number) => {
    const text = formatWidth(metres)
    if (width.current && width.current.textContent !== text) width.current.textContent = text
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
    drag.current = { x: e.clientX, y: e.clientY }
  }
  const onPointerMove = (e: PointerEvent) => {
    if (!drag.current) return
    const dx = e.clientX - drag.current.x
    const dy = e.clientY - drag.current.y
    const far = Math.abs(dx) > Math.abs(dy) ? dx : dy
    // Each 70px of swipe is one step: left or up goes deeper.
    if (Math.abs(far) < 70) return
    select(index - Math.sign(far))
    drag.current = { x: e.clientX, y: e.clientY }
  }
  const endDrag = () => {
    drag.current = null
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

  const place = places[index]
  const arrow =
    'pointer-events-auto grid size-11 shrink-0 place-items-center rounded-full text-2xl text-white/50 transition-colors hover:text-white disabled:opacity-0'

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
        <Universe index={index} onWidth={showWidth} />
        <CinematicEffects bloom={0.9} bloomThreshold={0.3} />
      </Stage>

      <h1 className="sr-only">Choose an ending</h1>

      <div className="menu-in pointer-events-none fixed inset-x-0 bottom-0 flex flex-col items-center bg-linear-to-t from-black/70 to-transparent pt-16 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <p className="px-4 text-center text-[13px] text-white/60 text-shadow-lg">
          {place.where}
          <span className="mx-2 text-white/30">/</span>
          <span ref={width} className="tabular-nums" />
        </p>
        <div className="mt-1 flex w-full max-w-xl items-center justify-between px-2">
          <button
            tabIndex={-1}
            aria-label="Previous ending"
            disabled={index === 0}
            onClick={() => select(index - 1)}
            className={arrow}
          >
            ‹
          </button>
          <button
            onClick={() => open(index)}
            className="pointer-events-auto flex min-w-0 flex-col items-center gap-3 rounded-lg px-3 py-2 focus-visible:outline-2 focus-visible:outline-white/70"
          >
            <span className="text-center text-3xl font-light text-white text-shadow-lg sm:text-4xl">{place.title}</span>
            <span className="rounded-full border border-white/30 px-4 py-1 text-xs tracking-[0.2em] text-white/80 uppercase">
              Watch
            </span>
          </button>
          <button
            tabIndex={-1}
            aria-label="Next ending"
            disabled={index === places.length - 1}
            onClick={() => select(index + 1)}
            className={arrow}
          >
            ›
          </button>
        </div>

        <nav
          ref={names}
          aria-label="All endings"
          className="pointer-events-auto relative mt-5 flex max-w-full touch-pan-x [scrollbar-width:none] gap-1 overflow-x-auto px-3 sm:mt-7"
        >
          {places.map((p, i) => (
            <button
              key={p.id}
              onClick={() => (i === index ? open(i) : select(i))}
              // Tabbing through the names flies to each one.
              onFocus={(e) => e.currentTarget.matches(':focus-visible') && select(i)}
              aria-current={i === index}
              className={`shrink-0 rounded-full px-2.5 py-2 text-[13px] whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white/70 ${
                i === index ? 'text-white' : 'text-white/45 hover:text-white/80'
              }`}
            >
              {p.title}
            </button>
          ))}
        </nav>
      </div>
    </main>
  )
}
