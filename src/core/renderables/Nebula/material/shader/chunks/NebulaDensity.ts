import { NEBULA_MAX_LOBES } from '../../../NebulaParams'
import { nebulaMorphologyChunk, nebulaShapeUniforms } from './NebulaMorphology'

// The CPU field mirrors the envelope, diffuse noise, lobes and cavities.
// Worley carving and the four structured profiles run on the GPU only.
export const nebulaDensityChunk = `
  #define NEB_MAX_LOBES ${NEBULA_MAX_LOBES}

  ${nebulaShapeUniforms}
  uniform float uEdgeFalloff;
  uniform int   uOctaves;
  uniform float uFrequency;
  uniform float uLacunarity;
  uniform float uGain;
  uniform float uWarpStrength;
  uniform float uRidged;
  uniform float uContrast;
  uniform vec3  uDustNoiseOffset;
  uniform float uDustFrequency;
  uniform float uDustThreshold;
  uniform float uDustContrast;

  uniform int   uLobeCount;
  uniform vec4  uLobeData[NEB_MAX_LOBES];   // xyz center (local), w radius
  uniform float uLobeWeight[NEB_MAX_LOBES];
  uniform int   uCavityCount;
  uniform vec4  uCavityData[NEB_MAX_LOBES]; // xyz center (local), w radius
  uniform float uCavityStrength[NEB_MAX_LOBES];
  uniform float uWorleyStrength;            // 0..1 cell-wall filament carving

  ${nebulaMorphologyChunk}

  #ifdef NEB_BAKED
    uniform highp sampler3D uDensityTex;    // RG: static gas and dust fields
    uniform float uDensityReady;
  #endif

  // Показатель раздувания лепестков песочных часов. Единица дала бы конусы,
  // двойка — характерные пузыри биполярных туманностей
  #define NEB_HOURGLASS_POWER 2.0

  float nebBoundary(vec3 p) {
    // Mirror of NebulaField.boundary. The disk's vertical falloff is steeper
    // than radial (DISK_VERTICAL_STEEPNESS = 2) so a disk reads as genuinely
    // flatter than an ellipsoid at equal axisRatios. MUST stay in sync with CPU.
    const float diskVerticalSteepness = 2.0;

    // Поворот идёт ДО uInvAxis: сплющивание задаётся по СОБСТВЕННЫМ осям формы,
    // а не по осям прокси, иначе наклонённый тор сплющивался бы не по своей
    // нормали. При единичной матрице выражение тождественно прежнему.
    vec3 a = (uShapeRotation * p) * uInvAxis;

    if (uShape == NEB_DISK) {
      float r = length(a.xz);
      float radial = 1.0 - smoothstep(1.0 - uEdgeFalloff, 1.0, r);
      float vertical = 1.0 - smoothstep(1.0 - uEdgeFalloff * diskVerticalSteepness, 1.0, abs(a.y));
      return max(0.0, radial * vertical);
    }

    if (uShape == NEB_SHELL) {
      // Полая сфера: внешняя кромка на 1, внутренняя на 1 - толщина
      float r = length(a);
      float inner = 1.0 - uShapeThickness;
      float outer = 1.0 - smoothstep(1.0 - uEdgeFalloff, 1.0, r);
      float hole = smoothstep(inner - uEdgeFalloff * uShapeThickness, inner, r);
      return max(0.0, outer * hole);
    }

    if (uShape == NEB_TORUS) {
      // Тор: расстояние до окружности радиуса 1 - толщина в плоскости XZ формы.
      // Радиус кольца выводится из толщины, а не задаётся вторым числом, — так
      // труба всегда касается границы прокси и не может из неё вылезти
      float ring = 1.0 - uShapeThickness;
      vec2 q = vec2(length(a.xz) - ring, a.y);
      float d = length(q) / max(uShapeThickness, 1e-4);
      return 1.0 - smoothstep(1.0 - uEdgeFalloff, 1.0, d);
    }

    if (uShape == NEB_HOURGLASS) {
      // Песочные часы: допустимый радиус в XZ растёт от талии на экваторе до
      // единицы на полюсах
      float waist = mix(uShapeThickness, 1.0, pow(abs(a.y), NEB_HOURGLASS_POWER));
      float radial = 1.0 - smoothstep(waist * (1.0 - uEdgeFalloff), waist, length(a.xz));
      float vertical = 1.0 - smoothstep(1.0 - uEdgeFalloff, 1.0, abs(a.y));
      return max(0.0, radial * vertical);
    }

    float r = length(a);
    return 1.0 - smoothstep(1.0 - uEdgeFalloff, 1.0, r);
  }

  // Independent seed and frequencies keep a dust lane in place when the gas
  // is edited. In ionized shells the knots trail away from the central source.
  float nebulaDustMask(vec3 p) {
    vec3 q = p * uDustFrequency;
    if (uMorphology == NEB_IONIZED) {
      q = mix(q, q / max(0.28, length(p)), 0.72);
    }
    float n = snoise(q + vec3(55.5) + uDustNoiseOffset);
    if (uMorphology == NEB_FILAMENTARY || uMorphology == NEB_IONIZED) {
      n += 0.34 * snoise(q * 2.45 + vec3(29.3) + uDustNoiseOffset)
         + 0.135 * snoise(q * 5.2 + vec3(47.8) + uDustNoiseOffset);
    }
    return clamp(1.0 - abs(n), 0.0, 1.0);
  }

  // Sum of Gaussian lobes (mirror of NebulaField.lobeContribution): field-level
  // composition of many sub-clouds inside one raymarch pass (no Group of meshes).
  float nebLobes(vec3 p) {
    float extra = 0.0;
    for (int i = 0; i < NEB_MAX_LOBES; i++) {
      if (i >= uLobeCount) break;
      vec3 d = p - uLobeData[i].xyz;
      float r2 = max(1e-4, uLobeData[i].w * uLobeData[i].w);
      extra += uLobeWeight[i] * exp(-dot(d, d) / r2);
    }
    return extra;
  }

  // Analytic cavities affect both gas and dust.
  float nebCavities(vec3 p) {
    float carve = 1.0;
    for (int i = 0; i < NEB_MAX_LOBES; i++) {
      if (i >= uCavityCount) break;
      float d = length(p - uCavityData[i].xyz);
      float inside = 1.0 - clamp(d / max(1e-4, uCavityData[i].w), 0.0, 1.0);
      carve *= 1.0 - uCavityStrength[i] * inside;
    }
    return max(0.0, carve);
  }

  // Skip the 3x3x3 cellular search for fields without Worley carving.
  float nebCells(vec3 p) {
    if (uWorleyStrength <= 0.001) return 1.0;
    vec2 f = cellular3d(p + uNoiseOffset);
    return mix(1.0, smoothstep(0.0, 0.4, f.y - f.x), uWorleyStrength);
  }

  // Returns gas and dust in [0,1].
  // When NEB_BAKED, the (static) field is read from a precomputed 3D texture
  // instead of evaluating fbm+Worley per step. The 3D-bake material runs the
  // compute branch (no define) to fill that texture. RG8 quantisation and trilinear
  // interpolation approximate the live field; unfinished bakes use live noise.
  vec2 nebulaMedium(vec3 p) {
  #ifdef NEB_BAKED
    // The baked field has one level with trilinear spatial filtering. Explicit
    // LOD avoids implicit derivatives inside divergent view/light marches.
    // Keep the fallback in an explicit else: ANGLE/D3D11 reports X4000 on the
    // function return when this texture return precedes the procedural body.
    if (uDensityReady > 0.5) {
      return textureLod(uDensityTex, p * 0.5 + 0.5, 0.0).rg;
    } else {
  #endif
    // Порядок ветвей — как в NebulaField.sampleDensity: при uBoundaryWarp 0 сначала
    // граница и ранний выход (варп не считается впустую), при > 0 вектор варпа
    // нужен уже для границы: контур перестаёт быть аналитической сферой/эллипсоидом
    vec3 envelopeP = p;
    vec3 w;
    float b;
    vec3 structureP = nebStructurePoint(p);
    if (uBoundaryWarp > 0.0) {
      w = nebWarpVector(p, uLacunarity, uGain);
      b = nebBoundary(p + uBoundaryWarp * w);
      if (b <= 0.0) return vec2(0.0);
      // Keep the original warp for cooling fronts even with stretched noise.
      envelopeP += uBoundaryWarp * w;
      if (uStructureStretch > 1.0) w = nebWarpVector(structureP, uLacunarity, uGain);
    } else {
      b = nebBoundary(p);
      if (b <= 0.0) return vec2(0.0);
      w = nebWarpVector(structureP, uLacunarity, uGain);
    }
    vec3 q = (structureP + uWarpStrength * w) * uFrequency;
    float raw = nebFbm(q, uOctaves, uLacunarity, uGain);
    // Signed detail survives the midpoint where billow and ridged cancel.
    float base = mix(abs(raw), 1.0 - abs(raw), uRidged) + 2.0 * uRidged * (1.0 - uRidged) * raw;
    float detail = 0.0;
    float ridge = 0.0;
    if (uFilamentStrength > 0.0) {
      detail = snoise(structureP * uFilamentFrequency + uFilamentOffset);
      ridge = max(0.0, 1.0 - 2.5 * abs(detail));
      base *= 1.0 + uFilamentStrength * (ridge * ridge - 0.25);
    }
    // Fade the displacement too, including the last fraction before zero.
    detail *= smoothstep(0.0, 0.1, uFilamentStrength);
    float lobes = nebLobes(p);
    float carve = nebCavities(p);
    float d;
    if (uMorphology == NEB_DIFFUSE) {
      carve *= nebCells(structureP * 1.7);
      d = b * (clamp(base, 0.0, 1.0) + lobes) * carve;
      d = pow(clamp(d, 0.0, 1.0), uContrast);
    } else {
      vec3 a = (uShapeRotation * envelopeP) * uInvAxis;
      if (uMorphology == NEB_SYNCHROTRON) {
        d = nebWindGas(a, raw);
      } else {
        float cells = nebCells(structureP * 2.7 + 0.52 * w);
        float fine = ridge * ridge * uFilamentStrength * 4.0;
        // The signed field forms sharp folds at high ridged settings. Its
        // centred absolute value yields rounder billows towards zero.
        float fold = mix(abs(raw) - 0.32, raw, uRidged);
        if (uMorphology == NEB_IONIZED) {
          d = nebIonizedGas(a, fold, detail, fine, cells);
        } else if (uMorphology == NEB_SHOCK) {
          d = nebShockGas(a, fold, detail, fine, cells);
        } else {
          // Fold a low-frequency sheet with the same flow as the gas.
          // Rays tangent to these folds gather narrow, luminous threads.
          vec3 flow = structureP * 1.85 + w * 0.62;
          float cloud = snoise(flow + uFilamentOffset);
          float drift = cloud + 0.32 * raw + 0.065 * detail;
          float bank = smoothstep(-0.19, 0.52, drift);
          float seam = nebBand(drift, 0.137) + 0.58 * nebBand(drift + 0.33, 0.095);
          float threads = nebBand(raw + 0.04 * detail, 0.094);
          d = (0.04 + 0.39 * bank + 0.98 * seam + 0.17 * threads + 0.44 * fine) *
              (0.15 + 0.85 * cells) * (0.3 + 0.7 * base);
        }
      }
      d = pow(clamp(d + 0.39 * lobes, 0.0, 1.0), 0.72 + 0.12 * uContrast);
      d *= b * carve;
    }
    // Independent interior structure, shared envelope and carved cavities.
    // threshold=1 is an explicitly empty field (smoothstep(1,1,x) is undefined).
    float dust = 0.0;
    if (uDustThreshold < 1.0) {
      float mask = smoothstep(uDustThreshold, 1.0, nebulaDustMask(structureP));
      dust = b * carve * pow(mask, uDustContrast);
    }
    return clamp(vec2(d, dust), 0.0, 1.0);
  #ifdef NEB_BAKED
    }
  #endif
  }
`
