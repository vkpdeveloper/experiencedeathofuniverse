import type { ComponentType } from 'react'
import type { SoundtrackFactory } from './audio/types'

export type Chapter = {
  /** Timeline position (0..1) where this chapter starts. */
  at: number
  /** Short name. Never shown on screen: used for timeline markers and screen readers. */
  title: string
  /**
   * One true, striking fact shown briefly as the chapter begins.
   * Plain words, at most 8 words, no em dashes.
   */
  fact: string
}

/** What every ending module default-exports. */
export type Scenario = {
  /** Real seconds for the whole ending at 1x speed (60-120). */
  durationSeconds: number
  /** Ordered by `at`; the first must start at 0. */
  chapters: Chapter[]
  /** Where we are in time, in a few words, e.g. "22.2 billion years left". */
  clock: (progress: number) => string
  /** The soundtrack, from the first frame to the last. */
  sound: SoundtrackFactory
  /** The 3D scene. Rendered inside the shared <Canvas>. */
  Scene: ComponentType
  /**
   * The stretch of timeline recorded as this ending's looping menu tile
   * (scripts/previews.mjs). Pick its most gripping few seconds.
   */
  preview: { from: number; to: number }
}
