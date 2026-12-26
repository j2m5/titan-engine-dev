import { celestialVertexGLSL } from '@/core/graphic/effects/atmosphere/refractionShader'
import { latticeNoiseFunctions } from '@/core/materials/shaders/lib/chunks/LatticeNoise'

const varyings = /* glsl */ `
  varying vec3 vSurface;
  varying vec3 vNormal;
  varying vec3 vEye;
  varying vec2 vDeposits;
`

export const nucleusVertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  ${celestialVertexGLSL}
  ${varyings}
  uniform float uRadius;
  attribute vec4 surfaceData;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vSurface = position / uRadius;
    vNormal = normal;
    vEye = -mv.xyz * mat3(modelViewMatrix);
    vDeposits = surfaceData.xy;
    gl_Position = projectionMatrix * apparentPosition(mv);
    #include <logdepthbuf_vertex>
  }
`

export const nucleusFragment = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  ${varyings}
  ${latticeNoiseFunctions}
  uniform sampler2D uRadii;
  uniform vec3 uSun;
  uniform vec3 uOffset;
  uniform float uLight;

  // Пологие тени в ложбинах и контрастная граница ночной стороны.
  float sunlight(vec3 p) {
    float stepLength = 0.016;
    float shadow = 1.0;
    for (int i = 0; i < 16; ++i) {
      vec3 q = p + uSun * stepLength;
      float r = length(q);
      if (r > 1.04) break;
      vec2 uv = vec2(atan(q.z, q.x), atan(q.y, length(q.xz))) * vec2(0.15915494, 0.31830989) + 0.5;
      float height = dot(texture2D(uRadii, uv).rg, vec2(256.0, 1.0)) * (255.0 / 32768.0);
      float soften = 0.005 + stepLength * 0.018;
      shadow = min(shadow, smoothstep(-soften, soften, r - height + 0.004));
      stepLength *= 1.36;
    }
    return shadow;
  }

  void main() {
    #include <logdepthbuf_fragment>
    vec3 n = normalize(vNormal);
    vec3 v = normalize(vEye);
    vec3 q = vSurface + uOffset;
    float pixel = max(length(dFdx(q)), length(dFdy(q)));
    vec3 slopes = vec3(0.0);
    float face = latticeNoise(q * 3.2);
    float beds = latticeNoise(q * 10.1);
    float fill = smoothstep(-0.2, 0.68, vDeposits.y + face * 0.44 + beds * 0.19);
    float jagged = 1.0 - 0.74 * fill;
    // Отколовшиеся пластины и слой тёмной пыли на пологих участках.
    float albedo = 0.96 + 0.22 * face + 0.14 * beds;
    float ao = (1.0 - 0.37 * vDeposits.y);
    vec3 strata = normalize(vec3(0.32, 1.0, -0.22));
    float layer = dot(vSurface, strata) + 0.032 * face + 0.014 * beds;
    float fissure = 1.0 - smoothstep(0.003, 0.021 + pixel, abs(fract(4.0 * layer + 0.5) - 0.5));
    float chips = smoothstep(-0.52, 0.56, beds - face) * jagged;
    ao *= 1.0 - 0.6 * chips * fissure * (1.0 - smoothstep(0.001, 0.012, pixel));
    mat3 frame = mat3(1.0);
    float freq = 19.0;
    float amplitude = 0.24;
    for (int i = 0; i < 7; i++) {
      float detail = 1.0 - smoothstep(0.19, 0.73, pixel * freq);
      if (detail <= 0.0) break;
      vec3 gradient;
      float h = latticeGradient(frame * q * freq, 65536u, gradient);
      float ridge = sqrt(h * h + 0.004);
      float edge = mix(1.0, -h / ridge, 0.38 + 0.56 * chips);
      slopes += (gradient * frame) * (amplitude * edge * jagged * detail);
      ao *= 1.0 - 0.21 * detail * jagged * smoothstep(0.45, 0.93, -h);
      albedo += 0.56 * amplitude * detail * (h + 0.42 - ridge);
      freq *= 2.31;
      amplitude *= 0.86;
      frame = latticeRotation * frame;
    }
    vec3 surface = normalize(n - (slopes - n * dot(slopes, n)));
    float incidence = max(0.0, dot(surface, uSun));
    float shadow = smoothstep(-0.21, 0.18, dot(n, uSun));
    if (shadow > 0.0) shadow *= sunlight(vSurface);
    // Рассеяние тёмного пористого вещества, без зеркального лака.
    float scatter = incidence / (incidence + max(0.08, dot(surface, v)));
    vec3 charcoal = mix(vec3(0.73, 0.76, 0.80), vec3(1.0, 0.82, 0.68), 0.55 + 0.35 * beds);
    charcoal *= max(0.12, albedo) * (1.0 + 0.19 * vDeposits.x);
    vec3 cold = vec3(0.0035, 0.0047, 0.0065) * (0.8 + 0.25 * dot(n, uSun));
    float direct = (0.62 * incidence + 0.38 * scatter) * uLight * shadow;
    gl_FragColor = vec4(charcoal * ao * (cold + direct), 1.0);
  }
`
