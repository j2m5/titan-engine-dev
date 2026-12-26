import { SpaceScale } from '@/core/constants'
import { celestialVertexGLSL, refractionGLSL } from '@/core/graphic/effects/atmosphere/refractionShader'

// Геометрия обоих объёмов задана относительно ядра в инерциальных осях.
// Смещение глаза вычитается на CPU в double даже на расстоянии в десятки а.е.
export const volumeVertex = /* glsl */ `
  ${celestialVertexGLSL}
  uniform vec3 uEye;
  uniform float uPixel;
  varying vec3 vRay;
  void projectVolume(vec3 relativeKm) {
    vec4 mv = vec4(mat3(viewMatrix) * (relativeKm * ${SpaceScale}), 1.0);
    mv = apparentPosition(mv);
    vRay = mv.xyz;
    gl_Position = projectionMatrix * mv;
    // Прокси может пересечь ближнюю плоскость. Длину интеграла задаёт сцена.
    gl_Position.z = 0.0;
  }
`

export const volumeFragment = /* glsl */ `
  ${refractionGLSL}
  varying vec3 vRay;
  uniform vec3 uEye;
  uniform float uPixel;
  uniform float uActivity;
  uniform sampler2D uSceneDepth;
  uniform vec2 uResolution;
  uniform float uLogFarFactor;

  vec3 volumeRay(out float limitKm) {
    vec3 rayView = normalize(vRay);
    vec3 ray = transpose(mat3(viewMatrix)) * rayView;
    if (uObserverAir.x > 0.0 && length(uEye) * ${SpaceScale} > uObserverZenith.w)
      ray = bendCelestialRay(ray, false);
    limitKm = 1.e20;
    if (uLogFarFactor > 0.0) {
      float d = texture2D(uSceneDepth, gl_FragCoord.xy / uResolution).r;
      float z = exp2(d * uLogFarFactor) - 1.0;
      limitKm = z / (${SpaceScale} * max(-rayView.z, 1.e-6));
    }
    return ray;
  }
`

export const comaVertex = /* glsl */ `
  ${volumeVertex}
  uniform float uExtent;
  void main() {
    projectVolume(position * uExtent - uEye);
  }
`

export const comaFragment = /* glsl */ `
  ${volumeFragment}
  uniform float uExtent;
  uniform vec3 uSun;
  uniform vec3 uPole;
  uniform float uRadius;

  // Интеграл r⁻² с конечной плотностью у источника. Нулевая плотность
  // на внешней границе сохраняет плавный силуэт при выходе из оболочки.
  float column(float b, float core, float start, float stop, float extent) {
    float a = length(vec2(b, core));
    float integral = (atan(stop / a) - atan(start / a)) / a;
    return core * max(0.0, integral - (stop - start) / (extent * extent + core * core));
  }

  void main() {
    float limit;
    vec3 ray = volumeRay(limit);
    float center = -dot(uEye, ray);
    vec3 nearest = cross(ray, cross(uEye, ray));
    float b = length(nearest);
    if (b >= uExtent) discard;
    float halfChord = sqrt(max(0.0, uExtent * uExtent - b * b));
    float start = max(-halfChord, -center);
    float stop = min(halfChord, limit - center);
    if (stop <= start) discard;

    float distanceKm = length(uEye);
    float footprint = distanceKm * uPixel * 0.37;
    float blur = length(vec2(b, footprint));
    float scaleKm = uExtent / 3.0;
    float coma = column(blur, 0.14 * scaleKm, start, stop, uExtent);
    float inner = column(blur, 0.032 * scaleKm, start, stop, uExtent);
    float dust = column(blur, 0.0038 * scaleKm, start, stop, uExtent);
    float local = column(blur, uRadius * 2.8, start, stop, uExtent);
    // Вблизи различимы участки поверхности, вдали экспозиция следует за газом.
    float scale = distanceKm / max(0.90 * uExtent, 2600.0 * uRadius);
    float exposure = 0.0007 + scale * scale / (1.0 + scale * scale);
    exposure *= 1.0 + 1.25 * smoothstep(1.0, 12.0, scale);
    // Слабая наружная часть сносится от Солнца. По мере удаления
    // от ядра нейтральное вещество переходит в вытянутую оболочку.
    float day = dot(nearest, uSun) / max(0.06 * scaleKm, b);
    float leading = 1.0 - smoothstep(0.0, 2.1, b / scaleKm * (1.0 + 0.45 * day));
    float flank = 1.0 - smoothstep(0.0, 0.98, abs(dot(nearest, uPole)) / max(blur, 1.0));
    float sheath = smoothstep(0.08, 0.85, -day) * (0.32 + flank);
    vec3 gas = vec3(0.042, 0.235, 0.19) * coma * (0.11 + 0.89 * leading + 0.36 * sheath);
    gas += vec3(0.65, 1.11, 0.96) * inner * (0.36 + 0.64 * leading);
    gas += vec3(4.5, 3.95, 3.25) * dust * (0.27 + leading);
    vec3 grays = vec3(0.0015, 0.0013, 0.0011) * local;
    gl_FragColor = vec4((gas * exposure + grays) * uActivity, 0.0);
  }
`
