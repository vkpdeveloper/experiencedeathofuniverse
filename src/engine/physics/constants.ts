// SI physical constants (CODATA 2018) and the baseline cosmology used by every
// scenario unless the scenario's own research says otherwise.

export const c = 299_792_458 // m/s
export const G = 6.6743e-11 // m^3 kg^-1 s^-2
export const hbar = 1.054571817e-34 // J s
export const h = 6.62607015e-34 // J s
export const kB = 1.380649e-23 // J/K
export const sigmaSB = 5.670374419e-8 // W m^-2 K^-4

export const planckLength = 1.616255e-35 // m
export const planckTime = 5.391247e-44 // s
export const planckMass = 2.176434e-8 // kg
export const planckDensity = 5.155e96 // kg/m^3

export const solarMass = 1.98847e30 // kg
export const solarRadius = 6.957e8 // m
export const earthMass = 5.9722e24 // kg
export const earthRadius = 6.371e6 // m
export const au = 1.495978707e11 // m

export const secondsPerYear = 3.15576e7 // Julian year
export const lightYear = c * secondsPerYear // m
export const parsec = 3.0856775814913676e16 // m (IAU 2015: 648000/pi au)
export const megaparsec = parsec * 1e6 // m

/**
 * Planck 2018 results VI, Table 2, TT,TE,EE+lowE+lensing+BAO (arXiv:1807.06209).
 * Radiation includes photons (T_CMB = 2.7255 K, Fixsen 2009) and three massless
 * neutrino species (N_eff = 3.046).
 */
export const planck2018 = {
  H0: 67.66, // km/s/Mpc
  omegaM: 0.3111,
  omegaLambda: 0.6889,
  omegaR: 9.14e-5,
  ageGyr: 13.787,
  tCmb: 2.7255, // K
} as const

/** Hubble rate in 1/s from km/s/Mpc. */
export const hubbleSI = (h0KmSMpc: number) => (h0KmSMpc * 1000) / megaparsec

/** Hubble time 1/H0 in Gyr (about 14.45 Gyr for Planck 2018). */
export const hubbleTimeGyr = (h0KmSMpc: number) =>
  1 / hubbleSI(h0KmSMpc) / secondsPerYear / 1e9
