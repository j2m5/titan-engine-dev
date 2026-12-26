import { ShaderProps } from '@/core/materials/shaders/AbstractShader'
import { celestialVertexGLSL } from '@/core/graphic/effects/atmosphere/refractionShader'
import { Color, ShaderChunk, Uniform, Vector3 } from 'three'
import { DEFAULT_STAR_TEMPERATURE_K, STAR_CORE_INTENSITY, STAR_LIMB_COEFF } from '@/core/materials/shaders/lib/helpers'
import { starPhotosphere } from './chunks/StarPhotosphere'
import { stellarDetailGLSL } from './chunks/StarSurface'
import { starGranuleScale, starSpots } from '@/core/renderables/utils/starRegions'

export const StarShaderTemplate: ShaderProps = {
  uniforms: {
    spectralColor: new Uniform(new Color()),
    uColorCool: new Uniform(new Color()),
    uColorHot: new Uniform(new Color()),
    uCoreIntensity: new Uniform(STAR_CORE_INTENSITY),
    uLimbCoeff: new Uniform(new Vector3(...STAR_LIMB_COEFF)),
    uStarSpots: new Uniform(starSpots(0)),
    uStarRadius: new Uniform(0),
    uGranuleScale: new Uniform(starGranuleScale(DEFAULT_STAR_TEMPERATURE_K)),
    uRadiative: new Uniform(0),
    uGranulation: new Uniform(1),
    uGlowGain: new Uniform(1),
    time: new Uniform(0)
  },
  vertexShader: `
    varying vec3 vViewNormal;
    varying vec3 vPosition;
    varying vec3 vViewRay;

    ${ShaderChunk['common']}
    ${ShaderChunk['logdepthbuf_pars_vertex']}
    ${celestialVertexGLSL}

    void main() {
      vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);

      gl_Position = projectionMatrix * apparentPosition(mvPosition);

      vViewNormal = normalMatrix * normal;
      vPosition = position;
      vViewRay = -mvPosition.xyz;
      ${ShaderChunk['logdepthbuf_vertex']}
    }
  `,
  fragmentShader: `
    ${ShaderChunk['common']}
    ${ShaderChunk['logdepthbuf_pars_fragment']}

    uniform vec3 spectralColor;
    uniform vec3 uColorCool;
    uniform vec3 uColorHot;
    uniform float uCoreIntensity;
    uniform vec3 uLimbCoeff;
    uniform float uGranulation;
    uniform float uGlowGain;
    uniform float time;

    varying vec3 vViewNormal;
    varying vec3 vPosition;
    varying vec3 vViewRay;

    #include <noiseFunctions>
    #include <starSurface>
    ${stellarDetailGLSL}
    ${starPhotosphere}

    void main() {
      ${ShaderChunk['logdepthbuf_fragment']}

      // Домен шума: |vPosition| = R, множитель 0.05 — масштаб ячеек;
      // тот же домен воспроизводит импостор (uRadius * 0.05)
      vec3 noiseDomain = vPosition * 0.05;

      // Общая с импостором мера в единицах домена на пиксель. Каждая
      // октава фильтруется по своей частоте, в том числе у сжатого лимба.
      float domainPerPixel = starDomainPerPixel(noiseDomain);
      vec3 dir = normalize(vPosition);
      vec3 ray = normalize(vViewRay);
      vec3 normalV = normalize(vViewNormal);
      float mu = clamp(dot(normalV, ray), 0.0, 1.0);
      float pixel = starDomainPerPixel(dir);
      // Выбираем модель для диска целиком по следу пикселя у ближайшей
      // точки. Иначе на сжатом краю остаётся полоса дальней грануляции.
      float distanceToCenter = length(vViewRay + normalV * uStarRadius);
      float pixelAngle = starDomainPerPixel(vec3(vViewRay.xy / vViewRay.z, 0.0));
      float projected = pixelAngle * (distanceToCenter / max(uStarRadius, 1e-8) - 1.0);
      const float farPixel = 0.0067;
      float resolved = uStarRadius > 0.0 ? 1.0 - smoothstep(0.00315, farPixel, projected) : 0.0;
      // Зум с поверхности не должен открывать пятна. В плотном воздухе
      // используем среднее излучение полного спектра грануляции, как у
      // неразрешённого диска. Лимб и спектральная палитра сохраняются.
      float detail = stellarDetail(-ray);
      resolved *= detail;
      domainPerPixel = mix(1.0, domainPerPixel, detail);
      vec3 radiance = vec3(0.0);
      if (resolved < 1.0) {
        radiance = starGranulationRadiance(vec4(noiseDomain, time), uGranulation, domainPerPixel,
                                          uColorCool, spectralColor, uColorHot, uCoreIntensity);
      }
      if (resolved > 0.0) {
        // На стыке сохраняем среднюю энергию дальнего диска. Вблизи
        // оставляем диапазон яркости для факелов и светлых ячеек в AgX.
        float gain = mix(0.493 * uCoreIntensity, starEnergy(0.5, uCoreIntensity),
                         smoothstep(0.00090, farPixel, projected));
        radiance = mix(radiance, starResolvedRadiance(dir, pixel, mu) * gain, resolved);
      }
      vec3 limb = starLimb(mu, uLimbCoeff);

      // uGlowGain — свечение издалека (StarLod), общий объект с билбордом;
      // у крупного диска ровно 1.
      // Ограничение для HDR-буфера совпадает с атмосферным.
      vec3 color = min(radiance * limb * uGlowGain, vec3(64.0));

      gl_FragColor = vec4(color, 1.0);

      ${ShaderChunk['tonemapping_fragment']}
      ${ShaderChunk['colorspace_fragment']}
    }
  `
}
