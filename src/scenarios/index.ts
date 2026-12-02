import type { Scenario } from '../engine/types'

type Loader = () => Promise<{ default: Scenario }>

export const groups = [
  { id: 'fade', title: 'Fade out' },
  { id: 'torn', title: 'Torn apart' },
  { id: 'cycle', title: 'Collapse and rebirth' },
  { id: 'sudden', title: 'No warning' },
] as const

// Menu metadata lives here so the menu never loads a scenario's code.
export const scenarios = [
  { id: 'heat-death', number: 1, group: 'fade', title: 'Heat Death', line: 'The lights go out, one by one, forever.', load: () => import('./heat-death') },
  { id: 'big-rip', number: 2, group: 'torn', title: 'Big Rip', line: 'Space expands so fast it tears atoms apart.', load: () => import('./big-rip') },
  { id: 'little-rip', number: 3, group: 'torn', title: 'Little Rip', line: 'A rip with no final moment, only an endless pull.', load: () => import('./little-rip') },
  { id: 'big-crunch', number: 4, group: 'cycle', title: 'Big Crunch', line: 'Expansion stops, and the sky catches fire.', load: () => import('./big-crunch') },
  { id: 'big-bounce', number: 5, group: 'cycle', title: 'Big Bounce', line: 'Crushed to the limit of space, then thrown back out.', load: () => import('./big-bounce') },
  { id: 'cyclic', number: 6, group: 'cycle', title: 'Cyclic Universe', line: 'Every ending is the start of the next universe.', load: () => import('./cyclic') },
  { id: 'conformal-cyclic', number: 7, group: 'cycle', title: "Penrose's Cycles", line: 'When nothing has mass, size stops meaning anything.', load: () => import('./conformal-cyclic') },
  { id: 'vacuum-decay', number: 8, group: 'sudden', title: 'Vacuum Decay', line: 'A bubble of new physics, arriving at light speed.', load: () => import('./vacuum-decay') },
  { id: 'bubble-of-nothing', number: 9, group: 'sudden', title: 'Bubble of Nothing', line: 'A hole where space itself ends.', load: () => import('./bubble-of-nothing') },
  { id: 'everything-evaporates', number: 10, group: 'fade', title: 'Everything Evaporates', line: 'Even planets and people slowly glow away.', load: () => import('./everything-evaporates') },
  { id: 'boltzmann-brains', number: 11, group: 'fade', title: 'Boltzmann Brains', line: 'Nothing ends. Everything happens again, by chance.', load: () => import('./boltzmann-brains') },
  { id: 'end-of-time', number: 12, group: 'sudden', title: 'The End of Time', line: 'No collapse, no fire. Time simply stops.', load: () => import('./end-of-time') },
] as const satisfies readonly {
  id: string
  number: number
  group: (typeof groups)[number]['id']
  title: string
  line: string
  load: Loader
}[]

export type ScenarioMeta = (typeof scenarios)[number]
export type ScenarioId = ScenarioMeta['id']

export const findScenario = (id: string) => scenarios.find((s) => s.id === id)
