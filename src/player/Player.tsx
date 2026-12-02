import { useEffect, useState } from 'react'
import type { ScenarioMeta } from '../scenarios'
import type { Route } from '../engine/route'
import { Stage } from '../engine/Stage'
import { useTimeline } from '../engine/timeline'
import type { Scenario } from '../engine/types'
import { Hud } from './Hud'
import { useSoundtrack } from './useSoundtrack'

function Soundtrack({ scenario }: { scenario: Scenario }) {
  useSoundtrack(scenario.sound)
  return null
}

/**
 * Loads one ending's module and plays it. URL params: t (0..1), paused=1,
 * hud=0 (no overlay, for recording previews).
 */
export function Player({ meta, route }: { meta: ScenarioMeta; route: Route }) {
  const [scenario, setScenario] = useState<Scenario>()

  useEffect(() => {
    let cancelled = false
    useTimeline.getState().pause()
    document.title = `${meta.title} · Death of the Universe`
    meta.load().then(({ default: loaded }) => {
      if (cancelled) return
      const t = Number(route.params.get('t') ?? 0)
      useTimeline.getState().load(loaded.durationSeconds, Number.isFinite(t) ? t : 0, route.params.get('paused') !== '1')
      setScenario(loaded)
    })
    return () => {
      cancelled = true
      useTimeline.getState().pause()
      document.title = 'Death of the Universe'
    }
    // Only reload when the ending changes, not when params change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta])

  if (!scenario) return null

  return (
    <>
      <Stage>
        <scenario.Scene />
      </Stage>
      <Soundtrack scenario={scenario} />
      {route.params.get('hud') !== '0' && <Hud scenario={scenario} />}
    </>
  )
}
