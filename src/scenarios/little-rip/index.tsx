import { CinematicEffects } from '../../engine/CinematicEffects'
import { formatYears } from '../../engine/physics/format'
import type { Scenario } from '../../engine/types'
import { useShots, type Shot } from '../../engine/useShots'
import { Atoms } from './Atoms'
import { Cosmos } from './Cosmos'
import { HorizonGlow } from './HorizonGlow'
import { ALPHA_CENTER, Nucleus } from './Nucleus'
import { sound } from './sound'
import { StarDeath } from './StarDeath'
import { StarSystem } from './StarSystem'
import { timeAt } from './model'

// The Little Rip: dark energy that grows forever without ever reaching a
// final singularity (Frampton, Ludwick & Scherrer 2011, Model 1). The pull it
// creates overtakes every binding force in nature in turn, and never stops rising.

const SHOTS: Shot[] = [
  { at: 0, target: [0, 0, 0], position: [1.5, 1.0, 2.6], minDistance: 0.3, maxDistance: 4000 },
  { at: 0.05, target: [0, 0, 0], position: [3.4, 2.2, 6.4], minDistance: 0.3, maxDistance: 4000 },
  { at: 0.135, target: [0, 0, 0], position: [1.7, 2.3, 3.3], minDistance: 0.3, maxDistance: 4000 },
  { at: 0.27, target: [0, 0, 0], position: [2.6, 2.8, 4.6], minDistance: 0.3, maxDistance: 4000 },
  { at: 0.395, target: [0, 0, 0], position: [1.2, 4.8, 5.0], minDistance: 0.4, maxDistance: 200 },
  { at: 0.515, target: [0, 0, 0], position: [1.1, 1.2, 5.6], minDistance: 1.6, maxDistance: 80 },
  { at: 0.575, target: [0, 0, 0], position: [2.2, 2.4, 11], minDistance: 1.6, maxDistance: 80 },
  { at: 0.632, target: [-1.5, 0.4, -0.8], position: [1.8, 3.4, 11.5], minDistance: 1, maxDistance: 120 },
  { at: 0.765, target: ALPHA_CENTER, position: offset(ALPHA_CENTER, [2.2, 1.6, 5.2]), minDistance: 0.5, maxDistance: 400 },
  { at: 0.84, target: [0, 0, 0], position: [1.4, 1.0, 3.6], minDistance: 0.5, maxDistance: 400 },
  { at: 0.895, target: [0, 0, 0], position: [1.6, 1.4, 4.4], minDistance: 0.5, maxDistance: 400 },
  { at: 0.94, target: [0, 0, 0], position: [4.2, 3.4, 12], minDistance: 0.5, maxDistance: 400 },
  { at: 0.975, target: [0, 0, 0], position: [9, 7, 27], minDistance: 0.5, maxDistance: 400 },
]

function offset(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

function Scene() {
  useShots(SHOTS)
  return (
    <>
      <HorizonGlow />
      <Cosmos />
      <StarSystem />
      <StarDeath />
      <Atoms />
      <Nucleus />
      <CinematicEffects />
    </>
  )
}

// Every fact comes from the model in model.ts: release times from the
// Nesseris-Perivolaropoulos criterion, sky temperature from Gibbons-Hawking.
const scenario: Scenario = {
  durationSeconds: 120,
  chapters: [
    { at: 0, title: 'Today', fact: 'Here, dark energy grows stronger forever.' },
    // H = H* e^(lambda t), lambda = 3.0e-3 /Gyr: doubling every ln 2 / lambda = 231 Gyr.
    { at: 0.15, title: 'Clusters let go', fact: 'Expansion now doubles every 230 billion years.' },
    // Release at 30 kpc: 1.23 trillion years; at the core: 2.44 trillion years.
    { at: 0.27, title: 'Galaxies unravel', fact: 'The Milky Way unravels from the edge inward.' },
    // TRAPPIST-1-like orbits let go at 9.1 to 9.9 trillion years.
    { at: 0.4, title: 'Planets set free', fact: 'Planets break free 9 trillion years from now.' },
    // Star surface at 11.4, core at 11.7 trillion years.
    { at: 0.52, title: 'Stars pulled apart', fact: 'Stars are torn apart from the outside in.' },
    // Hydrogen atoms let go at 26.0 trillion years.
    { at: 0.645, title: 'Atoms come undone', fact: 'Your atoms have 26 trillion years left.' },
    // Gibbons-Hawking sky temperature passes the Sun's 5,772 K surface at ~25.7 trillion years.
    { at: 0.72, title: 'The sky ignites', fact: 'The sky is now hotter than the Sun.' },
    // Sky passes the Sun's 1.5e7 K core near 28 trillion years; ~1e9 K by now.
    { at: 0.785, title: 'Nuclei torn open', fact: "Space is now hotter than the Sun's core." },
    // Quarks are confined: a stretched string snaps by making a new quark pair.
    { at: 0.865, title: 'Protons torn open', fact: 'Quarks cannot be freed, so new ones appear.' },
    { at: 0.93, title: 'No final moment', fact: 'There is no final moment. Ever.' },
  ],
  clock: (p) => {
    const t = timeAt(p)
    return t < 1e-3 ? 'Today' : `${formatYears(t * 1e9)} from now`
  },
  sound,
  Scene,
  // The red dwarf erupting into threads, inside one shot.
  preview: { from: 0.577, to: 0.627 },
}

export default scenario
