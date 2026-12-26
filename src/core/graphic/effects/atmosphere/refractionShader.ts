import { Uniform, Vector4 } from 'three'
import { SpaceScale } from '@/core/constants'
import { MAX_COLUMN, SKY_WAVES, type ObserverRefraction } from './observerRefraction'

// Общие ссылки, как у фона Gaia. Обе ветви облачного перехода рисуются
// в одной области действия, после кадра восстанавливаем предыдущие значения.
export const observerUniforms = {
  uObserverZenith: new Uniform(new Vector4(0, 0, 0, 0)),
  uObserverAir: new Uniform(new Vector4(0, 0, 0, 0))
}

const unchanged = (): void => {}

export function bindObserver(view: ObserverRefraction | undefined): () => void {
  const { uObserverZenith: zenith, uObserverAir: air } = observerUniforms
  const lastZenith = zenith.value
  const lastAir = air.value
  if (!view && lastAir.x === 0) return unchanged
  if (view) {
    zenith.value = new Vector4(view.up.x, view.up.y, view.up.z, view.topKm * SpaceScale)
    air.value = new Vector4(view.rise, view.width, view.shimmer, view.phase)
  } else {
    air.value = new Vector4(0, 0, 0, 0)
  }
  return () => {
    zenith.value = lastZenith
    air.value = lastAir
  }
}

/**
 * t — тангенс видимой высоты, g — геометрической. При x=t/width:
 * g = t − rise (sqrt(1 + x²) − x). Монотонная аппроксимация касательного
 * столба газа. Для вершин решаем то же квадратное уравнение относительно t.
 * Азимут у обоих лучей один, поэтому и фаза колебаний совпадает.
 */
export const refractionGLSL = /* glsl */ `
  uniform vec4 uObserverZenith;
  uniform vec4 uObserverAir;

  vec3 bendCelestialRay(vec3 ray, bool toApparent) {
    vec3 up = uObserverZenith.xyz;
    vec4 air = uObserverAir;
    float vertical = dot(ray, up);
    vec3 horizontal = ray - vertical * up;
    float span = length(horizontal);
    if (span < 1e-5) return ray;
    float x = vertical / (span * air.y);
    float rise = air.x;
    if (air.z > 0.0) {
      // Два плавных фронта в мировых осях. Рисунок не вращается вместе с камерой.
      vec3 az = horizontal / span;
      float wave = ${SKY_WAVES.map(
        ({ axis, speed, weight }) =>
          `${weight} * sin(dot(az, vec3(${axis
            .toArray()
            .map((n) => n.toFixed(1))
            .join(', ')})) + (${speed.toFixed(1)}) * air.w)`
      ).join(' + ')};
      rise *= 1.0 + air.z * wave;
    }
    float c = toApparent ? 1.0 + 2.0 * rise / air.y : 1.0;
    float root = sqrt(x * x + c);
    // Рационализация исключает вычитание близких чисел у зенита.
    float column = x >= 0.0 ? 1.0 / (root + x) : (root - x) / c;
    float shift = min(column, ${MAX_COLUMN.toFixed(1)}) * rise;
    return normalize(ray + up * (span * (toApparent ? shift : -shift)));
  }
`

export const celestialVertexGLSL = /* glsl */ `
  ${refractionGLSL}

  vec4 apparentPosition(vec4 viewPosition) {
    // Расстояние до центра, а не до края диска. Порог в единицах сцены.
    // Ближние патчи рельефа и воды остаются на своих местах.
    if (uObserverAir.x <= 0.0 || length(modelViewMatrix[3].xyz) <= uObserverZenith.w) return viewPosition;
    float range = length(viewPosition.xyz);
    if (range <= uObserverZenith.w) return viewPosition;
    vec3 ray = transpose(mat3(viewMatrix)) * (viewPosition.xyz / range);
    return vec4(mat3(viewMatrix) * bendCelestialRay(ray, true) * range, viewPosition.w);
  }
`
