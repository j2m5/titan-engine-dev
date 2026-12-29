import { SpaceScale } from '@/core/constants'
import { celestialVertexGLSL, refractionGLSL } from '@/core/graphic/effects/atmosphere/refractionShader'

// Геометрия объёма задана относительно его центра в инерциальных осях.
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

export const boxVolumeVertex = /* glsl */ `
  ${volumeVertex}
  uniform float uExtent;
  void main() {
    projectVolume(position * uExtent - uEye);
  }
`

// Интервал луча внутри сферы относительно ближайшей к центру точки, в км.
// Спереди отсекает камера, сзади — поверхность тела или другой непрозрачный объект.
export const sphereVolumeFragment = /* glsl */ `
  ${volumeFragment}
  uniform float uExtent;
  void sphereSegment(out vec3 ray, out vec3 nearest, out float start, out float stop) {
    float limit;
    ray = volumeRay(limit);
    float center = -dot(uEye, ray);
    nearest = cross(ray, cross(uEye, ray));
    float b = length(nearest);
    if (b >= uExtent) discard;
    float halfChord = sqrt(max(0.0, uExtent * uExtent - b * b));
    start = max(-halfChord, -center);
    stop = min(halfChord, limit - center);
    if (stop <= start) discard;
  }
`
