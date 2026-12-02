export type Soundtrack = {
  /**
   * Called every animation frame, also while paused (the player mutes the
   * output then). Set levels, pitches and filters as a function of progress so
   * scrubbing sounds right, and fire one-shots only when playback crosses a
   * moment (see `crossed`).
   */
  update: (progress: number, playing: boolean) => void
  /** Stop every source. The player disconnects the output afterwards. */
  stop: () => void
  /**
   * Settles once any recordings the soundtrack uses have loaded (or failed).
   * Live playback doesn't wait for it; the offline renderer does.
   */
  ready?: Promise<unknown>
}

/**
 * Builds one ending's sound graph into `out`. Takes a BaseAudioContext so the
 * same code renders offline for checking (scripts/sound.mjs).
 */
export type SoundtrackFactory = (ctx: BaseAudioContext, out: AudioNode) => Soundtrack
