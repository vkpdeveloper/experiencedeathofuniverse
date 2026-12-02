import { facts, progressAtTemperature, progressAtYearsFromNow, T_CMB } from './model'

/** Timeline moments, placed where the physics puts them (shared by picture and sound). */
export const at = {
  accelerationEnds: progressAtYearsFromNow(facts.accelerationEndsYears),
  turnaround: progressAtYearsFromNow(facts.turnaroundYears),
  fallingBack: progressAtYearsFromNow(facts.turnaroundYears + 2.2e9),
  clustersMerge: progressAtTemperature(T_CMB / 0.2),
  freezing: progressAtTemperature(273.15),
  sunSurface: progressAtTemperature(5772),
  matterBreaks: progressAtTemperature(1e6),
  starsIgnite: progressAtTemperature(1.5e7),
  quarks: progressAtTemperature(1.7e12),
  end: progressAtTemperature(1.9e15),
}

/** When we leave the galaxies and stand next to one star. */
export const STAR_PHASE = 0.415

/** The final crush: the sky closes to a point over this stretch, then nothing. */
export const CRUSH_START = 0.985
