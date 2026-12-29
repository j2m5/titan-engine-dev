import { SpaceScale } from '@/core/constants'
import { eclipseFunctions, eclipseHostFunctions } from '@/core/materials/shaders/lib/chunks/Eclipse'
import { sphereVolumeFragment, volumeVertex } from '../utils/volumeShader'

export const exosphereVertex = /* glsl */ `
  ${volumeVertex}
  uniform float uExtent;
  flat varying mat3 vWorldToBody;
  void main() {
    vWorldToBody = transpose(mat3(modelMatrix));
    projectVolume(position * uExtent - uEye);
  }
`

export const exosphereFragment = /* glsl */ `
  ${sphereVolumeFragment}
  ${eclipseFunctions}
  ${eclipseHostFunctions}
  uniform vec4 uPlanetshineSource;
  uniform float uRadius;
  uniform float uHeight;
  uniform float uIntensity;
  flat varying mat3 vWorldToBody;

  float bell(float x) { return exp(-x * x); }

  // Полуэмпирические формы сияний. y — синус широты, j — направление
  // на Юпитер, t — поперёк него в плоскости экватора. Цвет в линейном RGB.
  vec3 emission(vec3 n, vec2 jupiter) {
    float j = dot(n.xz, jupiter);
    float t = dot(n.xz, vec2(-jupiter.y, jupiter.x));
    float y = n.y;
    vec3 oxygen = vec3(1.0, 0.11, 0.08);
    #if defined(EXOSPHERE_IO)
      // Красное свечение, голубые экваториальные пятна и тёплая линия натрия.
      float equator = bell((y + 0.11 * j - 0.05 * t) / 0.18);
      float patches = equator * (0.18 + 0.82 * bell(j / 0.47));
      return oxygen * (0.20 + 0.32 * y * y) + vec3(0.52, 0.19, 0.016) * equator
        + vec3(0.07, 0.36, 1.65) * patches;
    #elif defined(EXOSPHERE_EUROPA)
      // Широкие области возбуждённого кислорода с разной яркостью полушарий.
      float caps = bell((abs(y + 0.08 * t) - 0.80) / 0.32);
      return oxygen * (0.25 + 0.68 * caps) * (1.0 + 0.42 * t);
    #elif defined(EXOSPHERE_GANYMEDE)
      // Два овала собственного магнитного поля, смещённых относительно полюсов.
      float latitude = abs(y + 0.13 * j - 0.05 * t);
      float distanceToOval = latitude - 0.72 - 0.07 * t - 0.046 * j * t;
      float oval = 0.75 * bell(distanceToOval / 0.054) + 0.25 * bell(distanceToOval / 0.14);
      return oxygen * (0.065 + oval * (1.0 + 0.35 * t - 0.18 * j));
    #else
      // Самое слабое, рассеянное свечение Каллисто.
      return oxygen * (0.52 + 0.27 * y * y + 0.20 * t);
    #endif
  }

  void main() {
    vec3 ray, nearest;
    float start, stop;
    sphereSegment(ray, nearest, start, stop);
    float radiusPx = uRadius / max(length(uEye) * uPixel, 1.e-6);
    float fade = smoothstep(4.0, 22.0, radiusPx);
    if (fade == 0.0) discard;

    ray = vWorldToBody * ray;
    nearest = vWorldToBody * nearest;
    vec2 jupiter = uPlanetshineSource.xz;
    jupiter = length(jupiter) > 1.e-6 ? normalize(jupiter) : vec2(1.0, 0.0);
    vec3 sun = uEclipseStar / max(length(uEclipseStar), 1.e-6);
    // Рассеянный дневной свет скрывает слабую эмиссию. В тени Юпитера
    // она видна и на обращённой к Солнцу стороне. Одна оценка тени на луч.
    vec3 closest = nearest + ray * clamp(0.0, start, stop);
    float light = clamp(eclipseLight(closest * ${SpaceScale}).g, 0.0, 1.0);

    const int steps = 12;
    float ds = (stop - start) / float(steps);
    vec3 radiance = vec3(0.0);
    for (int i = 0; i < steps; i++) {
      vec3 p = nearest + ray * (start + (float(i) + 0.5) * ds);
      float r = length(p);
      vec3 n = p / max(r, 1.e-6);
      float h = max(0.0, (r - uRadius) / uHeight);
      float density = exp(-h) * (1.0 - smoothstep(4.0, 5.0, h));
      float day = smoothstep(-0.19, 0.12, dot(n, sun)) * light;
      radiance += density * emission(n, jupiter) * (1.0 - 0.985 * day);
    }
    // Касательный столб экспоненциального слоя при H << R.
    float column = sqrt(6.2831853 * uRadius * uHeight);
    gl_FragColor = vec4(radiance * (fade * ds * uIntensity / column), 0.0);
  }
`
