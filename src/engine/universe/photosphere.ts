// Convection across three spatial scales, sampled on a sphere without UV seams.
export const photosphere = /* glsl */ `
  uniform sampler2D uNoise;
  vec4 wrap(vec3 n, float scale, float drift) {
    vec3 w = pow(abs(n), vec3(4.0));
    w /= w.x + w.y + w.z;
    return texture2D(uNoise, n.yz * scale + drift) * w.x
         + texture2D(uNoise, n.zx * scale + drift * 1.3) * w.y
         + texture2D(uNoise, n.xy * scale - drift) * w.z;
  }
  float convectionLight(vec3 n, float uTime, out float heat) {
    // Advect the small cells along the boundaries of larger flows.
    vec4 wide = wrap(n, .89, uTime * .0015);
    vec3 flow = n + .045 * (wide.gba - .5);
    vec4 convection = wrap(flow, 4., uTime * .004);
    flow += .035 * (convection.rgb - .5);
    float network = wrap(flow, 11., -.003 * uTime).b;
    float grains = wrap(flow + network * .009, 16., uTime * .011).r;
    float lane = abs(network - .5) * 2.;
    float regions = wide.b + .27 * convection.r + .23 * network;
    float spots = 1. - smoothstep(.39,.46,regions);
    float plage = smoothstep(.76, .98, regions);
    float filaments = pow(1. - lane, 7.) * (.15 + plage);
    heat = .33 * convection.a + .47 * grains + .20 * wide.r;
    float granulation = exp(3.8 * (heat - .53)) * (.65 + .65 * lane);
    return (granulation + filaments + plage * grains) * (1. - .97 * spots);
  }
`
