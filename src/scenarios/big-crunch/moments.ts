import { facts, progressAtTemperature, progressAtYearsFromNow, T_CMB } from './model'

/** Real seconds the whole ending takes at 1x. */
export const DURATION_SECONDS = 110

/** Timeline moments, placed where the physics puts them (shared by picture and sound). */
export const at = {
  accelerationEnds: progressAtYearsFromNow(facts.accelerationEndsYears),
  turnaround: progressAtYearsFromNow(facts.turnaroundYears),
  fallingBack: progressAtYearsFromNow(facts.turnaroundYears + 2.2e9),
  clustersMerge: progressAtTemperature(T_CMB / 0.2),
  freezing: progressAtTemperature(273.15),
  fog: progressAtTemperature(3000),
  sunSurface: progressAtTemperature(5772),
  matterBreaks: progressAtTemperature(1e6),
  starsIgnite: progressAtTemperature(1.5e7),
  nucleiBreak: progressAtTemperature(1e10),
  quarks: progressAtTemperature(1.7e12),
  end: progressAtTemperature(1.9e15),
}

/** When we leave the galaxies and stand next to one star. */
export const STAR_PHASE = 0.415

/** The final crush: from here the whole sky is dragged into one shrinking disc. */
export const CRUSH_START = 0.975

/** The disc has closed to a single point. The sound stops dead here. */
export const CRUSH_END = 0.989

/** The last point of light goes out. Black and silent from here to the end. */
export const LIGHTS_OUT = 0.9945
