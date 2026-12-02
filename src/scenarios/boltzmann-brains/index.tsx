import { formatLog10Years } from '../../engine/physics/format'
import type { Scenario } from '../../engine/types'
import { log10YearsAt, P } from './physics'
import { Scene } from './Scene'
import { sound } from './sound'

// Poincaré recurrence and Boltzmann brains. Physics and numbers:
// docs/universe-deaths/11-poincare-recurrence-boltzmann-brains.md.
// Facts: red dwarfs last ~10^13 yr (Laughlin, Bodenheimer & Adams 1997); the
// horizon glows at hbar H / 2 pi k = 2.2e-30 K (Gibbons & Hawking 1977); an
// electron-positron pair costs e^(-5.4e39), a 1 kg brain e^(-1.3e69 ln 10),
// the Sun e^(-2.5e99 ln 10) (De Simone et al. 2010); a lone brain is far
// cheaper than an ordered universe, so it dominates the count of observers
// (Albrecht & Sorbo 2004); recurrence takes ~10^(10^122) yr (Dyson, Kleban &
// Susskind 2002), who read it as a sign the assumptions are wrong.
const scenario: Scenario = {
  durationSeconds: 110,
  chapters: [
    { at: 0, title: 'Today', fact: 'Remember this view. It comes back.' },
    { at: P.fade, title: 'The lights go out', fact: 'The last stars shine for 10 trillion years.' },
    { at: P.horizon, title: 'The last horizon', fact: 'Empty space still glows at 2 × 10⁻³⁰ K.' },
    { at: P.pairs, title: 'Flickers in the dark', fact: 'Matter appears from nothing, by pure chance.' },
    { at: P.atoms, title: 'Atoms from nothing', fact: 'One atom per 10^(10⁴²) years.' },
    { at: P.brain, title: 'A mind from nothing', fact: 'A brain appears, with memories of nothing real.' },
    { at: P.outnumber, title: 'Which one are you?', fact: 'Random brains would vastly outnumber people.' },
    { at: P.star, title: 'Bigger accidents', fact: 'A whole star: once per 10^(10⁹⁹) years.' },
    { at: P.recurrence, title: 'Recurrence', fact: 'Everything returns after 10^(10¹²²) years.' },
    { at: P.home, title: 'Back where you started', fact: 'Most physicists take this as a red flag.' },
  ],
  clock: (p) => (p < 0.012 ? 'Today' : `${formatLog10Years(log10YearsAt(p))} from now`),
  sound,
  preview: { from: 0.53, to: 0.585 },
  Scene,
}

export default scenario
