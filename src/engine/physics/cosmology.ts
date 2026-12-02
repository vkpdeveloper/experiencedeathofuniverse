import { hubbleTimeGyr, planck2018 } from './constants'

/**
 * One energy component of the universe, normalised so that today (a = 1)
 * its density is `omega` times the critical density.
 */
export type Component = {
  omega: number
  /** Equation of state p / (rho c^2) at scale factor a. */
  w: (a: number) => number
  /** rho(a) / rho(1). Must be consistent with w(a). */
  density: (a: number) => number
}

export const matter = (omega: number): Component => ({
  omega,
  w: () => 0,
  density: (a) => a ** -3,
})

export const radiation = (omega: number): Component => ({
  omega,
  w: () => 1 / 3,
  density: (a) => a ** -4,
})

/** Constant equation of state w (w = -1 is a cosmological constant). */
export const constantW = (omega: number, w: number): Component => ({
  omega,
  w: () => w,
  density: (a) => a ** (-3 * (1 + w)),
})

/** Chevallier-Polarski-Linder dark energy, w(a) = w0 + wa (1 - a). */
export const cpl = (omega: number, w0: number, wa: number): Component => ({
  omega,
  w: (a) => w0 + wa * (1 - a),
  density: (a) => a ** (-3 * (1 + w0 + wa)) * Math.exp(-3 * wa * (1 - a)),
})

/** Spatial curvature as an effective component (omega_k = 1 - sum of the rest). */
export const curvature = (omegaK: number): Component => ({
  omega: omegaK,
  w: () => -1 / 3,
  density: (a) => a ** -2,
})

export const lambdaCdm = (): Component[] => [
  matter(planck2018.omegaM),
  radiation(planck2018.omegaR),
  constantW(planck2018.omegaLambda, -1),
]

/** H(a) / H0 for an expanding branch. NaN when the total density is negative. */
export function hubbleRatio(components: Component[], a: number) {
  const e2 = components.reduce((sum, c) => sum + c.omega * c.density(a), 0)
  return Math.sqrt(e2)
}

/**
 * Second Friedmann equation in units of H0: (d^2 a / dt^2) / H0^2.
 * Using the acceleration equation (instead of da/dt = aH) lets solutions turn
 * around, so recollapse and crunches come out naturally.
 */
function acceleration(components: Component[], a: number) {
  let sum = 0
  for (const c of components) sum += c.omega * c.density(a) * (1 + 3 * c.w(a))
  return -0.5 * a * sum
}

export type ExpansionSample = {
  /** Time from now in Gyr (negative = past). */
  tGyr: number
  /** Scale factor, 1 today. */
  a: number
  /** Hubble rate in units of today's H0 (negative while contracting). */
  hRatio: number
}

export type ExpansionHistory = {
  samples: ExpansionSample[]
  /** Linear interpolation of the scale factor at a time from now in Gyr. */
  aAt: (tGyr: number) => number
  hAt: (tGyr: number) => number
  /** Why integration stopped: reached the requested time, a crunch, or a rip. */
  ending: 'time' | 'crunch' | 'rip'
}

/**
 * Integrates the scale factor forward from today with RK4 on (a, da/dt).
 * Stops at `untilGyr`, when a falls below `crunchA`, or when a exceeds `ripA`.
 */
export function integrateExpansion(
  components: Component[],
  {
    untilGyr,
    steps = 4000,
    h0 = planck2018.H0,
    crunchA = 1e-3,
    ripA = 1e30,
  }: { untilGyr: number; steps?: number; h0?: number; crunchA?: number; ripA?: number },
): ExpansionHistory {
  const tH = hubbleTimeGyr(h0)
  const dtau = untilGyr / tH / steps // time step in Hubble times
  let a = 1
  let v = hubbleRatio(components, 1) // da/dtau today
  const samples: ExpansionSample[] = [{ tGyr: 0, a, hRatio: v / a }]
  let ending: ExpansionHistory['ending'] = 'time'

  for (let i = 1; i <= steps; i++) {
    const k1a = v
    const k1v = acceleration(components, a)
    const k2a = v + 0.5 * dtau * k1v
    const k2v = acceleration(components, a + 0.5 * dtau * k1a)
    const k3a = v + 0.5 * dtau * k2v
    const k3v = acceleration(components, a + 0.5 * dtau * k2a)
    const k4a = v + dtau * k3v
    const k4v = acceleration(components, a + dtau * k3a)
    a += (dtau / 6) * (k1a + 2 * k2a + 2 * k3a + k4a)
    v += (dtau / 6) * (k1v + 2 * k2v + 2 * k3v + k4v)
    samples.push({ tGyr: i * dtau * tH, a, hRatio: v / a })
    if (a < crunchA) {
      ending = 'crunch'
      break
    }
    if (a > ripA || !Number.isFinite(a)) {
      ending = 'rip'
      break
    }
  }

  const lookup = (tGyr: number, pick: (s: ExpansionSample) => number) => {
    const last = samples[samples.length - 1]
    if (tGyr <= 0) return pick(samples[0])
    if (tGyr >= last.tGyr) return pick(last)
    const x = (tGyr / last.tGyr) * (samples.length - 1)
    const i = Math.floor(x)
    const f = x - i
    return pick(samples[i]) * (1 - f) + pick(samples[i + 1]) * f
  }

  return {
    samples,
    aAt: (t) => lookup(t, (s) => s.a),
    hAt: (t) => lookup(t, (s) => s.hRatio),
    ending,
  }
}

/** Redshift seen today for light emitted at scale factor a_emit (observer at a_obs). */
export const redshift = (aEmit: number, aObs = 1) => aObs / aEmit - 1

/** CMB temperature at scale factor a. */
export const cmbTemperature = (a: number) => planck2018.tCmb / a
