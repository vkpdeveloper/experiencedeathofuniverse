import { Vector3 } from 'three'

// The cutoff: a plane beyond which spacetime does not exist. Every material in
// this ending shares these uniforms. They are in view space (recomputed each
// frame from a world plane) so the test stays precise both a few planet radii
// from the camera and across the multiverse.
//
// Anything farther than uCutR from the eye is tested as if it sat at uCutR in
// the same direction. That treats the distant sky like a sphere around the
// viewer, so the edge crosses the stars as a clean line instead of erasing
// half the sky at once.

export const cutUniforms = {
  uCutN: { value: new Vector3(0, 1, 0) },
  uCutD: { value: 1e30 },
  uCutR: { value: 1e30 },
}

export const CUT_GLSL = /* glsl */ `
  uniform vec3 uCutN;
  uniform float uCutD;
  uniform float uCutR;
  // > 0: beyond the edge (nothing there).
  float cutSide(vec3 viewPos) {
    float l = length(viewPos);
    vec3 p = viewPos * min(1.0, uCutR / max(l, 1e-30));
    return dot(p, uCutN) - uCutD;
  }
`

/** The featureless colour of the edge (linear RGB). */
export const EDGE_GLSL = /* glsl */ `
  const vec3 EDGE_COLOR = vec3(0.024, 0.024, 0.026);
`
