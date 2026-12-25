/** Конвективная фотосфера в координатах звезды. Зависимость — noiseFunctions. */
export const whiteDwarfGranulation = `
  float wdGranulation(vec3 local, vec3 view, float frequency, vec3 flow) {
    // Интерполированная нормаль лежит на грани вписанного меша. Поднимаем
    // точку вдоль луча до единичной сферы, чтобы ячейки не ломались на рёбрах.
    float b = max(0.0, dot(local, view));
    float h = max(0.0, 1.0 - dot(local, local));
    float t = h / max(0.00001, b + sqrt(b * b + h));
    vec3 p = (local + t * view) * frequency;
    float pixel = max(length(dFdx(p)), length(dFdy(p)));

    // Неразрешённая грануляция даёт среднюю яркость без выборок шума.
    if (pixel >= 0.55) return 0.0;

    // Потоки изгибают границы на двух масштабах. Локальные градиенты
    // эволюционируют во времени, сама решётка остаётся в системе звезды.
    vec4 rise = snoiseGrad(p * 0.45 + 0.62 * flow);
    float field = 0.54 * rise.x * (1.0 - smoothstep(0.18, 0.55, pixel));
    float resolved = 1.0 - smoothstep(0.08, 0.27, pixel);
    if (resolved > 0.0) {
      vec4 eddy = snoiseGrad(p * 1.13 + 0.6 * flow.yzx + 0.03 * rise.zwy);
      vec3 cell = p + 0.08 * rise.wyz + 0.037 * eddy.zwy * resolved;
      vec2 d = cellular3d(cell);

      // Светлый восходящий газ и более холодные промежутки. Приглушаем
      // средний вклад обеих масок, чтобы при снижении не вспыхивал весь диск.
      float lane = 1.0 - smoothstep(0.0, 0.19 + 0.45 * pixel, d.y - d.x);
      float core = 1.0 - smoothstep(0.08, 0.82, d.x);
      float downflow = (lane - 0.34) * (1.0 + 0.45 * eddy.x);
      field += resolved * (0.87 * (core - 0.36) - downflow + 0.49 * eddy.x);

      if (pixel < 0.12) {
        field += 0.37 * snoise(2.6 * cell + 0.73 * flow.yzx) * (1.0 - smoothstep(0.03, 0.12, pixel));
      }
    }
    return field;
  }
`
