import { clamp, smoothstep } from '../engine/mapping'

// The intro's script. Everything in the intro (text, camera, the star, the
// sound) is a function of story time: seconds since it began. A tap jumps
// story time to the next line.

/** What the last star says, and how long each line holds. */
export const LINES = [
  { text: "Hi. I'm the last star.", seconds: 3 },
  { text: 'That black hole is eating me.', seconds: 3.4 },
  { text: "It's okay. Everything ends.", seconds: 3 },
  { text: 'The universe could end 12 ways.', seconds: 3.2 },
  { text: 'Pick one. Watch it happen.', seconds: 3 },
  { text: "I'll go first.", seconds: 2.2 },
] as const

/** She wakes up before she speaks. */
export const OPEN = 1.8
/** When each line lands. */
export const STARTS = LINES.map((_, i) => LINES.slice(0, i).reduce((sum, line) => sum + line.seconds, OPEN))
/** Her last word is said: she lets go and falls. */
export const FALL_AT = STARTS[LINES.length - 1] + LINES[LINES.length - 1].seconds
/** She crosses the horizon and the disk flares with her light. */
export const HORIZON_AT = FALL_AT + 2.6
/** The viewer follows her in. */
export const DIVE_AT = HORIZON_AT - 0.3
export const DURATION = HORIZON_AT + 1.8
/** Skipping lands here: the last of the dive, just before the screen goes black. */
export const SKIP_TO = DURATION - 0.8

/** The line on screen: -1 before the first, LINES.length once she has let go. */
export const lineAt = (t: number) => (t >= FALL_AT ? LINES.length : STARTS.findLastIndex((start) => start <= t))

/** 0..1 through her talking. */
export const talkAt = (t: number) => clamp((t - OPEN) / (FALL_AT - OPEN))
/** 0 as she lets go, 1 at the horizon. */
export const fallAt = (t: number) => clamp((t - FALL_AT) / (HORIZON_AT - FALL_AT))

/** How black the screen is: it opens from black and ends inside the hole. */
export const blackAt = (t: number) => Math.max(1 - smoothstep(0.1, OPEN - 0.3, t), smoothstep(DURATION - 0.6, DURATION - 0.05, t))

/**
 * Her acting. She has no mouth, so it is all in the eyes: she wakes, smiles
 * hello, glances back at the hole, takes it calmly, and shuts her eyes as
 * she goes. `speak` is the flash of light that lands with each line.
 */
export function act(t: number) {
  const line = lineAt(t)
  const into = line >= 0 && line < LINES.length ? t - STARTS[line] : 0
  const during = (from: number, to: number) => smoothstep(from, from + 0.25, into) * (1 - smoothstep(to, to + 0.3, into))
  let gazeX = 0
  let gazeY = 0
  let open = 1
  let smile = 0
  if (line === -1) {
    open = smoothstep(OPEN - 1, OPEN - 0.5, t)
  } else if (line === 0) {
    smile = during(0.15, 1.6)
  } else if (line === 1) {
    gazeX = 0.25 * during(0.5, 2)
    gazeY = 0.55 * during(0.5, 2)
  } else if (line === 2) {
    open = 0.75
    smile = 0.8 * during(1.1, 3)
  } else if (line === 3) {
    open = 1.1
  } else if (line === 5) {
    smile = during(0.1, 3)
  } else if (line === LINES.length) {
    gazeX = 0.15
    gazeY = 0.6
    open = 0.1
  }
  const speak = line >= 0 && line < LINES.length ? Math.exp(-into * 2.5) : 0
  return { gazeX, gazeY, open, smile, speak }
}
