import { BEDROCK_STEP_RADIANS } from '@/core/terrain/cubeSphere'

/**
 * Нормаль из slope-карты: тела с честным рельефом (height-ресурс) держат
 * геометрию с радиальными вершинными нормалями, а весь наклон поверхности
 * шейдится здесь попиксельно. Уклоны запечены оффлайн (scripts/lib/
 * slopeMapEncode.ts) с честными арками — деление на cos широты уже в данных,
 * и в отличие от вершинной выборки градиента одна текстурная выборка
 * фильтруется мипами: издалека уклоны усредняются, а не алиасят в шум.
 *
 * Декод зеркалит знаковую кодировку slopeMapFormat (байт 128 = 0, крайние
 * 1/255 = ∓диапазон) через юниформ uSlopeRange — диапазон per-map (строка
 * slope-ресурса), дефолт SLOPE_RANGE выставляет CPU (TerrainShader/Material).
 * TBN: T — восток (попиксельный cross(up, dirLocal) хоста), B = cross(N, T) —
 * север; R-канал — уклон на восток, G — на север. bumpScale —
 * художественный множитель, 1 = физически честно.
 *
 * out vec2 mapSlopeOut отдаёт наружу декод карты (до bumpScale, extraSlope и
 * проекции на TBN) — маска зон материала берёт length(mapSlopeOut) без второй
 * выборки: наклон полосы B в маску не попадает (см. хост). extraSlope —
 * extraSlope.xy — добавочный наклон (tan в T/B); extraSlope.z — отклик
 * уступов на уклон DEM минус 1. Он умножает фильтрованный декод, чтобы
 * локальная производная DEM не переворачивала сглаженную нормаль на изломе.
 * bumpScale масштабирует декод с этим откликом, добавочный наклон — нет.
 * У полюса (len < 1e-4) mapSlopeOut = vec2(0.0).
 */
export const slopeNormalUniforms = `uniform float uSlopeRange;`

export const slopeNormalFunctions = `
  #ifdef USE_ROCK_DETAIL
    // У карты есть мипы, у интерполированного наклона сетки их нет. Считаем
    // след пикселя в ячейках модели, включая растяжение у горизонта.
    float terrainTiltWeight(vec3 up) {
      float cells = length(fwidth(up)) * ${(1 / BEDROCK_STEP_RADIANS).toFixed(6)};
      return 1.0 - smoothstep(0.9, 5.5, cells);
    }
  #endif

  vec3 perturbNormalFromSlope(vec3 surfNormal, vec3 east, vec2 uv, vec3 extraSlope, out vec2 mapSlopeOut) {
    #ifdef USE_ROCK_DETAIL
      extraSlope *= terrainTiltWeight(surfNormal);
    #endif
    float len = length(east);
    if (len < 1e-4) {
      mapSlopeOut = vec2(0.0);
      return surfNormal; // полюс: тангенс вырожден
    }

    vec3 T = east / len;
    vec3 B = cross(surfNormal, T);

    vec2 decoded = (texture2D(bumpMap, uv).xy * 255.0 - 128.0) * (uSlopeRange / 127.0);
    // маска зон материала берёт уклон карты без полосы B (см. хост)
    mapSlopeOut = decoded;
    // bumpScale scales the DEM; additive noise/warp derivatives enter as-is.
    // z is the bedrock DEM response; >= -1, so shelves cannot reverse the
    // filtered base even when mip filtering or bumpScale attenuates it.
    vec2 slope = bumpScale * decoded * (1.0 + extraSlope.z) + extraSlope.xy;

    return normalize(surfNormal - (slope.x * T + slope.y * B));
  }
`
