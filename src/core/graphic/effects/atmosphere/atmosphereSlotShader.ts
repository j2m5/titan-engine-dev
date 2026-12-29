import { giantMediumGLSL } from './giantMediumShader'
import { refractionGLSL } from './refractionShader'
/**
 * atmosphereSlotShader.ts
 *
 * Сборка GLSL полноэкранного эффекта атмосфер: ядро Брунетона (без глобальных
 * сэмплеров и обёрток на константе ATMOSPHERE) плюс K независимых слотов —
 * по слоту на оболочку в кадре. Модуль только строит строки, GPU не трогает.
 */

import { eclipseFunctions } from '@/core/materials/shaders/lib/chunks/Eclipse'
import { atmosphereShader } from '@/core/renderables/Atmosphere/atmosphere'

/** Слотов оболочек в кадре: Сатурн + Титан — худший реальный случай, третий — запас. */
export const ATMOSPHERE_SLOTS = 3

/** Имена параметров Брунетона (как в createAtmosphereUniforms, без префикса u_). */
export const SLOT_PARAM_NAMES = [
  'solar_irradiance',
  'sun_angular_radius',
  'bottom_radius',
  'top_radius',
  'density_origin',
  'rayleigh_layer0',
  'rayleigh_layer1',
  'rayleigh_scattering',
  'mie_layer0',
  'mie_layer1',
  'mie_scattering',
  'mie_extinction',
  'mie_phase_function_g',
  'absorption_layer0',
  'absorption_layer1',
  'absorption_extinction',
  'ground_albedo',
  'mu_s_min'
] as const

export function slotUniformName(i: number, base: string): string {
  return `uSlot${i}_${base}`
}

/**
 * Ядро Брунетона: всё до `#define RADIANCE_API_ENABLED`. Дальше в atmosphere.ts
 * идут глобальные сэмплеры и обёртки на макросе ATMOSPHERE — эффекту с K
 * слотами они не подходят. Константа ATMOSPHERE (земные числа) вырезается:
 * параметры приходят в функции ядра аргументом.
 */
export function buildAtmosphereCoreGlsl(): string {
  const cut = atmosphereShader.indexOf('#define RADIANCE_API_ENABLED')
  if (cut < 0) throw new Error('atmosphereSlotShader: маркер RADIANCE_API_ENABLED не найден в atmosphere.ts')

  const head = atmosphereShader.slice(0, cut)
  const constRegex = /const\s+AtmosphereParameters\s+ATMOSPHERE\s*=\s*AtmosphereParameters\s*\([^;]+\);/s
  if (!constRegex.test(head)) throw new Error('atmosphereSlotShader: константа ATMOSPHERE не найдена')

  // Ядро объявляет `const float PI`, а three's <common> выше по проходу держит
  // `#define PI ...` — без снятия макроса объявление препроцессится в мусор.
  return `\n  #undef PI\n${head.replace(constRegex, '')}`
}

/**
 * Снятие макросов ядра в конце фрагмента: postprocessing склеивает эффекты
 * прохода в один шейдер, и `Length`/`Number`/`IN` не должны течь к соседям.
 * PI возвращается таким же, как в three's <common>.
 */
const CORE_MACROS_CLEANUP_GLSL = /* glsl */ `
  #undef Length
  #undef Number
  #undef Position
  #undef Direction
  #undef Angle
  #undef IN
  #undef OUT
  #undef assert
  #define PI 3.141592653589793
`

