import { noiseTexture } from '../../engine/universe/noise'

// A close, tidally lit world. Reconstruct the terrain normal from the height
// field in screen space so the grazing light picks out individual ridges.
export function Horizon() {
  return (
    <mesh position={[0.6, -5.65, 3.35]} renderOrder={2}>
      <sphereGeometry args={[4.7, 256, 192]} />
      <shaderMaterial
        transparent
        uniforms={{ terrain: { value: noiseTexture() } }}
        vertexShader={`
        #include <common>
        #include <logdepthbuf_pars_vertex>
        varying vec3 point, n, world;
        void main() {
          n = normal;
          point = position; world = (modelMatrix * vec4(point, 1.)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(point, 1.);
          #include <logdepthbuf_vertex>
        }
      `}
        fragmentShader={`
        #include <logdepthbuf_pars_fragment>
        uniform sampler2D terrain;
        varying vec3 point, n, world;
        void main() {
          #include <logdepthbuf_fragment>
          vec3 up = normalize(n);
          vec3 eye = normalize(cameraPosition - world);
          vec2 p = point.xz;
          vec4 rock = texture2D(terrain, p * .33);
          vec2 uv = p + .18 * rock.gb;
          float h = texture2D(terrain, uv * 1.8).r
                  + .28 * texture2D(terrain, uv * 8.).a
                  + .09 * texture2D(terrain, uv * 31.).g;
          vec3 bump = normalize(cross(dFdx(point + .036*h*up),dFdy(point + .036*h*up)));
          float ridge = max(0., dot(bump, normalize(vec3(.08,-.18,-1.))));
          float mu = abs(dot(up, eye));
          vec3 gold = vec3(1.,.49,.18);
          float light = exp(-.32 * p.x * p.x);
          vec3 col = .007 * vec3(.5,.62,.85) * h;
          col += gold * light * (pow(ridge, 3.) * (.16 + h*h) * exp(-3.*mu)
                   + .16 * exp(-14.*mu) + 2.4 * exp(-52.*mu));
          gl_FragColor = vec4(col, 1.);
        }
      `}
      />
    </mesh>
  )
}
