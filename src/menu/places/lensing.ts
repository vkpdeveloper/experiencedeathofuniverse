import { skyGLSL } from '../../engine/universe/Starfield'

/**
 * A ray-traced Schwarzschild black hole, drawn on a camera-facing quad.
 *
 * Every pixel follows its light ray backwards through curved spacetime
 * (units of the Schwarzschild radius rs = 1). For a photon the orbit shape
 * obeys  d²x/dλ² = -3/2 · h² · x / r⁵  (h = |x × v|), which gives the real
 * shadow (radius √27/2 rs), the photon ring, and the far side of the disk
 * lensed up over the hole and down under it.
 *
 * The thin accretion disk starts at the innermost stable orbit (3 rs) and
 * is brightest there. Its light is shifted by orbital Doppler motion
 * (Keplerian orbits: one side comes toward us, brighter and bluer; the
 * other recedes, dimmer and redder) and by gravitational redshift. The
 * colour grading (cream near the hole, copper further out) is artistic. Rays that escape show a lensed
 * starfield.
 *
 * Output is premultiplied: alpha is how much of the scene behind is blocked
 * (1 in the shadow, partly where the disk is), so the ordinary backdrop
 * shows through everywhere the bending is negligible.
 */
export const vertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec3 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
    #include <logdepthbuf_vertex>
  }
`

export const fragment = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  uniform vec3 uHole;
  uniform float uRs;
  uniform vec3 uN;
  uniform vec3 uT;
  uniform float uTime;
  uniform float uGain;
  uniform sampler2D uNoise;
  ${skyGLSL}
  varying vec3 vWorld;

  const float ISCO = 3.0;
  const float OUTER = 11.6;
  const float R = 40.0;

  // Turbulence winds at different angular speeds on neighbouring orbits.
  // Texture coordinates repeat over a full turn, even across atan's seam.
  float gas(float r, float phi) {
    float a = phi / 6.283185;
    float x = log(r);
    vec2 p = vec2(a + x * .32, x);
    vec4 waves = texture2D(uNoise, p * vec2(6., 2.5));
    float swirl = (waves.r - .5) * .13 + .014 * sin(phi * 5. + x * 14.);
    vec2 uv = vec2(a, x + swirl);
    float eddies = texture2D(uNoise, uv * vec2(7., 5.)).a;
    uv.y += (eddies - .5) * .028;
    float streams = texture2D(uNoise, uv * vec2(18., 12.)).g;
    uv.x += .025 * eddies;
    uv.y += .012 * streams;
    float fibres = texture2D(uNoise, uv * vec2(43., 45.)).r;
    float fire = .2 * waves.b + .27 * eddies + .34 * streams + .19 * fibres;
    return .04 + exp(13. * (fire - .525));
  }

  void main() {
    #include <logdepthbuf_fragment>
    vec3 dir = normalize(vWorld - cameraPosition);
    vec3 pos = (cameraPosition - uHole) / uRs;
    vec3 B = cross(uN, uT);

    // Jump to the bounding sphere; outside it light runs nearly straight.
    float b = dot(pos, dir);
    float disc = b * b - (dot(pos, pos) - R * R);
    if (disc < 0.0) discard;
    pos += dir * max(-b - sqrt(disc), 0.0);

    vec3 vel = dir;
    vec3 hv = cross(pos, vel);
    float h2 = dot(hv, hv);
    vec3 col = vec3(0.0);
    float alpha = 0.0;
    bool captured = false;

    for (int i = 0; i < 170; i++) {
      float r = length(pos);
      if (r < 1.0) { captured = true; break; }
      if (r > R + 0.1 && dot(pos, vel) > 0.0) break;
      if (alpha > 0.995) break;
      float dt = clamp(0.059 * r, 0.012, 2.0);
      vec3 prev = pos;
      vec3 mid = pos + .5 * dt * vel;
      float inv = inversesqrt(dot(mid, mid));
      vel -= 1.5 * h2 * mid * (inv * inv * inv * inv * inv) * dt;
      pos = mid + vel * (.5 * dt);

      float d0 = dot(prev, uN);
      float d1 = dot(pos, uN);
      if (d0 * d1 < 0.0) {
        vec3 hit = mix(prev, pos, d0 / (d0 - d1));
        float rh = length(hit);
        if (rh > ISCO && rh < OUTER) {
          // Keplerian speed seen by a static observer: v = √(M / (r - 2M)), M = 1/2.
          float v = sqrt(0.5 / (rh - 1.0));
          float gamma = inversesqrt(1.0 - v * v);
          vec3 orbit = normalize(cross(uN, hit));
          float toward = dot(orbit, -normalize(vel));
          // Total frequency shift: Doppler and gravitational redshift.
          float g = sqrt(1.0 - 1.0 / rh) / (gamma * (1.0 - v * toward));
          float omega = v / rh * 0.48;
          float phi = atan(dot(hit, B), dot(hit, uT)) - uTime * omega;
          float turbulence = texture2D(uNoise, vec2(phi * 1.91, rh * .26)).g;
          float edge = smoothstep(ISCO, ISCO + .7 * turbulence, rh) *
            (1.0 - smoothstep(OUTER * .49, OUTER, rh + turbulence * 1.5));
          float density = gas(rh, phi) * (0.45 + 2.3 * turbulence * turbulence);
          // Relativistic beaming brightens the approaching side (~g³; kept a
          // little gentler so the receding side still reads).
          float bright = (pow(ISCO / rh, 2.6) * 2.8 + 0.05) * pow(g, 2.5);
          vec3 tint = mix(vec3(1., .162, .03), vec3(1., .68, .35), smoothstep(.25, 1.45, g * sqrt(4. / rh)));
          vec3 emit = tint * density * bright * uGain;
          float a = edge * clamp(density * 1.5, 0.0, 0.9);
          col += (1.0 - alpha) * emit * edge;
          alpha += (1.0 - alpha) * a;
        }
      }
    }

    if (captured) {
      alpha = 1.0;
    } else {
      // Where light was bent noticeably, replace the backdrop with the
      // lensed sky.
      float bend = 1.0 - dot(normalize(vel), dir);
      float w = smoothstep(0.045, 0.3, bend);
      col += (1.0 - alpha) * w * sky(normalize(vel));
      alpha += (1.0 - alpha) * w;
    }
    // Unresolved higher-order images pile up close to the critical curve.
    float rim = abs(sqrt(h2) - 2.598076);
    float pixel = clamp(fwidth(sqrt(h2)), .002, .12);
    col += vec3(1., .58, .29) * (1. - alpha + .3) * (.032 / pixel) * exp(-rim / pixel);
    gl_FragColor = vec4(col, alpha);
  }
`
