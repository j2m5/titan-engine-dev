import { SHORE_BANDS, SHORE_FADE } from '@/core/terrain/shoreRelief'
import { landformNoiseFunctions } from './TerrainOrbitalImpacts'

// Use the same signed height and analytic slope on the water grid and
// distant shell. A positive terrain displacement removes water.
export const waterShoreFunctions = /* glsl */ `
  #ifdef USE_SHORE_RELIEF
    ${landformNoiseFunctions}
    uniform vec2 uShoreRelief; // solid radius and amplitude, both in metres

    void waterShoreRelief(vec3 up, inout vec3 column, inout float minCellDepth) {
      float amplitude = uShoreRelief.y;
      float rangeM = amplitude * ${SHORE_FADE.toFixed(1)};
      minCellDepth -= amplitude;
      float t = abs(column.x) / rangeM;
      if (t >= 1.0) return;
      float radius = uShoreRelief.x;
      vec4 field = vec4(0.0);
      ${SHORE_BANDS.map(({ length, seed, weight }) => `
        field += ${weight} * vec4(vec3(1.0 / ${length.toFixed(1)}), 1.0)
          * landformNoise(up * (radius / ${length.toFixed(1)}), ${seed}u);`).join('')}
      float fade = 1.0 - smoothstep(0.0, 1.0, t);
      float delta = amplitude * field.w;
      // Column stores east/south terrain differences in metres per texel.
      float c = length(up.xz);
      if (c > 1e-8) {
        vec3 east = vec3(up.z, 0.0, -up.x) / c;
        vec2 gradient = vec2(dot(east, field.xyz), -dot(cross(up, east), field.xyz));
        vec2 pitch = vec2(2.0 * c, 1.0) * (3.14159265359 * radius) / uWaterHeightSize;
        float grade = sign(column.x) * (6.0 * t * (1.0 - t)) * delta / rangeM;
        column.yz = (1.0 + grade) * column.yz + amplitude * fade * gradient * pitch;
      }
      column.x -= fade * delta;
    }
  #endif
`