export function buildSlotGlsl(i: number): string {
  const u = (base: string): string => slotUniformName(i, base)

  return /* glsl */ `
  // ── Слот ${i}: параметры Брунетона + LUT одной атмосферы ──
  uniform vec3 ${u('solar_irradiance')};
  uniform float ${u('sun_angular_radius')};
  uniform float ${u('bottom_radius')};
  uniform float ${u('top_radius')};
  uniform float ${u('density_origin')};
  uniform float ${u('rayleigh_layer0')}[5];
  uniform float ${u('rayleigh_layer1')}[5];
  uniform vec3 ${u('rayleigh_scattering')};
  uniform float ${u('mie_layer0')}[5];
  uniform float ${u('mie_layer1')}[5];
  uniform vec3 ${u('mie_scattering')};
  uniform vec3 ${u('mie_extinction')};
  uniform float ${u('mie_phase_function_g')};
  uniform float ${u('absorption_layer0')}[5];
  uniform float ${u('absorption_layer1')}[5];
  uniform vec3 ${u('absorption_extinction')};
  uniform vec3 ${u('ground_albedo')};
  uniform float ${u('mu_s_min')};

  uniform sampler2D ${u('transmittance')};
  uniform sampler3D ${u('scattering')};
  uniform sampler2D ${u('irradiance')};

  // Центр оболочки относительно камеры, км (float64-вычитание на CPU)
  uniform vec3 ${u('center')};
  uniform vec4 ${u('figure')};
  uniform vec4 ${u('hazePole')};
  uniform vec2 ${u('hazeLayers')};
  uniform vec3 ${u('sunDir')};
  uniform float ${u('exposure')};
  uniform float ${u('hdrKnee')};
  // Затмение оболочки: центры тел и звезда — относительно центра тела, мировые оси, км (EclipseSystem)
  uniform int ${u('eclipseCount')};
  uniform vec4 ${u('eclipseOcc')}[4];
  uniform vec3 ${u('eclipseStar')};
  uniform float ${u('eclipseStarRadius')};
  uniform vec4 ${u('eclipseUmbra')}[4];
  uniform vec3 ${u('primaryLight')};
  uniform vec3 ${u('secondaryLight')};
  uniform vec3 ${u('secondaryStar')};
  uniform float ${u('secondaryStarRadius')};
  uniform int ${u('secondaryCount')};
  uniform vec4 ${u('secondaryOccluders')}[4];
  uniform vec4 ${u('secondaryUmbra')}[4];

  AtmosphereParameters buildSlot${i}() {
    return AtmosphereParameters(
      ${u('solar_irradiance')},
      ${u('sun_angular_radius')},
      ${u('bottom_radius')},
      ${u('top_radius')},
      ${u('density_origin')},
      DensityProfile(DensityProfileLayer[2](
        buildLayer(${u('rayleigh_layer0')}), buildLayer(${u('rayleigh_layer1')})
      )),
      ${u('rayleigh_scattering')},
      DensityProfile(DensityProfileLayer[2](
        buildLayer(${u('mie_layer0')}), buildLayer(${u('mie_layer1')})
      )),
      ${u('mie_scattering')},
      ${u('mie_extinction')},
      ${u('mie_phase_function_g')},
      DensityProfile(DensityProfileLayer[2](
        buildLayer(${u('absorption_layer0')}), buildLayer(${u('absorption_layer1')})
      )),
      ${u('absorption_extinction')},
      ${u('ground_albedo')},
      ${u('mu_s_min')}
    );
  }

  vec3 slotRadiance${i}(AtmosphereParameters atm, vec3 p0, vec3 p1, vec3 dir, bool hitSurface, vec3 sun, out vec3 transmission) {
    // Оставляем обе ветви явными для компилятора ANGLE/D3D11 (X4000).
    if (hitSurface) {
      return GetSkyRadianceToPoint(atm, ${u('transmittance')}, ${u('scattering')}, ${u('scattering')},
        p0, p1, 0.0, sun, transmission);
    } else {
      // Диски — меши сцены за оболочкой, уже во входном кадре.
      return GetSkyRadiance(atm, ${u('transmittance')}, ${u('scattering')}, ${u('scattering')},
        p0, dir, 0.0, sun, transmission);
    }
  }

  /**
   * Композиция одной оболочки в color: луч от камеры (ноль) по dir, distKm —
   * расстояние до поверхности из глубины (INF — небо). Мимо оболочки или
   * поверхность перед ней — color не трогается.
   */
  void applySlot${i}(vec3 dir, float distKm, inout vec3 color) {
    vec3 center = ${u('center')};
    vec3 sun = ${u('sunDir')};
    vec4 figure = ${u('figure')};
    // У наблюдателя луч идёт к пикселю. За местной оболочкой он уже
    // отклонился, иначе кайма дальней планеты оторвётся от её диска.
    float top = ${u('top_radius')};
    if (uObserverAir.x > 0.0 && dot(center, center) > top * top) dir = bendCelestialRay(dir, false);
    vec3 worldRay = dir;
    float rayScale = 1.0;
    if (figure.w != 1.0) {
      // LUT хранит сферическую атмосферу. В ней должны совпасть начало
      // луча, направление, глубина из буфера и направление на звезду.
      center = atmosphereToSphere(center, figure);
      dir = atmosphereToSphere(dir, figure);
      rayScale = length(dir);
      dir /= rayScale;
      distKm *= rayScale;
      sun = normalize(atmosphereToSphere(sun, figure));
    }
    float bottom = ${u('bottom_radius')};

    float b = dot(dir, center);
    float cc = dot(center, center);
    float c = cc - top * top;
    // Угловой диаметр в несколько пикселей: вычитание квадратов расстояний
    // до камеры теряет толщину атмосферы уже в highp. Берём поперечный промах.
    vec3 offset = cross(center, dir);
    float miss2 = dot(offset, offset);
    float disc = top * top - miss2;
    if (disc <= 0.0) return;
    float root = sqrt(disc);
    float tExit = b + root;
    if (tExit <= 0.0) return;
    bool inside = c < 0.0;
    float t0 = inside ? 0.0 : b - root;
    if (t0 >= distKm) return;

    bool hitSurface = distKm < tExit;
    float t1 = hitSurface ? distKm : tExit;

    // Дно оболочки — грунт модели Брунетона: под bottom LUT не заданы, точка
    // ниже даёт отрицательное рассеяние (чёрная полоса). Глубина уводит конец
    // под дно там, где вода прозрачна и depthWrite выключен: пишет глубину дно
    // океана (Земля до −10.5 км), а bottom стоит на уровне воды.
    // Камера ниже дна — обрезка не делается: состояние недостижимо
    // (CameraCollision держит камеру выше max(рельеф, вода), bottom = пол рельефа).
    // У точки нет глубины. Не продолжаем луч до глубокой границы спуска
    // газового гиганта, когда видимая поверхность находится на уровне облаков.
    float deck = bottom + ${u('density_origin')};
    if (!hitSurface && cc > top * top && deck > bottom) bottom = deck;
    float cBottom = cc - bottom * bottom;
    float discBottom = bottom * bottom - miss2;
    // У наблюдателя и LUT должен быть один горизонт. Для дальней
    // оболочки сохраняем поперечный промах, устойчивый на больших дистанциях.
    if (inside) discBottom = GroundDiscriminant(length(center), bottom, -b);
    if (cBottom > 0.0 && discBottom >= 0.0) {
      float tBottom = b - sqrt(discBottom);
      if (tBottom > 0.0 && tBottom < t1) {
        // Море не пишет глубину. До обрезки луча его цвет
        // мог получить ещё и свечение оболочки за горизонтом.
        if (inside && uCount > 1) color = texelFetch(inputBuffer, ivec2(gl_FragCoord.xy), 0).rgb;
        t1 = tBottom;
        hitSurface = true;
      }
    }

    AtmosphereParameters atm = buildSlot${i}();
    vec3 p0 = dir * t0 - center;
    // Страховка на 5-метровый зазор CameraCollision у дна
    float r0 = length(p0);
    // У некоторых GPU r * reciprocal(r) отличается от единицы на один
    // разряд. У Земли это до метра по высоте. Сохраняем исходную точку.
    if (r0 < atm.bottom_radius + 0.01) p0 *= (atm.bottom_radius + 0.01) / max(r0, 1e-6);

    vec3 p1 = dir * t1 - center;
    if (hitSurface) {
      // Страховка: точка конца не ниже дна (погрешность декода глубины ~20 м)
      float r1 = length(p1);
      if (r1 < atm.bottom_radius + 0.01) p1 *= (atm.bottom_radius + 0.01) / max(r1, 1e-6);
    }

    // Рассеяние линейно по источникам. Одна таблица и одна прозрачность
    // отрезка камера–фон, но своё направление и затмение у каждой звезды.
    vec3 transmittance;
    vec3 radiance = slotRadiance${i}(atm, p0, p1, dir, hitSurface, sun, transmittance);
    bool binary = ${u('secondaryStarRadius')} > 0.0;
    vec3 secondary = vec3(0.0);
    if (binary) {
      vec3 sun2 = normalize(atmosphereToSphere(${u('secondaryStar')}, figure));
      vec3 unused;
      secondary = slotRadiance${i}(atm, p0, p1, dir, hitSurface, sun2, unused) * ${u('secondaryLight')};
      radiance *= ${u('primaryLight')};
    }
    if (uDebugView > 0.5) {
      color = uDebugView < 1.5 ? (radiance + secondary) * ${u('exposure')}
            : uDebugView < 2.5 ? transmittance
            : vec3(1.0 - dot(transmittance, vec3(1.0 / 3.0)));
      return;
    }

    // Линейный HDR-выход; колено сжимает только избыток над 1.0; потолок 64
    // держит half-float буфер от переполнения у лимба вблизи солнца
    vec3 scatter = radiance * ${u('exposure')};
    // В тени тел-соседей: точка поверхности или ближайшая к центру точка луча в мировых осях.
    float eclipseT = hitSurface ? t1 : clamp(b, t0, t1);
    vec3 eclipseQ = worldRay * (eclipseT / rayScale) - ${u('center')};
    scatter *= eclipseLightAt(eclipseQ, ${u('eclipseCount')}, ${u('eclipseOcc')}, ${u('eclipseStar')}, ${u('eclipseStarRadius')}, ${u('eclipseUmbra')});
    if (binary) {
      scatter += secondary * ${u('exposure')} * eclipseLightAt(eclipseQ, ${u('secondaryCount')}, ${u('secondaryOccluders')},
        ${u('secondaryStar')}, ${u('secondaryStarRadius')}, ${u('secondaryUmbra')});
    }
    vec4 haze = ${u('hazePole')};
    if (haze.w != 0.0) {
      // Широта в толще аэрозоля. Модулируем только рассеянный свет,
      // сохраняя цвет грунта и видимость в нижнем километре.
      vec3 layer = p0 + dir * (0.5 * (t1 - t0));
      float latitude = dot(normalize(layer), haze.xyz);
      float zone = 2.0 * smoothstep(-0.49, 0.49, latitude) - 1.0;
      float opaque = 1.0 - dot(transmittance, vec3(1.0 / 3.0));
      float contrast = haze.w * mix(zone, latitude, 0.47) * opaque;
      scatter *= 1.0 + vec3(0.65, 1.0, 1.44) * contrast;
    }
    vec2 layers = ${u('hazeLayers')};
    if (layers.y > 0.0) {
      // У касательного луча длинный путь в одном слое. На лучах к грунту
      // под большим углом соседние максимумы и минимумы усредняются.
      float reach = min(b - t0, t1 - b);
      float pixelKm = 2.0 * b * uProjectionInverse[1][1] / float(textureSize(depthBuffer, 0).y);
      scatter *= hazeStrata(layers, sqrt(miss2), reach, pixelKm);
    }
    vec3 excess = max(scatter - vec3(1.0), vec3(0.0));
    scatter = min(scatter, vec3(1.0)) + excess * ${u('hdrKnee')};
    scatter = min(scatter, vec3(64.0));

    vec3 incident = color;
    color = color * transmittance + scatter;
    // Ищем силуэты в полосе около 15° над и под горизонтом.
    if (uResolveHorizon && inside && hitSurface && abs(b) < 0.25 * r0) {
      // При смешанном покрытии часть света прошла весь путь до неба.
      vec3 background = coveredSky(incident, -center, bottom, top);
      if (any(greaterThan(background, vec3(0.0)))) {
        float r = length(p0);
        vec3 farT = GetTransmittanceToTopAtmosphereBoundary(atm, ${u('transmittance')}, r, dot(p0, dir) / r);
        color -= background * max(transmittance - farT, vec3(0.0));
      }
    }
  }
  `
}

