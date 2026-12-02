import { useEffect } from 'react'
import type { ScenarioMeta } from '../scenarios'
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
        case 'Escape':
          navigate('menu')
          break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [chapters])
}

function Readouts({ readouts }: { readouts: Scenario['readouts'] }) {
  const progress = useTimeline((s) => Math.round(s.progress * 2000) / 2000)
  return (
    <dl className="grid grid-cols-2 gap-x-5 gap-y-2 sm:grid-cols-1 sm:text-right">
      {readouts(progress).map((r) => (
        <div key={r.label}>
          <dt className="text-[10px] font-medium tracking-[0.14em] text-white/45 uppercase sm:text-[11px]">{r.label}</dt>
          <dd className="text-sm tabular-nums text-white/90 sm:text-base">{r.value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Caption({ chapters }: { chapters: Scenario['chapters'] }) {
  const index = useTimeline((s) => chapters.findLastIndex((c) => c.at <= s.progress + 1e-6))
  const chapter = chapters[Math.max(0, index)]
  return (
    <div key={chapter.at} className="caption-in max-w-xl">
      <p className="text-[11px] font-medium tracking-[0.16em] text-white/50 uppercase">{chapter.title}</p>
      <p className="mt-1.5 text-base leading-snug text-white/90 text-shadow-lg sm:text-lg">{chapter.caption}</p>
    </div>
  )
}

export function Hud({ meta, scenario }: { meta: ScenarioMeta; scenario: Scenario }) {
  useKeyboard(scenario.chapters)
  return (
    <div className="pointer-events-none fixed inset-0 flex flex-col justify-between p-4 sm:p-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="pointer-events-auto">
          <button
            onClick={() => navigate('menu')}
            className="-ml-2 rounded-full px-2 py-1 text-sm text-white/60 transition hover:text-white"
          >
            ← All endings
          </button>
          <h1 className="mt-1 text-2xl font-light tracking-tight text-white sm:text-3xl">{meta.title}</h1>
        </div>
        <Readouts readouts={scenario.readouts} />
      </header>

      <footer className="flex flex-col gap-4">
        <Caption chapters={scenario.chapters} />
        <div className="pointer-events-auto rounded-full bg-black/35 px-2 py-1 ring-1 ring-white/10 backdrop-blur-md">
          <Timeline chapters={scenario.chapters} />
        </div>
      </footer>
    </div>
  )
}
