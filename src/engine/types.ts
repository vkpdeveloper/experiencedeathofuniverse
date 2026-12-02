import type { ComponentType } from 'react'

export type Chapter = {
  /** Timeline position (0..1) where this chapter starts. */
  at: number
  title: string
  /** One or two short sentences shown while the chapter plays. */
  caption: string
}

export type Readout = { label: string; value: string }

/** What every ending module default-exports. */
export type Scenario = {
  /** Real seconds for the whole ending at 1x speed (60-120). */
  durationSeconds: number
  /** Ordered by `at`; the first must start at 0. */
  chapters: Chapter[]
  /** Live numbers for the HUD at a given progress (time, temperature, ...). */
  readouts: (progress: number) => Readout[]
  /** The 3D scene. Rendered inside the shared <Canvas>. */
  Scene: ComponentType
}
