import type { Scenario } from '../engine/types'

type Loader = () => Promise<{ default: Scenario }>

// Menu metadata lives here so the menu never loads a scenario's code.
// Each ending also has a looping preview at public/previews/<id>.mp4 (and a
// .jpg poster), recorded from the real scene by scripts/previews.mjs.
export const scenarios = [
  { id: 'heat-death', title: 'Heat Death', load: () => import('./heat-death') },
  { id: 'big-rip', title: 'Big Rip', load: () => import('./big-rip') },
  { id: 'little-rip', title: 'Little Rip', load: () => import('./little-rip') },
  { id: 'big-crunch', title: 'Big Crunch', load: () => import('./big-crunch') },
  { id: 'big-bounce', title: 'Big Bounce', load: () => import('./big-bounce') },
  { id: 'cyclic', title: 'Cyclic Universe', load: () => import('./cyclic') },
  { id: 'conformal-cyclic', title: "Penrose's Cycles", load: () => import('./conformal-cyclic') },
  { id: 'vacuum-decay', title: 'Vacuum Decay', load: () => import('./vacuum-decay') },
  { id: 'bubble-of-nothing', title: 'Bubble of Nothing', load: () => import('./bubble-of-nothing') },
  { id: 'everything-evaporates', title: 'Everything Evaporates', load: () => import('./everything-evaporates') },
  { id: 'boltzmann-brains', title: 'Boltzmann Brains', load: () => import('./boltzmann-brains') },
  { id: 'end-of-time', title: 'The End of Time', load: () => import('./end-of-time') },
] as const satisfies readonly { id: string; title: string; load: Loader }[]

export type ScenarioMeta = (typeof scenarios)[number]
export type ScenarioId = ScenarioMeta['id']

export const findScenario = (id: string) => scenarios.find((s) => s.id === id)
