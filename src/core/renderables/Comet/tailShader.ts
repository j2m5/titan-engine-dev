import { volumeFragment, volumeVertex } from '../utils/volumeShader'

// Перекрывающиеся трёхмерные распределения в касательной системе потока.
// Можно смотреть вдоль хвоста или пересекать его без поворота геометрии к глазу.
const frame = /* glsl */ `
  flat varying mat3 vBasis;
  flat varying vec3 vCenter;
  flat varying vec4 vFlux;
`

export const tailVertex = /* glsl */ `
  ${volumeVertex}
  ${frame}
  attribute vec4 centerWidth;
  attribute vec4 tangentLength;
  attribute vec4 colorAspect;
  uniform vec3 uPole;
  uniform float uRadius;
  void main() {
    vec3 axis = tangentLength.xyz;
    vec3 across = cross(uPole, axis);
    if (dot(across, across) < 1.e-6)
      across = cross(abs(axis.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0), axis);
    across = normalize(across);
    vec3 up = cross(axis, across);
    vCenter = centerWidth.xyz - uEye;
    float pixel = length(vCenter) * uPixel;
    vec3 raw = vec3(centerWidth.w, abs(colorAspect.w) * centerWidth.w, tangentLength.w);
    // Расширяем узкую струю до доли пикселя с сохранением потока света.
    vec3 sigma = sqrt(raw * raw + 0.15 * pixel * pixel);
    vec3 scale = raw / sigma;
    float area = scale.x * scale.y * scale.z;
    bool jet = colorAspect.w < 0.0;
    float range = length(uEye) / uRadius;
    float adaptation = smoothstep(1500.0, 48000.0, range);
    float fade = jet ? (1.0 - smoothstep(1200.0, 9500.0, range)) : mix(0.0015, 1.0, adaptation);
    if (fade * area < 0.00002) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    vBasis = mat3(across / sigma.x, up / sigma.y, axis / sigma.z);
    vFlux = vec4(colorAspect.rgb * (area * fade), raw.y);
    vec3 shift = mat3(across, up, axis) * (3.45 * sigma * position);
    projectVolume(vCenter + shift);
  }
`

export const tailFragment = /* glsl */ `
  ${volumeFragment}
  uniform float uActivity;
  ${frame}

  // Аппроксимация интеграла нормального распределения.
  float cdf(float x) {
    x = clamp(x, -4.0, 4.0);
    return 0.5 + 0.5 * tanh(x * (0.79788456 + 0.0356774 * x * x));
  }

  void main() {
    float limit;
    vec3 ray = volumeRay(limit);
    vec3 dir = ray * vBasis;
    float speed = length(dir);
    dir /= speed;
    vec3 center = vCenter * vBasis;
    vec3 perpendicular = cross(center, dir);
    float d2 = dot(perpendicular, perpendicular);
    if (d2 > 11.56) discard;
    float mid = dot(center, dir);
    float halfChord = sqrt(11.56 - d2);
    float start = max(-mid, -halfChord);
    float stop = min(halfChord, limit * speed - mid);
    if (stop <= start) discard;
    float path = (cdf(stop) - cdf(start)) * exp(-0.5 * d2);
    float column = path / max(0.08, speed * vFlux.w);
    gl_FragColor = vec4(vFlux.rgb * uActivity * column, 0.0);
  }
`
