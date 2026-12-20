import { LANDFORM_ID } from '@/core/terrain/landformProfiles'
import { BASIN_HEIGHT_RANGE } from '@/core/terrain/proceduralBasins'
import { proceduralIceFaults } from './ProceduralIceFaults'
import { noiseFunctions } from './Noise'
import { proceduralBasinFunctions } from './ProceduralBasins'

/**
 * GLSL-зеркало proceduralField (см. src/core/terrain/proceduralSurfaceField.ts).
 * Сид сюда НЕ передаётся — CPU разворачивает его в uFieldOffset (паритет
 * держится на общем симплексе, не на хешах). Менять только синхронно с TS.
 * КОНТРАКТ: цикл на 12 итераций — потолок MAX_FIELD_OCTAVES из
 * proceduralSurfaceParams.ts; валидатор обязан держать octaves ≤ 12.
 */
export const proceduralFieldChunk = `
  uniform vec3 uFieldOffset;
  uniform float uFieldFrequency;
  uniform int uFieldOctaves;
  uniform float uFieldGain;
  uniform float uFieldLacunarity;
  uniform float uFieldContrast;

  float proceduralField(vec3 dir) {
    float amplitude = 1.0;
    float frequency = uFieldFrequency;
    float sum = 0.0;
    float norm = 0.0;
    for (int k = 0; k < 12; k++) {
      if (k >= uFieldOctaves) break;
      sum += amplitude * snoise(dir * frequency + uFieldOffset);
      norm += amplitude;
      amplitude *= uFieldGain;
      frequency *= uFieldLacunarity;
    }
    float v = sum / norm;
    return sign(v) * pow(abs(v), uFieldContrast);
  }
`

/** Shared by the orbital colour pass and sub-texel detail. The catalogue
 * uses 0.25–0.35. Roll off the response beyond that range without clipping. */
export const proceduralStyleChunk = /* glsl */ `
  uniform float uAlbedoNoise;
  uniform int uSurfaceType;
  uniform bool uSand;

  float surfaceVariation() {
    return min(3.0 * uAlbedoNoise, 0.86 + 0.4 * uAlbedoNoise);
  }
`

export const proceduralDiffuseVertex = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

/**
 * Полный экран → эквиректангулярный диффуз. Направление из uv — ОБРАТНАЯ
 * dirToUv (phi = atan2(z, -x), строка 0 карты = север): RT не проходит flipY,
 * поэтому верх таргета (vUv.y = 1) обязан быть севером — theta от (1 - v).
 * Четыре цвета описывают диапазон пород. Линейный канал A хранит рельеф
 * крупных чаш для восстановления нормали в орбитальном ракурсе.
 */
