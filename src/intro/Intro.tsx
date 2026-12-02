import { useCallback, useEffect, useRef, useState } from 'react'
import { CinematicEffects } from '../engine/CinematicEffects'
import { navigate } from '../engine/route'
import { Stage } from '../engine/Stage'
import { Backdrop } from '../engine/universe/Backdrop'
import { Devour } from './Devour'
import { Guide, type TalkLevel } from './Guide'

const LINES = [
  'Oh, hi! You found me.',
  "Don't mind the black hole. It's been eating me for a while.",
  'Every star out there belongs to a universe 13.8 billion years old.',
  'And one day, all of it is going to end.',
  'Physicists have worked out many ways it could happen. I picked twelve.',
  'Pick one. Pause, rewind, or race through billions of years.',
  "Ready to watch the universe die? I'll go first.",
]

const CHARS_PER_SECOND = 34

/**
 * The guide talks while a black hole slowly eats her. Each line she is
 * pulled in a little further; after her last word she falls in and is gone,
 * then the menu appears.
 */
export function Intro() {
  const talk = useRef<TalkLevel>({ current: 0 }).current
  const [line, setLine] = useState(0)
  const [shown, setShown] = useState(0)
  const [falling, setFalling] = useState(false)
  const [gone, setGone] = useState(false)
  const text = LINES[line]
  const done = shown >= text.length
  const last = line === LINES.length - 1

  const fall = useCallback(() => {
    talk.current = 0
    setFalling(true)
  }, [talk])

  const onGone = useCallback(() => {
    setGone(true)
    window.setTimeout(() => navigate('menu'), 900)
  }, [])

  // Typewriter, which also drives the guide's mouth.
  useEffect(() => {
    if (done || falling) {
      talk.current = 0
      return
    }
    const id = window.setTimeout(() => {
      const ch = text[shown]
      talk.current = /[aeiouy]/i.test(ch) ? 1 : /[\s.,!?]/.test(ch) ? 0 : 0.45
      setShown((n) => n + 1)
    }, 1000 / CHARS_PER_SECOND)
    return () => window.clearTimeout(id)
  }, [done, falling, shown, text, talk])

  const advance = useCallback(() => {
    if (falling) return
    if (!done) {
      setShown(text.length)
    } else if (!last) {
      setLine((l) => l + 1)
      setShown(0)
    } else {
      fall()
    }
  }, [falling, done, last, text.length, fall])

  // After a line finishes, give it time to land, then continue. Her last
  // line ends with her falling in almost at once.
  useEffect(() => {
    if (!done || falling) return
    const id = window.setTimeout(advance, last ? 500 : 1400 + text.length * 22)
    return () => window.clearTimeout(id)
  }, [done, falling, last, advance, text.length])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowRight') {
        e.preventDefault()
        advance()
      }
      if (e.key === 'Escape') fall()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [advance, fall])

  // How far through the conversation she is, counting the current line.
  const pull = (line + shown / text.length) / LINES.length

  return (
    <div className={`transition-opacity duration-700 ${gone ? 'opacity-0' : 'opacity-100'}`} onClick={advance}>
      <Stage interactive={false}>
        <Backdrop />
        <Devour pull={pull} falling={falling} onGone={onGone}>
          <Guide talk={talk} waving={line === 0 || falling} />
        </Devour>
        <CinematicEffects bloom={1.25} />
      </Stage>

      <div className="pointer-events-none fixed inset-x-0 bottom-0 flex flex-col items-center px-4 pb-14 sm:pb-20">
        <p className="min-h-[5.5rem] max-w-2xl text-center text-xl leading-snug text-white text-shadow-lg sm:min-h-[4.5rem] sm:text-2xl">
          {text.slice(0, shown)}
          <span className="opacity-0">{text.slice(shown)}</span>
        </p>
        <p
          className={`mt-6 text-xs tracking-[0.2em] text-white/40 uppercase transition-opacity ${done && !falling ? 'opacity-100' : 'opacity-0'}`}
        >
          Tap to continue
        </p>
      </div>

      <button
        onClick={(e) => {
          e.stopPropagation()
          fall()
        }}
        className="fixed top-4 right-4 rounded-full px-3 py-1.5 text-sm text-white/50 transition hover:text-white sm:top-6 sm:right-6"
      >
        Skip
      </button>
    </div>
  )
}
