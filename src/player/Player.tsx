import { useEffect, useState } from 'react'
import type { ScenarioMeta } from '../scenarios'
import type { Route } from '../engine/route'
import { Stage } from '../engine/Stage'
import { useTimeline } from '../engine/timeline'
import type { Scenario } from '../engine/types'
import { Hud } from './Hud'

/** Loads one ending's module and plays it. URL params: t (0..1), paused=1. */
export function Player({ meta, route }: { meta: ScenarioMeta; route: Route }) {
  const [scenario, setScenario] = useState<Scenario>()

  useEffect(() => {
    let cancelled = false
    useTimeline.getState().pause()
    meta.load().then(({ default: loaded }) => {
      if (cancelled) return
      const t = Number(route.params.get('t') ?? 0)
      useTimeline.getState().load(loaded.durationSeconds, Number.isFinite(t) ? t : 0, route.params.get('paused') !== '1')
      setScenario(loaded)
    })
    return () => {
      cancelled = true
      useTimeline.getState().pause()
    }
    // Only reload when the ending changes, not when params change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta])

  if (!scenario) {
    return <div className="fixed inset-0 grid place-items-center text-sm tracking-[0.2em] text-white/40 uppercase">Loading</div>
  }

  return (
    <>
      <Stage>
        <scenario.Scene />
      </Stage>
      <Hud meta={meta} scenario={scenario} />
    </>
  )
}
