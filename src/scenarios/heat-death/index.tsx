import { formatLog10Years, formatYears } from '../../engine/physics/format'
import type { Scenario } from '../../engine/types'
import { etaAt, yearsAt } from './model'
import { Scene } from './Scene'
import { sound } from './sound'

function clock(p: number) {
  const years = yearsAt(p)
  if (years < 1e6) return 'Today'
  const eta = etaAt(p)
  return `${eta < 15 ? formatYears(years) : formatLog10Years(eta)} from now`
}

// Facts (docs/universe-deaths/01-heat-death.md): stars almost never collide in
// galaxy mergers; other galaxies leave the visible universe (Krauss & Scherrer
// 2007); red dwarfs live ~10^13 yr and the stellar era ends at ~10^14 yr
// (Laughlin, Bodenheimer & Adams 1997); 90-99% of dead stars are ejected and
// protons decay by ~10^40 yr (Adams & Laughlin 1997); black holes at ~1e-8 K
// are hotter than empty space at 2e-30 K, and an 8e9 Msun hole lasts ~10^97 yr
// (Page 1976).
const scenario: Scenario = {
  durationSeconds: 105,
  chapters: [
    { at: 0, title: 'Today', fact: 'Every star in this sky will die.' },
    { at: 0.07, title: 'Collision', fact: 'Galaxies collide, but their stars almost never touch.' },
    { at: 0.2, title: 'Alone', fact: 'Future astronomers will never see another galaxy.' },
    { at: 0.34, title: 'The last generation', fact: 'Red dwarfs can shine for 10 trillion years.' },
    { at: 0.45, title: 'Lights out', fact: 'The last star dies in 100 trillion years.' },
    { at: 0.55, title: 'The galaxy dissolves', fact: '90% of dead stars get flung into space.' },
    { at: 0.67, title: 'Matter decays', fact: 'By 10⁴⁰ years, every atom may be gone.' },
    { at: 0.75, title: 'Black holes', fact: 'Black holes are now the warmest things left.' },
    { at: 0.885, title: 'The last light', fact: 'The last black hole lasts 10⁹⁷ years.' },
    { at: 0.95, title: 'Forever', fact: 'Nothing will ever happen again.' },
  ],
  clock,
  sound,
  preview: { from: 0.166, to: 0.184 },
  Scene,
}

export default scenario
