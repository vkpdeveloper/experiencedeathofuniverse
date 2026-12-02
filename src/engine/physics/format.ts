// Human-readable numbers across absurd ranges: seconds to 10^(10^122) years.

const SUPERSCRIPT: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴',
  '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '-': '⁻',
}

export const superscript = (n: number | string) =>
  String(n)
    .split('')
    .map((ch) => SUPERSCRIPT[ch] ?? ch)
    .join('')

/** "10³⁹" style power of ten, with an optional mantissa: "2.2 × 10⁻³⁰". */
export function powerOfTen(value: number, digits = 2) {
  if (value === 0) return '0'
  const exp = Math.floor(Math.log10(Math.abs(value)))
  const mantissa = value / 10 ** exp
  const m = Number(mantissa.toPrecision(digits))
  if (m === 1) return `10${superscript(exp)}`
  return `${m} × 10${superscript(exp)}`
}

const SCALES: [number, string][] = [
  [1e12, 'trillion'],
  [1e9, 'billion'],
  [1e6, 'million'],
]

function plainNumber(n: number) {
  for (const [size, word] of SCALES) {
    if (n >= size) return `${Number((n / size).toPrecision(3))} ${word}`
  }
  return n >= 100 ? Math.round(n).toLocaleString('en-US') : String(Number(n.toPrecision(3)))
}

/** A duration given in years, from Planck times to 10^300 years. */
export function formatYears(years: number): string {
  const abs = Math.abs(years)
  const sign = years < 0 ? '-' : ''
  if (abs >= 1e15) return `${sign}${powerOfTen(abs)} years`
  if (abs >= 1) return `${sign}${plainNumber(abs)} ${abs === 1 ? 'year' : 'years'}`
  return sign + formatSeconds(abs * 3.15576e7)
}

/** A duration given in seconds. */
export function formatSeconds(seconds: number): string {
  const s = Math.abs(seconds)
  if (s >= 3.15576e7) return formatYears(seconds / 3.15576e7)
  if (s >= 86400) return `${Number((s / 86400).toPrecision(3))} days`
  if (s >= 3600) return `${Number((s / 3600).toPrecision(3))} hours`
  if (s >= 60) return `${Number((s / 60).toPrecision(3))} minutes`
  if (s >= 1) return `${Number(s.toPrecision(3))} seconds`
  if (s === 0) return '0 seconds'
  return `${powerOfTen(s)} seconds`
}

/** Years given as log10(years), for times too large for a double (10^(10^122)). */
export function formatLog10Years(log10Years: number) {
  if (log10Years < 15) return formatYears(10 ** log10Years)
  if (log10Years < 1e6) return `10${superscript(Math.round(log10Years))} years`
  const exp = Math.floor(Math.log10(log10Years))
  return `10^(10${superscript(exp)}) years`
}

export function formatTemperature(kelvin: number) {
  if (kelvin >= 1e5 || kelvin < 0.01) return `${powerOfTen(kelvin)} K`
  return `${Number(kelvin.toPrecision(3)).toLocaleString('en-US')} K`
}

/** Distances in metres, shown in the most natural unit. */
export function formatDistance(meters: number) {
  const m = Math.abs(meters)
  const ly = m / 9.4607304725808e15
  if (ly >= 1e6) return `${plainNumber(ly)} light-years`
  if (ly >= 0.1) return `${Number(ly.toPrecision(3)).toLocaleString('en-US')} light-years`
  if (m >= 1e9) return `${Number((m / 1.495978707e11).toPrecision(3))} AU`
  if (m >= 1000) return `${plainNumber(m / 1000)} km`
  if (m >= 1) return `${Number(m.toPrecision(3))} m`
  return `${powerOfTen(m)} m`
}
