import { AdditiveBlending, BackSide, Color, Matrix4, ShaderMaterial, Vector2, Vector3 } from 'three'
import { sceneDepthFunctions, sceneDepthUniforms } from '@/core/materials/shaders/lib/chunks/SceneDepth'

/** Бюджет на одну видимую часть луча камеры по одну сторону от ближайшей к центру точки. */
const STEPS = 24
/** Потолок HDR — как у белого карлика */
const HDR_CEILING = 32

/**
 * Лучи-маяк пульсара: два гауссовых конуса вдоль магнитной оси (оба знака),
 * квадратичный спад по длине, ближнее гашение 2% длины (там светит гало).
 * Интегрирование в кадре узла лучей, прокси — сфера радиуса uLength·1.05 (BackSide),
 * отрезок луча камеры режется по глубине сцены (чанк SceneDepth). Аддитивно,
 * без записи глубины. CPU-зеркало плотности — beamKinematics.beamDensity.
 */
export class PulsarBeamsMaterial extends ShaderMaterial {
  public constructor() {
    super({
      uniforms: {
        uInvModelMatrix: { value: new Matrix4() },
        uCameraLocal: { value: new Vector3() },
        uAxis: { value: new Vector3(0, 1, 0) },
        uHalfAngle: { value: 0.1 },
        uLength: { value: 1 },
        uColor: { value: new Color(0xbcd4ff) },
        uIntensity: { value: 0 },
        uSceneDepth: { value: null },
        uResolution: { value: new Vector2(1, 1) },
        uLogFarFactor: { value: 1 },
        uSceneDepthEnabled: { value: 0 }
      },
      vertexShader: `
        varying vec3 vLocal;
        void main() {
          vLocal = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        precision highp float;
        uniform mat4 uInvModelMatrix;
        uniform vec3 uCameraLocal;
        uniform vec3 uAxis;
        uniform float uHalfAngle;
        uniform float uLength;
        uniform vec3 uColor;
        uniform float uIntensity;
        ${sceneDepthUniforms}
        // Во фрагментном префиксе three modelViewMatrix не объявлен; рендерер
        // грузит его по имени в любой стадии
        uniform mat4 modelViewMatrix;
        varying vec3 vLocal;
        ${sceneDepthFunctions}

        // Плотность луча — то же выражение, что beamDensity на CPU
        float beamDensity(vec3 p) {
          float d = length(p);
          if (d <= 0.0 || d >= uLength) return 0.0;
          float cosA = min(1.0, abs(dot(p, uAxis)) / d);
          float angle = acos(cosA);
          float angular = exp(-(angle / uHalfAngle) * (angle / uHalfAngle));
          float radial = (1.0 - d / uLength) * (1.0 - d / uLength);
          float near = smoothstep(0.0, 0.02 * uLength, d);
          return uIntensity * angular * radial * near;
        }

        // s отсчитывается от ближайшей к пульсару точки. Кубическая замена
        // переменной сгущает отсчёты у узкого основания и сохраняет длину
        // каждого интервала. Положение выборок не зависит от пиксельной сетки.
        float integrateBeam(vec3 closest, vec3 dir, float start, float end) {
          if (end <= start) return 0.0;
          const float du = 1.0 / float(${STEPS});
          float sum = 0.0;
          for (int i = 0; i < ${STEPS}; i++) {
            float u = (float(i) + 0.5) * du;
            float s = mix(start, end, u * u * u);
            float weight = 3.0 * u * u + 0.25 * du * du;
            sum += weight * beamDensity(closest + dir * s);
          }
          return sum * du * ((end - start) / uLength);
        }

        void main() {
          vec3 rayDir = normalize(vLocal - uCameraLocal);
          float eye = dot(uCameraLocal, rayDir);
          vec3 closest = uCameraLocal - eye * rayDir;
          float d2 = dot(closest, closest);
          float span2 = uLength * uLength - d2;
          if (span2 <= 0.0) discard;
          float span = sqrt(span2);
          float lo = max(-span, eye);
          float hi = min(span, eye + sceneDepthRayT(mat3(modelViewMatrix) * rayDir));

          // Вне 3.4 полууглов вклад гауссианы меньше 0.001%. Ограничиваем
          // поперечный луч двойным конусом |p × axis|² <= sin²(angle) |p|².
          // Для взгляда вдоль конуса сохраняем обе половины хорды полностью.
          float limit = sin(min(3.4 * uHalfAngle, 1.57079633));
          vec3 side = cross(rayDir, uAxis);
          float a = dot(side, side) - limit * limit;
          if (a > 0.0) {
            vec3 offset = cross(closest, uAxis);
            float b = dot(offset, side);
            float c = dot(offset, offset) - limit * limit * d2;
            float disc = b * b - a * c;
            if (disc <= 0.0) discard;
            // Второй корень через произведение корней, чтобы не вычитать
            // почти равные числа при скользящем пересечении.
            float q = -b - (b >= 0.0 ? sqrt(disc) : -sqrt(disc));
            vec2 roots = vec2(q / a, c / q);
            lo = max(lo, min(roots.x, roots.y));
            hi = min(hi, max(roots.x, roots.y));
          }
          if (hi <= lo) discard;
          float radiance = integrateBeam(closest, -rayDir, max(-hi, 0.0), -lo)
                         + integrateBeam(closest,  rayDir, max( lo, 0.0),  hi);
          gl_FragColor = vec4(min(uColor * radiance, vec3(${HDR_CEILING}.0)), 1.0);
        }
      `,
      side: BackSide,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: AdditiveBlending
    })
  }
}
