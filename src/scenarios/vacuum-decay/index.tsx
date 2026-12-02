import { formatDistance, formatSeconds, powerOfTen, superscript } from '../../engine/physics/format'
import type { Readout, Scenario } from '../../engine/types'
import { LIFETIME_LOG10_YEARS, vacuumState } from './model'
import { Scene } from './Scene'

function wallSpeed(gamma: number) {
  // v/c = sqrt(1 - 1/gamma^2); for large gamma, 1 - v/c ~ 1 / (2 gamma^2).
  const shortfall = 1 - Math.sqrt(1 - 1 / (gamma * gamma))
  if (shortfall > 1e-3) return `${((1 - shortfall) * 100).toFixed(1)}% of light`
  return `light speed, less 1 part in ${powerOfTen(2 * gamma * gamma, 1)}`
}

const lifetime: Readout = { label: 'Vacuum lifetime', value: `about 10${superscript(LIFETIME_LOG10_YEARS)} years` }

const scenario: Scenario = {
  durationSeconds: 110,
  chapters: [
    {
      at: 0,
      title: 'Today',
      caption: 'The universe as it is today, seen from a random corner of space. Our galaxy and its neighbours, calm and ordinary.',
    },
    {
      at: 0.07,
      title: 'A quantum accident',
      caption:
        'In a distant galaxy, by pure chance, the Higgs field (which gives particles their mass) tunnels into a deeper state. A bubble of this new vacuum appears, and its wall is soon racing outward at light speed.',
    },
    {
      at: 0.235,
      title: 'Swallowing galaxies',
      caption:
        'The wall sweeps through the cosmic web, erasing galaxy after galaxy. Inside, particles might become vastly heavier, so atoms, stars and chemistry cannot exist.',
    },
    {
      at: 0.35,
      title: 'The collapse inside',
      caption:
        'The new vacuum has negative energy, so everything inside collapses under its own gravity. Coleman and De Luccia called it "the ultimate ecological catastrophe".',
    },
    {
      at: 0.47,
      title: 'Where the wall really is',
      caption:
        'A god\'s-eye view of the true situation: the wall is closing on the Milky Way at the speed of light, and half the sky is already gone. (The faint glow only marks the wall for you.)',
    },
    {
      at: 0.575,
      title: 'What Earth sees',
      caption:
        'From Earth, the sky looks perfectly normal. Light that could show the wall moves no faster than the wall, so the news and the wall arrive together.',
    },
    {
      at: 0.665,
      title: 'Earth, unaware',
      caption: 'The wall is closing on Earth at the speed of light. No telescope, detector or living thing can sense it coming.',
    },
    {
      at: 0.8,
      title: 'The last second',
      caption:
        'One second left, and the wall is closer than the Moon. The earliest possible warning reaches us just 10⁻⁴² seconds before the wall does.',
    },
    {
      at: 0.9,
      title: 'Gone',
      caption:
        'That was it. No flash, no sound, no pain: a body is crossed in 7 billionths of a second, far faster than a nerve can carry a signal.',
    },
    {
      at: 0.95,
      title: 'Forever',
      caption:
        'The wall keeps growing at light speed, forever. Only galaxies more than 16.7 billion light-years away are safe: space expands too fast for it to reach them.',
    },
  ],
  readouts: (p) => {
    const s = vacuumState(p)
    if (s.phase === 'before') {
      return [
        { label: 'Bubble age', value: 'no bubble' },
        { label: 'Wall distance', value: '-' },
        { label: 'Arrives in', value: '-' },
        { label: 'Wall speed', value: '-' },
        lifetime,
      ]
    }
    if (s.phase === 'after') {
      return [
        { label: 'Bubble age', value: formatSeconds(s.sinceNucleation) },
        { label: 'Wall distance', value: `${formatDistance(-s.wallDistance)} past Earth` },
        { label: 'Arrives in', value: 'arrived' },
        { label: 'Wall speed', value: wallSpeed(s.gamma) },
        lifetime,
      ]
    }
    return [
      { label: 'Bubble age', value: formatSeconds(s.sinceNucleation) },
      { label: 'Wall distance', value: formatDistance(s.wallDistance) },
      { label: 'Arrives in', value: formatSeconds(s.untilArrival) },
      { label: 'Wall speed', value: wallSpeed(s.gamma) },
      lifetime,
    ]
  },
  Scene,
}

export default scenario