export const proceduralDiffuseFragment = `
  precision highp float;
  varying vec2 vUv;
  uniform vec3 uPalette[4];
  ${proceduralStyleChunk}
  ${noiseFunctions}
  ${proceduralFieldChunk}
  ${proceduralBasinFunctions}
  ${proceduralIceFaults}

  vec3 surfaceColor(float h) {
    float t = clamp(h, 0.0, 1.0) * 3.0;
    int band = int(min(t, 2.0));
    return mix(uPalette[band], uPalette[band + 1], t - float(band));
  }

  vec3 lithology(vec3 dir, float elevation, out float relief) {
    // Wide provinces and a folded contact within them. Use angular
    // coordinates throughout so the two hemispheres meet without a chart.
    vec3 p = dir * uFieldFrequency;
    vec3 s = uFieldOffset;
    vec3 bend = vec3(snoise(p * 1.27 + s.zxy), snoise(p * 2.24 - s), snoise(p * 3.82 + s.yzx));
    vec3 folded = p + 0.18 * bend;
    float province = snoise(folded * 0.83 - s.yzx);
    float fold = snoise(folded * 2.65 + s);
    float ridge = snoise(folded * 7.6 + s.yxz);
    float chips = landformNoise(p * 32.0 + 2.1 * bend + s.zxy, 412u).w;
    float fracture = landformNoise(p * 86.0 + vec3(fold, ridge, chips) + s, 481u).w;
    float grain = landformNoise(p * 193.0 - s, 1427u).w;
    float grit = landformNoise(p * 355.0 + s.zxy, 895u).w;
    float breccia = 0.63 * chips + 0.48 * fracture + 0.28 * grain + 0.18 * grit;
    float strata = elevation + 0.14 * province + 0.07 * fold + 0.04 * ridge + 0.052 * breccia;
    float upland = smoothstep(-0.14, 0.055, strata);
    float contact = 1.0 - smoothstep(0.0, 0.052, abs(strata + 0.048));
    float veins = 0.36 - abs(ridge + 0.40 * chips + 0.16 * fracture);
    float debris = 0.36 * (0.32 - abs(fracture)) + 0.34 * grain + 0.20 * grit;
    float facies = 0.52 * elevation + 0.077 * province + 0.061 * fold + 0.125 * (upland - 0.5);
    float tone = 0.22 * veins + 0.23 * breccia + 0.21 * debris + 0.13 * contact;
    vec3 tint = vec3(1.0) + vec3(0.13, 0.01, -0.15) * (0.76 * province - 0.34 * fold);
    vec3 scars = surfaceBasins(dir, breccia, grain);
    relief = scars.x;
    if (uSurfaceType >= ${LANDFORM_ID['ice-ridges']}) {
      vec3 tilt;
      float lanes = iceTectonics(dir, s, uSurfaceType, 0.002, tilt);
      if (uSurfaceType == ${LANDFORM_ID['ice-plains']}) {
        float plain = 1.0 - smoothstep(-0.23, 0.12, strata);
        float bank = 4.0 * plain * (1.0 - plain);
        lanes = lanes * (1.0 - 0.65 * plain) + 0.26 * bank + 0.11 * veins;
        tone *= 1.0 - 0.68 * plain;
      }
      if (uSurfaceType == ${LANDFORM_ID['ice-faults']}) lanes += 0.28 * veins + 0.14 * ridge;
      if (uSurfaceType == ${LANDFORM_ID['ice-pits']}) {
        float pits = smoothstep(-0.46, -0.16, ridge * 0.68 + chips * 0.58 + fracture * 0.31);
        lanes += (pits - 0.75) * smoothstep(-0.26, 0.39, fold + 0.26 * province) * 0.57;
      }
      facies += 0.20 * lanes;
      tone = tone * 0.78 + 0.85 * lanes;
      tint = vec3(1.0) + vec3(-0.075, 0.006, 0.072) * (province + 0.38 * ridge);
    } else if (uSurfaceType == ${LANDFORM_ID.volcanic}) {
      // Successive tongues of old, dark basalt and oxidised plateaux.
      vec3 axis = normalize(s.zxy);
      vec3 drift = folded - 0.68 * axis * dot(axis, folded);
      float fan = snoise(drift * 9.0 + s + 0.21 * bend);
      float bed = strata + 0.12 * fan + 0.028 * fracture;
      float lava = smoothstep(-0.047, 0.003, bed);
      float lobes = smoothstep(0.06, 0.14, bed + 0.088 * chips);
      facies += 0.11 * (lava - 0.5);
      tone += 0.13 * (lobes - 0.35) + 0.16 * contact;
      tint *= mix(vec3(0.48, 0.59, 0.79), vec3(1.15, 1.02, 0.90), lava);
    } else if (uSand) {
      float dust = 1.0 - smoothstep(-0.17, 0.09, strata);
      vec3 wind = normalize(s.zxy + vec3(17.0, 8.0, 4.0));
      vec3 drift = p - 0.79 * wind * dot(p, wind);
      float swath = landformNoise(31.0 * drift + vec3(fold, ridge, chips) + s.zxy, 719u).w;
      facies += 0.054 * dust;
      tone = mix(tone, 0.32 * swath + 0.10 * breccia, dust);
      tint *= mix(vec3(0.94, 0.96, 1.04), vec3(1.13, 1.05, 0.9), dust);
    } else if (uSurfaceType == ${LANDFORM_ID.eroded}) {
      float snow = smoothstep(-0.09, 0.05, strata - 0.17 * abs(ridge + 0.22 * breccia));
      facies += 0.11 * (snow - 0.42);
      tone += 0.22 * veins + 0.24 * (snow - 0.45);
      tint *= mix(vec3(0.94, 0.91, 0.88), vec3(0.92, 0.98, 1.05), snow);
    }

    float weight = surfaceVariation();
    float t = mix(elevation * 0.5, facies, min(1.0, weight));
    vec3 rock = surfaceColor(0.50 + t);
    float impact = scars.y + scars.z;
    vec3 color = rock * mix(vec3(1.0), tint, weight);
    color *= max(0.25, 1.0 + weight * (tone + impact));
    return mix(color, uPalette[3], 0.16 * weight * clamp(impact, 0.0, 1.0));
  }

  // Keep angles in quarter turns so the axes and octants are exact.
  // Some WebGL backends drift by 3.8e-4 with built-in sin/cos. That
  // shifts narrow basin walls even after normalizing the direction.
  vec2 surfaceSinCos(float quarters) {
    float quadrant = floor(quarters + 0.5);
    float x = (quarters - quadrant) * 1.57079632679;
    float t = x * x;
    // Taylor expansion on [-pi/4, pi/4]. The omitted terms are < 2.5e-8.
    float s = x * (1.0 + t * (-1.0/6.0 + t * (1.0/120.0 + t * (-1.0/5040.0 + t/362880.0))));
    float c = 1.0 + t * (-0.5 + t * (1.0/24.0 + t * (-1.0/720.0 + t/40320.0)));
    vec2 pair = (int(quadrant) & 1) == 0 ? vec2(s, c) : vec2(c, -s);
    return (int(quadrant) & 2) == 0 ? pair : -pair;
  }

  void main() {
    vec2 theta = surfaceSinCos(2.0 * (1.0 - vUv.y));
    vec2 phi = surfaceSinCos(4.0 * vUv.x);
    vec3 dir = vec3(-theta.x * phi.y, theta.y, theta.x * phi.x);

    float relief;
    vec3 color = lithology(dir, proceduralField(dir), relief);
    gl_FragColor = vec4(color, 128.0 / 255.0 + relief / ${BASIN_HEIGHT_RANGE});
  }
`
