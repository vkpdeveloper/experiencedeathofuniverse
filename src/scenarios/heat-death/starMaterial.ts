import { AdditiveBlending, Matrix3, ShaderMaterial, Vector3, type Texture } from 'three'
import { relativeLuminance } from '../../engine/physics/blackbody'
import { blackbodyGlsl } from './blackbodyLut'
import { GALAXIES } from './localGroup'

/**
 * The Local Group star shader. Position and light are both computed from the
 * star's attributes and the current time (uEta = log10 years from now), so
 * any frame can be drawn directly, forwards or backwards.
 *
 * Visible light: main sequence (blackbody colour), red giants, red dwarfs
 * heating up at the end, white dwarfs cooling (Mestel: T ~ t^-0.35).
 * After the stars die nothing shines in visible light, so uGhost turns on a
 * faint false-colour view of the cold remnants, and uBhView shows the black
 * holes as markers until they evaporate in a flash.
 */
export function createLocalGroupMaterial(lut: Texture) {
  return new ShaderMaterial({
    uniforms: {
      uBlackbody: { value: lut },
      uEta: { value: 0 },
      uGyr: { value: 0 },
      uCenters: { value: GALAXIES.map(() => new Vector3()) },
      uMats: { value: GALAXIES.map(() => new Matrix3()) },
      uTide: { value: GALAXIES.map(() => 0) },
      uTidePhase: { value: GALAXIES.map(() => 0) },
      uScaleLength: { value: GALAXIES.map((g) => g.scaleLength) },
      uLmcMix: { value: 0 },
      uRemMat: { value: new Matrix3() },
      uOrbitNormal: { value: new Vector3(0, 1, 0) },
      uBurst: { value: 0 },
      uExposure: { value: 1 },
      uGhost: { value: 0 },
      uBhView: { value: 0 },
      uMatter: { value: 1 },
      uLogY10k: { value: Math.log10(relativeLuminance(1e4)) },
      uMinPixels: { value: 1.3 },
      uPixelRatio: { value: 1 },
      uSwirl: { value: 0 },
      uViewportHeight: { value: 1000 },
    },
    vertexShader: /* glsl */ `
      ${blackbodyGlsl}
      attribute vec3 hostLocal;
      attribute vec3 remnant;
      attribute vec3 outward;
      attribute vec2 frame;
      attribute vec2 merge;
      attribute vec4 life;
      attribute vec4 fate;
      attribute vec4 late;

      uniform float uEta;
      uniform float uGyr;
      uniform vec3 uCenters[${GALAXIES.length}];
      uniform mat3 uMats[${GALAXIES.length}];
      uniform float uTide[${GALAXIES.length}];
      uniform float uTidePhase[${GALAXIES.length}];
      uniform float uScaleLength[${GALAXIES.length}];
      uniform float uLmcMix;
      uniform mat3 uRemMat;
      uniform vec3 uOrbitNormal;
      uniform float uBurst;
      uniform float uExposure;
      uniform float uGhost;
      uniform float uBhView;
      uniform float uMatter; // fraction of ordinary matter left
      uniform float uLogY10k;
      uniform float uMinPixels; // CSS pixels
      uniform float uPixelRatio;
      uniform float uSwirl;
      uniform float uViewportHeight;

      varying vec3 vColor;

      // Tidal stretching during the encounter: a two-armed (m = 2) pull along
      // the line to the other galaxy, strongest for outer stars.
      vec3 tidal(vec3 p, int f) {
        float tide = uTide[f];
        if (tide <= 0.0) return p;
        float r = length(p.xz);
        float th = atan(p.z, p.x);
        float q = r / uScaleLength[f];
        float k = tide * smoothstep(0.8, 4.0, q);
        float align = cos(2.0 * (th - uTidePhase[f]));
        r *= 1.0 + k * (1.1 + 1.3 * align);
        th += k * 0.35 * q;
        return vec3(cos(th) * r, p.y + k * 0.25 * r * sin(th - uTidePhase[f]), sin(th) * r);
      }

      // Rotation of v about the unit axis k (Rodrigues).
      vec3 turn(vec3 v, vec3 k, float a) {
        float c = cos(a), s = sin(a);
        return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c);
      }

      void main() {
        int f = int(frame.x + 0.5);
        int h = int(frame.y + 0.5);
        float eta = uEta;
        float kind = fate.x;
        float rem = fate.y;

        // ---- where the star is
        vec3 w = uCenters[f] + uMats[f] * tidal(position, f);
        if (h != f) w = mix(w, uCenters[h] + uMats[h] * tidal(hostLocal, h), uLmcMix);
        float m = smoothstep(merge.x, merge.y, uGyr);
        vec3 settled = uRemMat * remnant;
        // Late life of the galaxy: heavy remnants sink, light ones are flung out.
        if (late.x > 0.0) {
          float span = rem > 2.5 ? 2.5 : 0.7;
          float s = clamp((eta - late.x) / span, 0.0, 1.0);
          // Ejected stars are unbound and keep coasting outward forever
          // (slowed down here so the cloud is seen to thin, not to vanish).
          float coast = rem > 2.5 ? 0.0 : 0.07 * max(eta - late.x - span, 0.0);
          settled += uRemMat * outward * (1.0 - (1.0 - s) * (1.0 - s) * (1.0 - s) + coast);
        }
        // Black holes left in the core orbit each other. Real orbits take ~10^8
        // years, far too fast for this clock, so they turn at a watchable pace.
        if (rem > 2.5) settled = turn(settled, uOrbitNormal, uSwirl * (0.5 + 1.0 * late.w) * smoothstep(30.0, 40.0, eta));
        if (late.y > 0.0) settled *= 1.0 - smoothstep(late.y - 4.0, late.y, eta);
        vec3 p = mix(w, settled, m);
        // Curved, swirling paths while the two galaxies churn together.
        p += cross(uOrbitNormal, p) * m * (1.0 - m) * 1.6;

        // ---- what light it gives
        vec3 col = vec3(0.0);
        float size = fate.w;
        float etaD = life.x;
        float etaY = life.y;
        float b0 = life.w;
        bool dead = eta >= etaD;

        if (kind > 1.5) {
          float alive = 1.0 - smoothstep(etaD - 0.12, etaD, eta);
          col = vec3(1.0, 0.3, 0.5) * b0 * alive * (1.0 + 1.5 * uBurst);
        } else if (kind > 0.5) {
          float alive = 1.0 - smoothstep(etaD - 0.12, etaD, eta);
          col = blackbody(life.z).rgb * b0 * alive * (1.0 + 1.5 * uBurst);
          if (fate.z > 0.0) {
            // Supernova: a short flash, then gone.
            float d = (eta - fate.z) / 0.03;
            float sn = d < 0.0 ? exp(-d * d * 8.0) : exp(-d);
            col += vec3(0.8, 0.88, 1.0) * 14.0 * sn;
            size *= 1.0 + 5.0 * sn;
          }
        } else if (!dead) {
          float T = life.z;
          float b = b0;
          if (rem > 0.5) {
            // Red dwarf near the end of its life: hotter, brighter, bluer.
            float s = smoothstep(etaY, etaD, eta);
            s *= s;
            T = mix(T, 6200.0, s);
            b *= 1.0 + 3.0 * s;
          }
          col = blackbody(T).rgb * b;
        } else if (rem < 0.5 && eta < etaY) {
          float s = clamp((eta - etaD) / max(etaY - etaD, 1e-4), 0.0, 1.0);
          col = blackbody(3400.0).rgb * b0 * (1.0 + 5.0 * sin(3.14159 * s));
          size *= 1.0 + 1.5 * sin(3.14159 * s);
        } else {
          // White dwarf, cooling as T = 10^4 K (t / 1 Gyr)^-0.35.
          float birth = rem < 0.5 ? etaY : etaD;
          float coolLog = max(eta + log(max(1.0 - pow(10.0, birth - eta), 1e-9)) / log(10.0), 6.0);
          float T = min(1e4 * pow(10.0, -0.35 * (coolLog - 9.0)), 30000.0);
          vec4 bb = blackbody(T);
          col = bb.rgb * 0.3 * pow(10.0, 0.5 * (bb.a - uLogY10k));
        }
        col *= uExposure;

        // ---- the dark eras, shown in false colour
        vec3 ghost = vec3(0.0);
        bool remnantBody = dead && rem < 2.5 && (late.y <= 0.0 || eta < late.y);
        if (remnantBody && uGhost > 0.0) {
          // Proton decay: each remnant radiates its mass away and is gone by
          // eta ~38-39 (planets and small remnants first; Adams & Laughlin 1997).
          float gone = 37.7 + 1.3 * late.w;
          float left = 1.0 - smoothstep(gone - 0.8, gone, eta);
          vec3 ember = mix(vec3(0.6, 0.66, 1.0), vec3(0.95, 0.42, 0.22), pow(uMatter, 0.3));
          // Each one flares briefly as the last of its mass turns to light.
          float flare = smoothstep(gone - 0.8, gone - 0.35, eta) * (1.0 - smoothstep(gone - 0.35, gone, eta));
          ghost = ember * 0.3 * uGhost * left * (0.6 + 0.8 * fract(late.w * 7.31)) * (1.0 + 4.0 * flare);
        }
        if (rem > 2.5 && dead) {
          float d = eta - late.z;
          if (d < 0.0) ghost += vec3(0.62, 0.55, 1.0) * 0.5 * uBhView;
          float flash = d < 0.0 ? exp(-d * d / 0.002) : exp(-d / 0.03) * step(d, 0.4);
          col += vec3(0.75, 0.85, 1.0) * 9.0 * flash;
          size *= 1.0 + 1.0 * uBhView + 0.6 * flash;
        }

        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float px = size * projectionMatrix[1][1] * uViewportHeight * 0.5 / max(-mv.z, 1e-9);
        // Unresolved points keep a minimum size but lose brightness (flux is conserved).
        float minPx = uMinPixels * uPixelRatio;
        float dim = clamp(px / minPx, 0.0, 1.0);
        gl_PointSize = clamp(max(px, minPx), 0.0, 48.0 * uPixelRatio);
        // Ghosts are a diagram, not light, so they keep a readable brightness.
        vColor = col * dim * dim + ghost * sqrt(dim);
        if (dot(vColor, vColor) < 1e-9) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0) discard;
        float core = exp(-r2 * 7.0);
        float halo = 0.14 * exp(-r2 * 2.2);
        gl_FragColor = vec4(vColor * (core + halo), 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}
