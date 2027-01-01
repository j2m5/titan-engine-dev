import { Uniform, Vector3 } from 'three'
import { RING_MOONLETS_MAX, type RingGap } from '@/core/renderables/DetailedRingStreamingSystem/ringMoonlets'

/**
 * Щели лунок колец: альфа кольца × маска щели у каждого потребителя,
 * читающего текстуру кольца: меш и проход глубины — ringGapMaskAA(r, fwidth(r))
 * (экранное сглаживание), тень на планете — ringGapShadowMask(r, footprint).
 * x — радиус орбиты, y — полуширина щели, z — мягкий край, в единицах
 * радиуса потребителя. На CPU ringGapMask в ringMoonlets.ts задаёт точечный профиль.
 */
export const ringGapUniforms = `
  uniform vec3 uRingGaps[${RING_MOONLETS_MAX}];
  uniform int uRingGapCount;
`

export const ringGapFunctions = `
  // Интеграл прозрачности от центра щели до x. Внутри ядра она равна 1,
  // на мягком краю первообразная 1 - smoothstep(t) равна t - t³ + t⁴/2.
  float ringGapIntegral(float x, vec3 gap) {
    float core = gap.y - gap.z;
    float t = clamp((abs(x) - core) / gap.z, 0.0, 1.0);
    return sign(x) * (min(abs(x), core) + gap.z * (t - t*t*t * (1.0 - 0.5*t)));
  }

  // Среднее за пиксель сохраняет световой поток даже для щели уже пикселя.
  float ringGapShadowMask(float r, float footprint) {
    float mask = 1.0;
    float halfPixel = 0.5 * footprint;
    for (int i = 0; i < ${RING_MOONLETS_MAX}; i++) {
      if (i >= uRingGapCount) break;
      vec3 g = uRingGaps[i];
      float x = r - g.x;
      if (abs(x) >= g.y + halfPixel) continue;
      if (abs(x) + halfPixel <= g.y - g.z) return 0.0;
      if (footprint < 0.01 * g.z) {
        // Для почти нулевой производной избегаем вычитания близких чисел.
        mask *= smoothstep(g.y - g.z, g.y, abs(x));
      } else {
        float clearWidth = ringGapIntegral(x + halfPixel, g) - ringGapIntegral(x - halfPixel, g);
        mask *= 1.0 - clamp(clearWidth / footprint, 0.0, 1.0);
      }
    }
    return mask;
  }

  // Для меша и глубины с радиальным футпринтом пикселя fw = fwidth(r): край не уже пикселя,
  // глубина щели — доля её покрытия пикселем. Издали субпиксельная щель тает,
  // а не мерцает discard'ом; при fw <= z совпадает с ringGapMask
  float ringGapMaskAA(float r, float fw) {
    float mask = 1.0;
    for (int i = 0; i < ${RING_MOONLETS_MAX}; i++) {
      if (i >= uRingGapCount) break;
      vec3 g = uRingGaps[i];
      float e = max(g.z, fw);
      float depth = clamp(2.0 * g.y / max(fw, 1e-9), 0.0, 1.0);
      mask *= 1.0 - depth * (1.0 - smoothstep(g.y - e, g.y, abs(r - g.x)));
    }
    return mask;
  }
`

/** Юниформы щелей: всегда RING_MOONLETS_MAX векторов (неиспользуемые — нули), счётчик — по данным. */
export function ringGapUniformValues(gaps: readonly RingGap[]): { uRingGaps: Uniform<Vector3[]>; uRingGapCount: Uniform<number> } {
  const vectors = Array.from({ length: RING_MOONLETS_MAX }, (_, i) =>
    i < gaps.length ? new Vector3(gaps[i].radius, gaps[i].halfWidth, gaps[i].edge) : new Vector3()
  )
  return { uRingGaps: new Uniform(vectors), uRingGapCount: new Uniform(Math.min(gaps.length, RING_MOONLETS_MAX)) }
}
