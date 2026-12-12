import { useEffect, useRef } from 'react'
import { getAudio, useSound } from '../engine/audio/context'
import { gain } from '../engine/audio/synth'
import { flyby, resonance, rumble } from '../engine/audio/textures'

export function useAmbience(index: number) {
  const muted = useSound((s) => s.muted)
  const previous = useRef(index)
  const bus = useRef<GainNode>(null)
  useEffect(() => {
    if (muted) return
    const { ctx, master } = getAudio()
    const output = gain(ctx, 0)
    bus.current = output
    output.connect(master)
    const chord = resonance(ctx, [110, 164.81, 220, 261.63, 329.63])
    const bass = rumble(ctx, 74)
    chord.out.gain.value = 1
    bass.out.gain.value = 0.8
    chord.out.connect(output)
    bass.out.connect(output)
    output.gain.setTargetAtTime(0.054, ctx.currentTime, 0.4)
    return () => {
      bus.current = null
      output.gain.setTargetAtTime(0, ctx.currentTime, 0.08)
      setTimeout(() => {
        chord.stop()
        bass.stop()
        output.disconnect()
      }, 550)
    }
  }, [muted])
  useEffect(() => {
    if (bus.current && index !== previous.current) {
      flyby(getAudio().ctx, bus.current, {
        seconds: 2.5,
        pitch: 420,
        gain: 2,
        pan: Math.sign(index - previous.current),
      })
    }
    previous.current = index
  }, [index])
}
