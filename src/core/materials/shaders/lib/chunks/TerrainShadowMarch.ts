import {
  ROCK_SHADOW,
  ROCK_SHADOW_PENUMBRA_TEXELS,
  TERRAIN_SHADOW_BIAS_SLOPE,
  TERRAIN_SHADOW_STEPS
} from './terrainShadowMath'

/**
 * Собственная тень рельефа: марш по низкой карте высот (terrainShadowMap) к
 * солнцу в системе тела. Множит ТОЛЬКО прямой свет (directGain в
 * TerrainShaderTemplate). CPU-зеркало и константы — terrainShadowMath.ts.
 *
 * Своя развёртка, не terrainUv: карта — DataTexture без flipY (строка 0 =
 * север, v = acos(y)/π без переворота), а выбор домена по fwidth внутри
 * цикла с break не определён; мипов нет, отрицательный u заворачивает
 * RepeatWrapping.
 */
export const terrainShadowMarchUniforms = /* glsl */ `
  uniform sampler2D uShadowHeightMap;
  uniform float uShadowHeightMin;
  uniform float uShadowHeightRange;
  uniform float uShadowTexelAngle;
  uniform float uShadowMaxDistUnits;
  uniform float uShadowPenumbraTan;
  uniform float uTerrainShadowStrength;
  // Ближний слой: плитка высот у камеры (NearShadowTile), тело-локально; вес 0 — плитки нет
  uniform sampler2D uNearTile;
  uniform bool uNearTileManualFilter;
  uniform vec3 uNearTileCenter;
  uniform vec3 uNearTileEast;
  uniform vec3 uNearTileNorth;
  uniform float uNearTileTexelMeters;
  uniform float uNearTileTexels;
  uniform float uNearTileWeight;
  uniform float uNearShadowMaxDistMeters;
  // подкамерная точка в метрах плитки (каждый кадр) и окно веса вокруг неё (начало, конец спада), м
  uniform vec2 uNearCameraXY;
  uniform vec2 uNearCameraFadeMeters;
  uniform float uBodyRadiusMeters;
`

export const terrainShadowMarchFunctions = /* glsl */ `
  #define TERRAIN_SHADOW_STEPS ${TERRAIN_SHADOW_STEPS}
  // bias = texel · это, высота: склон положе ≈3° тени на себя не кладёт
  #define TERRAIN_SHADOW_BIAS_SLOPE ${TERRAIN_SHADOW_BIAS_SLOPE}

  vec2 terrainShadowUv(vec3 dirLocal) {
    float phi = atan(dirLocal.z, -dirLocal.x);
    return vec2(phi / 6.28318530717958647692, acos(clamp(dirLocal.y, -1.0, 1.0)) / 3.14159265358979323846);
  }

  float terrainShadowHeight(vec3 dirLocal) {
    return uShadowHeightMin + texture2D(uShadowHeightMap, terrainShadowUv(dirLocal)).r * uShadowHeightRange;
  }

  // 1 — освещено, 0 — в тени; dir — радиаль фрагмента, sunLocal — единичное НА солнце, система тела.
  // Солнце под горизонтом не пропускается: ночь склону к солнцу даёт только марш
  // Высота преграды над лучом и её видимый уклон от точки наблюдения.
  // В occl остаётся наибольшее перекрытие диска источника.
  float terrainShadowSlope(vec3 p0, vec3 sunLocal, float s, float bias, float minPenumbra, inout float occl) {
    vec3 p = p0 + sunLocal * s;
    float r = length(p);
    vec3 d = p / r;
    float hRay = r - uBodyRadiusUnits;
    float height = terrainShadowHeight(d) - hRay - bias;
    float pen = height / max(s * uShadowPenumbraTan, minPenumbra);
    occl = max(occl, clamp(pen, 0.0, 1.0));
    return height / s;
  }

  float terrainShadowMarch(vec3 dir, vec3 sunLocal) {
    float R = uBodyRadiusUnits;
    vec3 p0 = dir * (R + terrainShadowHeight(dir));
    float texel = R * uShadowTexelAngle;
    float bias = texel * TERRAIN_SHADOW_BIAS_SLOPE;
    #ifdef USE_ROCK_DETAIL
      float sMin = texel;
      float minPenumbra = max(1e-6, texel * ${ROCK_SHADOW_PENUMBRA_TEXELS});
    #else
      float sMin = texel * 2.0;
      float minPenumbra = 1e-6;
    #endif
    float sMax = max(uShadowMaxDistUnits, sMin * 2.0);
    float s = sMin;
    float occl = 0.0;
    #ifdef USE_ROCK_DETAIL
      // После выхода луча за высоту верхней границы карты тень невозможна.
      // Дальний корень учитывает и склон в сумеречной зоне.
      float top = R + uShadowHeightMin + uShadowHeightRange;
      float projection = dot(p0, sunLocal);
      float radius = length(p0);
      float delta = (top - radius) * (top + radius);
      float limit = min(sMax, sqrt(max(0.0, projection * projection + delta)) - projection);
      float first = texel * ${ROCK_SHADOW.nearStep};
      float stride = max(first, (limit - sMin - ${ROCK_SHADOW.nearSteps}.0 * first) / ${ROCK_SHADOW.steps - 1 - ROCK_SHADOW.nearSteps}.0);
      float best = -1e6, center = 0.0, span = 0.0;

      for (int i = 0; i < ${ROCK_SHADOW.steps}; ++i) {
        if (s > limit) break;
        float stepSize = i < ${ROCK_SHADOW.nearSteps} ? first : stride;
        float slope = terrainShadowSlope(p0, sunLocal, s, bias, minPenumbra, occl);
        if (occl >= 1.0) return 0.0;
        if (slope > best) {
          best = slope;
          center = s;
          span = stepSize;
        }
        s += stepSize;
      }

      // Вблизи луча уточняем максимум угла. Без этого узкий выступ
      // на большом удалении отбрасывает несколько раздельных теней.
      if (best > ${ROCK_SHADOW.refineSlope}) {
        for (int i = 0; i < ${ROCK_SHADOW.refinements}; ++i) {
          span *= 0.5;
          float origin = center;
          for (int j = 0; j < 2; ++j) {
            float d = origin + (j == 0 ? -span : span);
            if (d < sMin || d > limit) continue;
            float slope = terrainShadowSlope(p0, sunLocal, d, bias, minPenumbra, occl);
            if (occl >= 1.0) return 0.0;
            if (slope > best) {
              best = slope;
              center = d;
            }
          }
        }
      }
    #else
      float ratio = pow(sMax / sMin, 1.0 / float(TERRAIN_SHADOW_STEPS - 1));
      for (int i = 0; i < TERRAIN_SHADOW_STEPS; i++) {
        terrainShadowSlope(p0, sunLocal, s, bias, minPenumbra, occl);
        if (occl >= 1.0) break;
        s *= ratio;
      }
    #endif

    return 1.0 - occl;
  }
`
