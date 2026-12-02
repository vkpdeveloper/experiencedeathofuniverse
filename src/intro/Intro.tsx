import { useCallback, useEffect, useRef, useState } from 'react'
import { audioRunning, useSound } from '../engine/audio/context'
import { CinematicEffects } from '../engine/CinematicEffects'
import { clamp } from '../engine/mapping'
import { navigate } from '../engine/route'
import { Stage } from '../engine/Stage'
import { Backdrop } from '../engine/universe/Backdrop'
import { Scene } from './Scene'
import { playIntroSound } from './sound'
import { blackAt, DURATION, FALL_AT, lineAt, LINES, SKIP_TO, STARTS } from './story'

/** Keeps the screen black across the change of page, then lets the menu fade up out of it. */
function riseFromBlack() {
  const veil = document.createElement('div')
  veil.className = 'veil'
  veil.addEventListener('animationend', () => veil.remove())
  document.body.append(veil)
}

/**
 * The last star in the universe says hello while a black hole eats her:
 * six short lines, one at a time, each in the same place. The row of ticks
 * shows how many there are and when the next one lands. After her last
 * line she falls in, we follow, and the menu opens out of the dark.
 */
export function Intro() {
  const story = useRef({ t: 0 }).current
  const [line, setLine] = useState(-1)
  // Browsers hold sound back until a first tap, so that tap only starts the sound.
  const [silent, setSilent] = useState(() => !audioRunning() && !useSound.getState().muted)
  const waiting = useRef(silent)
  const veil = useRef<HTMLDivElement>(null)
  const ticks = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let sound: ReturnType<typeof playIntroSound> | undefined
    let shown = -1
    let last = performance.now()
    let frame = requestAnimationFrame(function tick(now) {
      story.t = Math.min(DURATION, story.t + Math.min((now - last) / 1000, 0.1))
      last = now
      const t = story.t

      const current = lineAt(t)
      if (current !== shown) {
        shown = current
        setLine(current)
      }
      if (veil.current) veil.current.style.opacity = String(blackAt(t))
      const fills = ticks.current?.children ?? []
      for (let i = 0; i < fills.length; i++) {
        const fill = fills[i].firstElementChild
        if (fill instanceof HTMLElement) fill.style.transform = `scaleX(${clamp((t - STARTS[i]) / LINES[i].seconds)})`
      }

      if (!sound && audioRunning()) sound = playIntroSound()
      sound?.update(t)

      if (t >= DURATION) {
        riseFromBlack()
        navigate('menu')
        return
      }
      frame = requestAnimationFrame(tick)
    })
    return () => {
      cancelAnimationFrame(frame)
      sound?.release()
    }
  }, [story])

  const skip = useCallback(() => {
    story.t = Math.max(story.t, SKIP_TO)
  }, [story])

  const advance = useCallback(() => {
    if (waiting.current) {
      waiting.current = false
      setSilent(false)
      return
    }
    const next = lineAt(story.t) + 1
    if (next < LINES.length) story.t = STARTS[next]
    else if (story.t < FALL_AT) story.t = FALL_AT
    else skip()
  }, [story, skip])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLButtonElement) return
      if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowRight') {
        e.preventDefault()
        advance()
      }
      if (e.key === 'Escape') skip()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [advance, skip])

  const talking = line >= 0 && line < LINES.length

  return (
    <main className="fixed inset-0 touch-none overflow-hidden select-none" onPointerDown={advance}>
      <Stage interactive={false}>
        <Backdrop />
        <Scene story={story} />
        <CinematicEffects bloom={1.1} />
      </Stage>

      <h1 className="sr-only">Death of the Universe</h1>

      <div className="pointer-events-none fixed inset-x-0 top-[71%] flex flex-col items-center px-5 sm:top-[73%]">
        <div
          ref={ticks}
          aria-hidden
          className={`flex gap-1.5 transition-opacity duration-500 ${talking ? 'opacity-100' : 'opacity-0'}`}
        >
          {LINES.map((l) => (
            <span key={l.text} className="h-1 w-8 overflow-hidden rounded-full bg-white/30 sm:w-11">
              <span className="block h-full origin-left bg-white" style={{ transform: 'scaleX(0)' }} />
            </span>
          ))}
        </div>
        <p
          aria-live="polite"
          className="relative mt-5 max-w-[20ch] text-center text-[clamp(1.5rem,6.6vw,3.25rem)] leading-[1.15] font-normal tracking-tight text-balance text-white sm:mt-6 sm:max-w-none"
        >
          {talking && (
            <>
              {/* A patch of dusk behind the words, so they read over the bright disk too. */}
              <span className="absolute -inset-x-16 -inset-y-8 -z-10 bg-[radial-gradient(closest-side,rgb(0_0_0/0.6),transparent)]" />
              <span key={line} className="line-in block [text-shadow:0_1px_3px_rgb(0_0_0/0.9),0_2px_28px_rgb(0_0_0/0.9)]">
                {LINES[line].text}
              </span>
            </>
          )}
        </p>
      </div>

      {silent && line < LINES.length && (
        <p className="pointer-events-none fixed inset-x-0 bottom-[max(1.25rem,env(safe-area-inset-bottom))] text-center text-xs tracking-[0.2em] text-white/55 uppercase">
          <span className="pointer-coarse:hidden">Click</span>
          <span className="hidden pointer-coarse:inline">Tap</span> for sound
        </p>
      )}

      <div ref={veil} className="pointer-events-none fixed inset-0 bg-black" />

      <button
        onPointerDown={(e) => e.stopPropagation()}
        onClick={skip}
        className="fixed top-3 right-3 rounded-full px-4 py-2.5 text-sm text-white/60 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-white/70 sm:top-5 sm:right-5"
      >
        Skip
      </button>
    </main>
  )
}
