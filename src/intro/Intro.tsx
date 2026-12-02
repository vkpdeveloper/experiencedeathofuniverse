import { useCallback, useEffect, useRef, useState } from 'react'
import { CinematicEffects } from '../engine/CinematicEffects'
import { navigate } from '../engine/route'
import { Stage } from '../engine/Stage'
import { Backdrop } from '../engine/universe/Backdrop'
import { Guide, type TalkLevel } from './Guide'

const LINES = [
  'Oh, hi! You found me.',
  'Look around. Every star and galaxy out there belongs to a universe that is 13.8 billion years old.',
  'And one day, all of it is going to end.',
  'Physicists have worked out a few ways it could happen. I picked the twelve best. Some of them are truly terrifying.',
  'Choose one and I will take you there. Pause, rewind, zoom in, or race through billions of years whenever you like.',
  'Ready to watch the universe die?',
]

const CHARS_PER_SECOND = 34

export function Intro() {
  const talk = useRef<TalkLevel>({ current: 0 }).current
  const [line, setLine] = useState(0)
  const [shown, setShown] = useState(0)
  const [leaving, setLeaving] = useState(false)
  const text = LINES[line]
  const done = shown >= text.length

  const finish = useCallback(() => {
    setLeaving(true)
    window.setTimeout(() => navigate('menu'), 700)
  }, [])

  // Typewriter, which also drives the guide's mouth.
  useEffect(() => {
    if (done) {
      talk.current = 0
      return
    }
    const id = window.setTimeout(() => {
      const ch = text[shown]
      talk.current = /[aeiouy]/i.test(ch) ? 1 : /[\s.,!?]/.test(ch) ? 0 : 0.45
      setShown((n) => n + 1)
    }, 1000 / CHARS_PER_SECOND)
    return () => window.clearTimeout(id)
  }, [done, shown, text, talk])

  const advance = useCallback(() => {
    if (!done) {
      setShown(text.length)
    } else if (line < LINES.length - 1) {
      setLine((l) => l + 1)
      setShown(0)
    } else {
      finish()
    }
  }, [done, line, text.length, finish])

  // After a line finishes, give it time to land, then continue.
  useEffect(() => {
    if (!done) return
    const id = window.setTimeout(advance, 1400 + text.length * 22)
    return () => window.clearTimeout(id)
  }, [done, advance, text.length])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowRight') {
        e.preventDefault()
        advance()
      }
      if (e.key === 'Escape') finish()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [advance, finish])

  return (
    <div className={`transition-opacity duration-700 ${leaving ? 'opacity-0' : 'opacity-100'}`} onClick={advance}>
      <Stage interactive={false}>
        <Backdrop />
        <group position={[0, 0.45, 5]} scale={0.95}>
          <Guide talk={talk} waving={line === 0} />
        </group>
        <CinematicEffects bloom={1.25} />
      </Stage>

      <div className="pointer-events-none fixed inset-x-0 bottom-0 flex flex-col items-center px-4 pb-14 sm:pb-20">
        <p className="min-h-[5.5rem] max-w-2xl text-center text-xl leading-snug text-white text-shadow-lg sm:min-h-[4.5rem] sm:text-2xl">
          {text.slice(0, shown)}
          <span className="opacity-0">{text.slice(shown)}</span>
        </p>
        <p className={`mt-6 text-xs tracking-[0.2em] text-white/40 uppercase transition-opacity ${done ? 'opacity-100' : 'opacity-0'}`}>
          Tap to continue
        </p>
      </div>

      <button
        onClick={(e) => {
          e.stopPropagation()
          finish()
        }}
        className="fixed top-4 right-4 rounded-full px-3 py-1.5 text-sm text-white/50 transition hover:text-white sm:top-6 sm:right-6"
      >
        Skip
      </button>
    </div>
  )
}
