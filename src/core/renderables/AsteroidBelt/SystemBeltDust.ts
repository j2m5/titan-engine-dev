import { Data3DTexture, LinearFilter, RedFormat, RepeatWrapping, ShaderChunk } from 'three'
import { ringDustRaymarchFunctions, ringDustUniforms } from '@/core/materials/shaders/lib/chunks/RingDust'
import { sceneDepthFunctions, sceneDepthUniforms } from '@/core/materials/shaders/lib/chunks/SceneDepth'
import { SeededRandom } from '@/core/renderables/DetailedRingStreamingSystem/SeededRandom'

const NOISE_SIZE = 64

/** Один периодический объём R8 на пояс. Смешивание восьми соседей делает видеокарта. */
export function createBeltNoise(seed: number): Data3DTexture {
  const rng = new SeededRandom(seed)
  const data = new Uint8Array(NOISE_SIZE ** 3)
  for (let i = 0; i < data.length; i++) data[i] = Math.floor(rng.next() * 256)
  const texture = new Data3DTexture(data, NOISE_SIZE, NOISE_SIZE, NOISE_SIZE)
  texture.name = 'System belt density'
  texture.format = RedFormat
  texture.minFilter = texture.magFilter = LinearFilter
  texture.wrapS = texture.wrapT = texture.wrapR = RepeatWrapping
  texture.needsUpdate = true
  return texture
}

/**
 * Только пояс вокруг барицентра. Прокси, профили, depth pass и смешивание даёт RingDustVolume.
 * Здесь источник внутри полости, а луч может пройти вдоль слоя десятки а.е.
 */