/**
 * buildLayer живёт в atmosphereParametric.ts (шейдер генератора LUT), в ядре
 * его нет — объявляем здесь. Блок идёт после ядра (нужны типы) и до слотов
 * (они зовут).
 */
const SLOT_HELPERS_GLSL = /* glsl */ `
  // На общем плане оставляем плавный профиль LUT. Обе волны проявляются
  // вместе при приближении, иначе длинная волна рисует отдельные кольца.
  float hazeStrata(vec2 layers, float impact, float reach, float pixelKm) {
    float spacing = max(layers.y, 0.001);
    float altitude = impact - layers.x;
    float pixelsPerLayer = spacing / max(pixelKm, 1e-5);
    if (pixelsPerLayer <= 5.0 || reach <= 0.0 || altitude <= 0.0) return 1.0;
    float resolved = smoothstep(5.0, 12.0, pixelsPerLayer);
    float tangent = smoothstep(0.0, sqrt(layers.x * spacing), reach);
    float contrast = resolved * tangent * smoothstep(0.0, spacing, altitude);
    float phase = 2.0 * PI * altitude / spacing;
    vec2 waves = sin(vec2(phase + 0.6, phase / 1.71 - 1.0));
    return 1.0 + contrast * dot(waves, vec2(0.02, 0.01));
  }

  // MSAA усредняет цвет, но оставляет глубину одной пробы. На силуэте
  // яркая доля неба может получить короткий путь до ближнего склона.
  // Вдоль проекции зенита оцениваем её по соседним чистым цветам.
  vec3 coveredSky(vec3 color, vec3 eye, float bottom, float top) {
    ivec2 p = ivec2(gl_FragCoord.xy);
    vec3 upView = eye * mat3(uCameraWorldMatrix);
    ivec2 dy = ivec2(round(upView.xy / max(length(upView.xy), 1e-6)));
    ivec2 size = textureSize(depthBuffer, 0);
    if (any(lessThan(p, abs(dy))) || any(greaterThanEqual(p + abs(dy), size))) return vec3(0.0);
    float z = texelFetch(depthBuffer, p + dy, 0).r;
    if ((exp2(z * uLogFarFactor) - 1.0) * uInverseSpaceScale < top) return vec3(0.0);
    // У воды нет глубины. Если и соседний луч пересекает дно оболочки,
    // оба пикселя принадлежат поверхности. Сохраняем блики на волнах.
    vec2 ndc = (vec2(p + dy) + 0.5) * 2.0 / vec2(size) - 1.0;
    vec3 ray = normalize((uProjectionInverse * vec4(ndc, 0.0, 1.0)).xyz);
    float rmu = dot(upView, ray);
    if (rmu < 0.0 && GroundDiscriminant(length(eye), bottom, rmu) >= 0.0) return vec3(0.0);
    vec3 sky = texelFetch(inputBuffer, p + dy, 0).rgb;
    vec3 land = texelFetch(inputBuffer, p - dy, 0).rgb;
    vec3 delta = sky - land;
    float span = dot(delta, delta);
    if (span < 1e-8 || dot(delta, vec3(1.0)) <= 0.0) return vec3(0.0);
    float fraction = dot(color - land, delta) / span;
    // Отсекаем чистые пиксели и самостоятельные детали переднего плана.
    vec3 error = color - mix(land, sky, fraction);
    if (fraction < 0.03 || fraction > 0.97 || dot(error, error) > 0.01 * span) return vec3(0.0);
    // Коррекция ограничена избытком яркости над передним планом.
    return min(max(color - land, vec3(0.0)), sky * fraction);
  }

  vec3 atmosphereToSphere(vec3 v, vec4 figure) {
    return v * figure.w + figure.xyz * dot(v, figure.xyz);
  }

  DensityProfileLayer buildLayer(float params[5]) {
    return DensityProfileLayer(params[0], params[1], params[2], params[3], params[4]);
  }
`

