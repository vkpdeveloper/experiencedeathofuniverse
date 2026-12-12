import { useEffect, useState } from 'react'
import { scenarios, type ScenarioMeta } from '../scenarios'
import { navigate, type Route } from '../engine/route'
import { Stage } from '../engine/Stage'
import { useTimeline } from '../engine/timeline'
import type { Scenario } from '../engine/types'
import { Hud } from './Hud'
import { NightSky } from './NightSky'
import { useSoundtrack } from './useSoundtrack'

function Playback({ scenario, meta, route }: { scenario: Scenario; meta: ScenarioMeta; route: Route }) {
  const [flying, setFlying] = useState(false)
  useSoundtrack(scenario.sound)
  return (
    <>
      <Stage flying={flying}>
        <NightSky id={meta.id} />
        <scenario.Scene />
      </Stage>
      {route.params.get('hud') !== '0' && (
        <Hud
          scenario={scenario}
          meta={meta}
          journey={route.params.has('journey')}
          flying={flying}
          setFlying={setFlying}
        />
      )}
    </>
  )
}

export function Player({ meta, route }: { meta: ScenarioMeta; route: Route }) {
  const [scenario, setScenario] = useState<Scenario>()
  const [failed, setFailed] = useState(false)
  const start = route.params.get('t')
  const journey = route.params.has('journey')
  const paused = route.params.get('paused') === '1'
  useEffect(() => {
    let cancelled = false
    const title = document.title
    document.title = `${meta.title} · Death of the Universe`
    meta
      .load()
      .then(({ default: loaded }) => {
        if (cancelled) return
        const t = Number(start)
        const timeline = useTimeline.getState()
        timeline.load(
          loaded.durationSeconds,
          Number.isFinite(t) ? t : 0,
          !paused,
          journey && meta !== scenarios[0] && timeline.progress === 1 ? timeline.speed : 1,
        )
        setScenario(loaded)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
      useTimeline.getState().pause()
      document.title = title
    }
  }, [meta, start, paused, journey])

  if (!scenario)
    return (
      <div className="interlude">
        <h1>{failed ? "Couldn't load this ending" : meta.title}</h1>
        {failed && (
          <button className="secondary" onClick={() => navigate('menu')}>
            All endings
          </button>
        )}
      </div>
    )
  return <Playback meta={meta} scenario={scenario} route={route} />
}
