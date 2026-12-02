import { useEffect } from 'react'
import { getAudio, useSound } from '../engine/audio/context'
import type { SoundtrackFactory } from '../engine/audio/types'
import { useTimeline } from '../engine/timeline'

/**
 * Runs an ending's soundtrack: updates it every animation frame from the
 * timeline, and fades it out while paused or muted.
 */
export function useSoundtrack(factory: SoundtrackFactory) {
  useEffect(() => {
    const { ctx, master } = getAudio()
    const bus = ctx.createGain()
    bus.gain.value = 0
    bus.connect(master)
    const track = factory(ctx, bus)

    let audible = false
    let frame = requestAnimationFrame(function tick() {
      const { progress, playing } = useTimeline.getState()
      const wanted = playing && !useSound.getState().muted
      if (wanted !== audible) {
        audible = wanted
        bus.gain.setTargetAtTime(wanted ? 1 : 0, ctx.currentTime, wanted ? 0.25 : 0.08)
      }
      track.update(progress, playing)
      frame = requestAnimationFrame(tick)
    })

    return () => {
      cancelAnimationFrame(frame)
      bus.gain.setTargetAtTime(0, ctx.currentTime, 0.08)
      setTimeout(() => {
        track.stop()
        bus.disconnect()
      }, 500)
    }
  }, [factory])
}