export function buildAtmosphereEffectFragment(): string {
  const slots = Array.from({ length: ATMOSPHERE_SLOTS }, (_, i) => buildSlotGlsl(i)).join('\n')
  const calls = Array.from(
    { length: ATMOSPHERE_SLOTS },
    (_, i) => `    if (uCount > ${i}) {
      applySlot${i}(dirWorld, distKm, color);
      if (giantRadius > 0. && giantSlot == ${i}) color = giantMedium(dirWorld,distKm,color);
      if (sceneCloudSlot == ${i}) {
        vec4 cloud = texture2D(sceneCloudOverlay, uv);
        if (giantSlot == ${i}) cloud *= giantDetail;
        color = color * (1.0 - cloud.a) + cloud.rgb;
      }
    }`
  ).join('\n')

  return /* glsl */ `
  precision highp sampler3D;

  uniform int uCount;
  uniform mat4 uCameraWorldMatrix;
  uniform mat4 uProjectionInverse;
  uniform float uLogFarFactor;
  uniform float uInverseSpaceScale;
  uniform float uDebugView;
  uniform bool uResolveHorizon;
  uniform int sceneCloudSlot;
  uniform sampler2D sceneCloudOverlay;

  ${buildAtmosphereCoreGlsl()}
  ${refractionGLSL}
  ${SLOT_HELPERS_GLSL}
  ${eclipseFunctions}
  ${slots}
  ${giantMediumGLSL}

  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    if (uCount == 0 && giantRadius == 0.) { outputColor = inputColor; return; }

    // Луч через пиксель: обратная проекция в view, поворот в мир (без переноса).
    // clip.z = 0, а НЕ 1: у обратной проекции строка w — это
    // (z·(n−far) + (n+far))/(2·far·n), и на дальней плоскости два слагаемых
    // порядка 5·10⁵ гасят друг друга до ~7·10⁻⁹ — в float32 это ноль, деление
    // на него даёт NaN во всём кадре (замер 2026-08-21, near 1e-6, far 1.5e8).
    // Годится любая точка луча, кроме дальней плоскости: направление из начала
    // координат одно и то же, а w там не схлопывается (z = 0 — это 2·near).
    vec4 clip = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
    vec4 viewH = uProjectionInverse * clip;
    vec3 dirView = normalize(viewH.xyz / viewH.w);
    vec3 dirWorld = normalize(mat3(uCameraWorldMatrix) * dirView);

    // Лог-глубина three: z = log2(1 + w)/log2(far + 1), w вдоль ОСИ камеры.
    // Свой декод: readDepth postprocessing идёт через cameraFar и теряет точность.
    float z = texture2D(depthBuffer, uv).r;
    float distKm;
    if (z >= 1.0 - 1e-6) {
      distKm = 1e30;
    } else {
      float w = exp2(z * uLogFarFactor) - 1.0;
      distKm = (w / max(-dirView.z, 1e-6)) * uInverseSpaceScale;
    }

    if (uDebugView > 3.5) {
      float g = z >= 1.0 - 1e-6 ? 0.0 : log(1.0 + distKm) / log(1.0 + 1.0e6);
      outputColor = vec4(vec3(g), 1.0);
      return;
    }

    vec3 color = inputColor.rgb;
    if (giantRadius > 0. && giantSlot < 0) color = giantMedium(dirWorld,distKm,color);
${calls}

    outputColor = vec4(color, inputColor.a);
  }
${CORE_MACROS_CLEANUP_GLSL}
  `
}
