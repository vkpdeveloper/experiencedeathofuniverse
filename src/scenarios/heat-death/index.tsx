import { formatLog10Years, formatYears } from '../../engine/physics/format'
import type { Scenario } from '../../engine/types'
import { at, DURATION, etaAt, yearsAt } from './model'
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
  durationSeconds: DURATION,
  chapters: [
    { at: 0, title: 'Today', fact: 'Every star in this sky will die.' },
    { at: at(7), title: 'Collision', fact: 'Galaxies collide, but their stars almost never touch.' },
    { at: at(24), title: 'Alone', fact: 'Future astronomers will never see another galaxy.' },
    { at: at(36), title: 'The last generation', fact: 'Red dwarfs can shine for 10 trillion years.' },
    { at: at(46), title: 'Lights out', fact: 'The last star dies in 100 trillion years.' },
    { at: at(59.5), title: 'The galaxy dissolves', fact: '90% of dead stars get flung into space.' },
    { at: at(74.5), title: 'Matter decays', fact: 'By 10⁴⁰ years, every atom may be gone.' },
    { at: at(83), title: 'Black holes', fact: 'Black holes are now the warmest things left.' },
    { at: at(94.5), title: 'The last light', fact: 'The last black hole lasts 10⁹⁷ years.' },
    { at: at(106.5), title: 'Forever', fact: 'Nothing will ever happen again.' },
  ],
  clock,
  sound,
  preview: { from: at(18.6), to: at(21) },
  Scene,
}

export default scenario