export const systemBeltDustFragment = /* glsl */ `
  ${ShaderChunk.common}
  #ifdef USE_LIGHT_TINT
    uniform vec3 uLightColor;
  #endif
  ${ringDustUniforms}
  ${ringDustRaymarchFunctions}
  ${sceneDepthUniforms}
  ${sceneDepthFunctions}
  uniform mat4 modelViewMatrix;
  varying vec3 vRingPos;

  uniform int uDustMaxSteps;
  uniform int uDustDebugMode;
  #ifdef DUST_ARCS
    uniform sampler2D uDustAngularMap;
    uniform float uDustAngularMapScale;
  #endif
  #ifdef DUST_CLUMPS
    uniform float uDustClumpStrength;
    uniform float uDustClumpScale;
    uniform highp sampler3D uBeltNoise;

    float beltNoise(vec3 v) {
      vec3 q = v * 2.4;
      vec3 f = fract(q);
      vec3 uvw = floor(q) + f * f * (3.0 - 2.0 * f) + 0.5;
      return textureLod(uBeltNoise, uvw / ${NOISE_SIZE}.0, 0.0).r * 2.0 - 1.0;
    }

    // Вдоль орбиты поле растянуто. Координаты xz замыкаются без шва на азимуте 0.
    // Высота и мелкие неоднородности задаются в долях толщины, крупные — в масштабе пояса.
    vec2 beltFilaments(vec3 p, float radius, vec3 ray, float dt, float pixel) {
      vec2 along = p.xz / uDustClumpScale;
      float radial = (radius - uDustRingInner) / uDustClumpScale;
      float h = p.y / uDustScaleHeight;
      float dr = abs(dot(ray.xz, p.xz / radius));
      float stepR = (pixel + dt * (0.18 + dr)) / uDustClumpScale;
      float stepY = dt * abs(ray.y) / uDustScaleHeight;
      float large = beltNoise(vec3(along * 0.055, radial * 0.19));
      float mid = beltNoise(vec3(along * 0.19, radial * 0.84 + 0.68 * large + 0.08 * h));
      float band = 1.0 - smoothstep(0.25, 1.2, stepR);
      float fine = 1.0 - smoothstep(0.06, 0.36, stepR);
      float field = 1.7 * large + band * 1.95 * mid;
      if (fine > 0.0) {
        float lane = radial * 3.8 + mid * 0.59 + large * 0.47 + h * 0.18;
        field += fine * 1.5 * beltNoise(vec3(along * 0.68, lane));
      }

      // Вблизи наблюдателя проявляются нити разной высоты. Фильтруем и по длине
      // отрезка, и по следу пикселя — тонкая нить не превращается в мерцающую сетку.
      float footprint = (pixel + dt * (0.079 + dr)) / uDustClumpScale + 0.025 * stepY;
      float wisps = 1.0 - smoothstep(0.025, 0.14, footprint);
      if (wisps > 0.0) {
        vec3 local = vec3(along * 1.65, radial * 14.0 + 0.51 * h + 0.72 * mid);
        float wisp = beltNoise(local);
        field += wisps * 2.35 * wisp;
        float fibres = 1.0 - smoothstep(0.006, 0.045, footprint);
        if (fibres > 0.0) {
          field += fibres * 1.65 * beltNoise(local * 3.1 + vec3(0.0, 0.0, wisp * 0.75));
        }
      }
      float strength = uDustClumpStrength;
      float variance = 0.17 + 0.24 * band * band + 0.14 * fine * fine + 0.38 * wisps * wisps;
      // Соседние семейства пыли немного смещены по высоте. Поправка к
      // exp(-|h|) переносит их среднюю плоскость без изменения толщины.
      float lift = strength * (1.4 * large - 0.82 * mid * band);
      float profile = exp(abs(h) - abs(h - lift));
      float grains = exp2(strength * (field - strength * variance));
      float column = clamp(grains * profile, 0.05, 5.0);
      // В плотных прядях сильнее виден освещённый край даже при насыщенной альфе.
      float shadow = clamp(exp2(-strength * field * 0.92) * profile, 0.22, 4.0);
      return vec2(column, shadow);
    }
  #endif
  #ifdef DUST_PHASE_HG
    uniform float uDustPhaseG;
    uniform float uDustPhaseStrength;
    uniform vec3 uDustColorForward;
  #endif
  #ifdef BELT_EXTINCTION
    uniform float uDustExtinction;
  #endif

  // Первообразная exp(-|y|) в единицах высоты слоя.
  float beltColumn(float y) {
    return sign(y) * (1.0 - exp(-abs(y)));
  }

  vec3 beltScattering(float mu) {
    vec3 haze = uDustColor * (0.75 + 0.45 * pow(max(mu, 0.0), 4.0));
    #ifdef DUST_PHASE_HG
      float g = uDustPhaseG;
      float hg = (1.0 - g * g) / pow(max(1.0 + g * g - 2.0 * g * mu, 1e-4), 1.5);
      // Сохраняем боковое рассеяние и оттенок прямого лепестка, плавно ограничивая пик.
      float x = 0.795 * hg;
      float energy = 1.1 * x * inversesqrt(1.0 + x * x);
      vec3 tint = mix(uDustColor, uDustColorForward, smoothstep(0.7, 4.0, hg));
      haze = mix(haze, tint * energy, uDustPhaseStrength);
    #endif
    return haze;
  }

  void integrateBelt(vec2 segment, vec3 ray, float cone, inout float tau, inout vec3 light, inout float steps) {
    float span = segment.y - segment.x;
    if (span <= 0.0 || tau > 6.0) return;
    float height = max(uDustScaleHeight, 1e-6);
    float y0 = (uDustCamRingPos.y + segment.x * ray.y) / height;
    float dy = ray.y * span / height;
    float c0 = beltColumn(y0);
    float dc = beltColumn(y0 + dy) - c0;
    // В почти горизонтальном луче избегаем разности близких чисел.
    bool horizontal = abs(dy) < 0.02;
    float column = span * (horizontal ? exp(-abs(y0 + 0.5 * dy)) : dc / dy);
    if (column <= 0.0) return;
    // На коротком пути через слой сдвигаем пары выборок к общей середине.
    // Убираем второй отсчёт лишь при полном совпадении позиций и ширины фильтра.
    float depth = column * uDustDensity;
    float merge = smoothstep(0.07, 0.19, abs(ray.y)) * (1.0 - smoothstep(0.5, 0.6, depth));
    if ((uDustMaxSteps & 1) != 0) merge = 0.0;
    bool paired = merge >= 1.0;
    int count = paired ? uDustMaxSteps / 2 : uDustMaxSteps;
    float invN = 1.0 / float(count);
    float shift = paired ? 0.0 : 0.5 * merge;
    float filterWidth = (paired ? 0.5 : 1.0) * (1.0 + 0.6 * merge);
    float bias = smoothstep(0.6, 5.0, depth) * (1.0 - smoothstep(0.0, 2.0 * uDustNearFade, segment.x));
    float transmission = exp(-tau);
    for (int i = 0; i < 64; ++i) {
      if (i >= count) break;
      // Равномерно по столбцу пыли. Внутри слоя шаг у наблюдателя мельче.
      float u = (float(i) + 0.5 + ((i & 1) == 0 ? shift : -shift)) * invN;
      float s = mix(u, u * u * u, bias);
      float weight = column * invN * mix(1.0, 3.0 * u * u + 0.25 * invN * invN, bias);
      float c = c0 + s * dc;
      float vertical = max(1.0 - abs(c), 1e-6);
      float f = horizontal ? s : clamp((-sign(c) * log(vertical) - y0) / dy, 0.0, 1.0);
      float t = segment.x + span * f;
      vec3 p = uDustCamRingPos + t * ray;
      float r = length(p.xz);
      float density = ringDustRadialMask(r);
      #ifdef DUST_ARCS
        density *= textureLod(uDustAngularMap, vec2(atan(p.z, p.x) / PI2, 0.5), 0.0).r * uDustAngularMapScale;
      #endif
      float screen = 1.0;
      #ifdef DUST_CLUMPS
        vec2 filaments = beltFilaments(p, r, ray, filterWidth * weight / vertical, cone * t);
        density *= filaments.x;
        screen = filaments.y;
      #endif
      float dTau = uDustDensity * density * weight * ringDustNearRamp(t);
      tau += dTau;
      float next = exp(-tau);
      // Пыль у внутренней кромки освещена сильнее. В толще до неё доходит рассеянный свет.
      float radialTau = uDustDensity * max(r - uDustRingInner, 0.0) * vertical;
      float incident = 0.19 + 0.81 * exp(-0.18 * radialTau * screen);
      float mu = clamp(-dot(ray, p) / max(length(p), 1e-6), -1.0, 1.0);
      light += (transmission - next) * incident * beltScattering(mu);
      transmission = next;
      steps += 1.0;
      if (tau > 6.0) break;
    }
  }

  void main() {
    vec3 ray = normalize(vRingPos - uDustCamRingPos);
    float cone = max(length(dFdx(ray)), length(dFdy(ray)));
    vec2 span = ringDustCircleInterval(uDustCamRingPos, ray, uDustRingOuter);
    span.x = max(0.0, span.x);
    if (span.y <= span.x) discard;
    float halfSlab = 12.0 * uDustScaleHeight;
    if (abs(ray.y) > 1e-8) {
      vec2 ends = (vec2(-halfSlab, halfSlab) - uDustCamRingPos.y) / ray.y;
      span.x = max(span.x, min(ends.x, ends.y));
      span.y = min(span.y, max(ends.x, ends.y));
    } else if (abs(uDustCamRingPos.y) > halfSlab) discard;
    span.y = min(span.y, sceneDepthRayT(mat3(modelViewMatrix) * ray));
    if (span.y <= span.x) discard;

    vec2 hole = ringDustCircleInterval(uDustCamRingPos, ray, uDustRingInner);
    vec3 light = vec3(0.0);
    float tau = 0.0, steps = 0.0;
    if (hole.y > hole.x && hole.x < span.y && hole.y > span.x) {
      integrateBelt(vec2(span.x, hole.x), ray, cone, tau, light, steps);
      integrateBelt(vec2(hole.y, span.y), ray, cone, tau, light, steps);
    } else {
      integrateBelt(span, ray, cone, tau, light, steps);
    }
    if (steps == 0.0) discard;
    float alpha = 1.0 - exp(-tau);
    if (uDustDebugMode != 0) {
      float x = uDustDebugMode == 4 ? steps / float(uDustMaxSteps) : (uDustDebugMode == 3 ? 1.0 : alpha);
      gl_FragColor = vec4(clamp(vec3(2.0 * x - 1.0, 1.0 - abs(2.0 * x - 1.0), 1.0 - 2.0 * x), 0.0, 1.0), 1.0);
      return;
    }
    if (alpha <= 0.0) discard;
    #ifdef USE_LIGHT_TINT
      light *= uLightColor;
    #endif
    #ifdef BELT_EXTINCTION
      gl_FragColor = vec4(light, 1.0 - exp(-tau * uDustExtinction));
    #else
      gl_FragColor = vec4(light / alpha, alpha);
    #endif
  }
`
