/**
 * Общее поле восходящих потоков фотосферы и газа. Нужен noiseFunctions.
 * Координаты — направления на единичной сфере в масштабе cellCount.
 * Затравку добавляем ПОСЛЕ масштабирования каждой октавы, чтобы значение
 * seed не ограничивало точность адресации при подлёте к звезде.
 */
export const giantStarConvection = `
  #define GS_HDR_CEILING 64.0

  // Общий предел для обоих слоёв, до коррекции экспозиции при подлёте.
  vec3 gsExpose(vec3 emission, float exposure) {
    return min(emission, vec3(GS_HDR_CEILING)) * exposure;
  }

  vec3 gsSeedOffset(float seed) {
    return mod(seed * vec3(1.0, 0.73, 1.37), 289.0);
  }

  // x — тепловая неоднородность, yzw — закрутка ячеек внутри неё.
  // Большие горячие комплексы живут дольше отдельных гранул.
  vec4 gsConvection(vec3 domain, vec3 offset, float time) {
    vec4 curl = snoiseGrad(domain * 0.43 + offset + time * vec3(-0.15, 0.24, 0.17));
    vec3 flow = 0.043 * curl.zwy;
    float rise = snoise(vec4(0.255 * domain + offset.yzx + flow, 0.42 * time));

    return vec4(rise, flow);
  }
`
