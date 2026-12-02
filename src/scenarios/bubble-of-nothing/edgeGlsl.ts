import { Vector3 } from 'three'

/**
 * Uniforms describing the edge of space, shared by every material in the
 * scene (one object, so updating it once updates them all). Coordinates are
 * view units around the focus. The edge is stored as a sphere anchored at its
 * point nearest the focus, which keeps 32-bit floats accurate both when the
 * hole is a Planck length across and when it is 10^15 view units wide.
 */
export function createEdgeUniforms() {
  return {
    uBA: { value: new Vector3() },
    uBN: { value: new Vector3(1, 0, 0) },
    uBW: { value: 1 },
    uBOn: { value: 0 },
  }
}

export type EdgeUniforms = ReturnType<typeof createEdgeUniforms>

/**
 * GLSL helpers. Each material also has `uRatio`: its layer's scale relative to
 * true view units. Layers far from the focus are compressed toward the camera
 * so their coordinates fit in floats; below 1e-3 they are treated as being at
 * infinity (directions only).
 */
export const edgeGlsl = /* glsl */ `
  uniform vec3 uBA;
  uniform vec3 uBN;
  uniform float uBW;
  uniform float uBOn;
  uniform float uRatio;

  // Signed distance from the edge of space: > 0 where space still exists,
  // < 0 where it does not. Algebraically |p - centre| - W, rearranged so
  // nothing cancels when W is huge.
  float edgeDist(vec3 p) {
    if (uBOn < 0.5) return 1e30;
    vec3 q = p - uBA;
    float a = dot(q, uBN);
    float l2 = max(dot(q, q) - a * a, 0.0);
    float wa = uBW + a;
    return (2.0 * uBW * a + a * a + l2) / (sqrt(wa * wa + l2) + uBW + 1e-30);
  }

  // Distance along the ray e + d s to the edge, or -1 if the ray misses it.
  float edgeHit(vec3 e, vec3 d) {
    if (uBOn < 0.5) return -1.0;
    float sdE = edgeDist(e);
    if (sdE <= 0.0) return 0.0;
    vec3 q = e - uBA;
    float b = dot(q, d) + uBW * dot(uBN, d);
    if (b >= 0.0) return -1.0;
    float cc = sdE * (sdE + 2.0 * uBW);
    float disc = b * b - cc;
    if (disc < 0.0) return -1.0;
    return cc / (-b + sqrt(disc));
  }

  // Ray from the camera to a point of this layer. dist is in true view units,
  // or 1e30 for layers at infinity.
  void layerRay(vec3 w, out vec3 dir, out float dist) {
    vec3 rel = w - cameraPosition * uRatio;
    float l = length(rel);
    dir = rel / max(l, 1e-30);
    dist = uRatio < 1e-3 ? 1e30 : l / uRatio;
  }

  // 1 where a point of this layer can be seen; 0 where its space has been
  // deleted, or where it sits behind the hole (no light crosses it).
  float seeLayerPoint(vec3 w) {
    if (uBOn < 0.5) return 1.0;
    vec3 dir;
    float dist;
    layerRay(w, dir, dist);
    if (dist < 1e29 && edgeDist(cameraPosition + dir * dist) <= 0.0) return 0.0;
    float hit = edgeHit(cameraPosition, dir);
    return hit >= 0.0 && hit < dist ? 0.0 : 1.0;
  }

  // Light cannot enter the hole, so its edge acts like a mirror. The edge
  // rushes at whatever it reflects, which shifts the returning light far
  // beyond blue: seen face-on almost none of it is left to see. Only light
  // that glances off (the rim of a hole seen whole) comes back bright. The
  // curve is a choice, not a computed result.
  float edgeReflectance(float cosI) {
    float f = 1.0 - clamp(cosI, 0.0, 1.0);
    float f2 = f * f;
    return 0.03 + 0.92 * f2 * f2;
  }

  // Mirror image of a layer point in the edge, as seen from the camera.
  // Returns reflectance (0 = no image) and writes the image position (layer
  // space), the edge normal at the reflection point, the cosine of the angle
  // of incidence and the image's linear magnification (x along the normal as
  // seen on screen, y around the rim).
  // A convex mirror (focal length f = W/2) shrinks images: an object u from
  // the mirror, seen from L away, appears (u + L) f / (L (u + f) + u f) times
  // as large as it would without the mirror (f / (L + f) for u at infinity).
  // Seen at an angle the mirror is astigmatic: f cos i along the normal and
  // f / cos i around the rim, so images near the rim are squeezed into thin
  // arcs. Curved edges solve the mirror point iteratively (Alhazen's
  // problem); edges much larger than the view are locally flat.
  float mirrorLayerPoint(vec3 w, out vec3 wImg, out vec3 mOut, out float cosI, out vec2 mag) {
    wImg = w;
    mOut = uBN;
    cosI = 1.0;
    mag = vec2(1.0);
    if (uBOn < 0.5) return 0.0;
    vec3 e = cameraPosition;
    if (edgeDist(e) <= 0.0) return 0.0;
    vec3 dir;
    float dist;
    layerRay(w, dir, dist);
    bool far = dist > 1e29;
    vec3 q = e + dir * (far ? 1.0 : dist);
    if (!far && edgeDist(q) <= 0.0) return 0.0;
    vec3 imgDir;
    float path = -1.0;
    if (uBW > 1e4) {
      vec3 m = normalize((far ? e : q) - uBA + uBN * uBW);
      if (far) {
        if (dot(dir, m) <= 0.0) return 0.0;
        imgDir = dir - 2.0 * dot(dir, m) * m;
      } else {
        vec3 r = q - 2.0 * edgeDist(q) * m - e;
        path = length(r);
        imgDir = r / path;
      }
      cosI = -dot(imgDir, m);
      mOut = m;
      if (cosI <= 0.0) return 0.0;
    } else {
      vec3 C = uBA - uBN * uBW;
      vec3 m = normalize(normalize(e - C) + (far ? dir : normalize(q - C)));
      for (int i = 0; i < 6; i++) {
        vec3 M = C + uBW * m;
        vec3 toQ = far ? dir : normalize(q - M);
        m = normalize(m + normalize(normalize(e - M) + toQ));
      }
      vec3 M = C + uBW * m;
      vec3 toE = e - M;
      float lE = length(toE);
      toE /= lE;
      vec3 toQ = far ? dir : normalize(q - M);
      cosI = dot(m, toE);
      if (cosI <= 0.0 || dot(m, toQ) <= 0.0) return 0.0;
      imgDir = -toE;
      float u = far ? 1e30 : length(q - M);
      if (!far) path = lE + u;
      mOut = m;
      vec2 f = 0.5 * uBW * vec2(cosI, 1.0 / max(cosI, 1e-3));
      mag = far ? f / (lE + f) : (u + lE) * f / (lE * (u + f) + u * f);
    }
    float layerDist = length(w - e * uRatio);
    wImg = e * uRatio + imgDir * (path < 0.0 ? layerDist : path * uRatio);
    return edgeReflectance(cosI);
  }
`
