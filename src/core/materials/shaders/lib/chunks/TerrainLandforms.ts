import { DUNE_SCALE } from '@/core/terrain/titanDunes'

/**
 * Формы меньше шага сетки. Всё в локальной системе тела, без экранного шума
 * или новых текстур. Профиль и направление ветра приходят из TerrainMaterial.
 */
export const terrainLandformShared = /* glsl */ `
  uniform vec4 uLandformAxis;
  uniform vec2 uImpactMinerals; // x — свежие лучи выбросов, y — светлые впадины Меркурия

  // Одно и то же материнское вещество у выходов породы, уступов и обломков.
  vec3 sandRockColor(vec3 color, float dust) {
    float lum = dot(color, vec3(0.2126, 0.7152, 0.0722));
    vec3 sand = mix(vec3(1.42, 0.93, 0.73), vec3(2.05, 1.04, 0.58), dust);
    vec3 tint = mix(vec3(1.18, 1.27, 1.39), vec3(1.47, 1.69, 1.64), dust);
    return mix(color, lum * sand, 0.65) * tint;
  }

  uniform float uLandformMeters;

  // При скользящем свете в одном пикселе есть и освещённые зёрна, и тень.
  // Среднее max(0, N·L) для равномерного разброса наклонов. За пределами
  // перехода, ночью и с орбиты сохраняем исходный угол и обычный закон света.
  float filterRegolithIncidence(float incidence, float elevation, float meters) {
    // Угловой разброс задаёт грунт. Производная по соседним пикселям
    // меняла бы яркость при каждом сдвиге растра на один пиксель.
    float width = mix(0.15, 0.112, smoothstep(120.0, 960.0, meters));
    float weight = smoothstep(0.007, 0.13, elevation) * (1.0 - smoothstep(16000.0, 55000.0, meters));
    if (abs(incidence) >= width || weight == 0.0) return incidence;
    float delta = width - abs(incidence);
    return max(incidence, 0.0) + weight * delta * delta / (4.0 * width);
  }

`

export const terrainLandformFunctions = /* glsl */ `
  ${terrainLandformShared}

  #ifdef USE_TITAN_DUNES
    uniform float uDuneGain;
    // Same physical crests as terrain/titanDunes.ts, including both bends.
    vec4 titanDunes(vec3 up) {
      vec3 p = up * ${DUNE_SCALE};
      const vec3 a = vec3(0.114, 0.039, -0.074);
      const vec3 b = vec3(0.18, 0.29, 0.16);
      const vec3 c = vec3(0.047, -0.108, 0.071);
      const vec3 wind = vec3(0.024, 0.71, -0.021);
      float turn = dot(a, p), bend = dot(b, p), drift = dot(c, p);
      const vec3 d = vec3(0.16, 0.59, -0.137);
      float gap = dot(d, p) + 1.8 * sin(bend);
      float phase = 6.28318530718 * (dot(wind, p) + 0.59 * sin(turn) + 0.24 * sin(bend));
      float wave = 0.8 * sin(phase) + 0.2 * sin(2.0 * phase - 0.8);
      float tilt = 0.8 * cos(phase) + 0.4 * cos(2.0 * phase - 0.8);
      float cover = clamp(0.62 + 0.52 * sin(drift) + 0.48 * sin(gap), 0.0, 1.0);
      float amplitude = 0.002 + 0.037 * smoothstep(0.0, 1.0, cover);
      vec3 g = wind + 0.59 * cos(turn) * a + 0.24 * cos(bend) * b;
      g *= 6.28318530718 * amplitude * tilt;
      vec3 coverageSlope = 0.52 * cos(drift) * c + 0.48 * cos(gap) * (d + 1.8 * cos(bend) * b);
      g += coverageSlope * (0.037 * 6.0 * cover * (1.0 - cover) * wave);
      return vec4(g, amplitude * wave);
    }
  #endif

  // Псевдослучайное положение центра и размер. Сначала сворачиваем целые
  // координаты, чтобы даже на большой планете сохранить все биты дробной части.
  vec4 impactHash(vec3 cell) {
    vec4 p = fract(mod(cell.xyzx, 289.0) * vec4(0.1031, 0.1030, 0.0973, 0.1099));
    p += dot(p, p.wzxy + 33.33);
    return fract((p.xxyz + p.yzzw) * p.zywx);
  }

  // Кратеры в промежутке между геометрией чаш и зерном реголита. Проекция
  // на касательную вместо широты/долготы. Центр в слое ±0.22, внешний радиус
  // с лучами 0.21·2.04, так что достаточно восьми ячеек в пределах 0.5 по оси.
  // xyz — уклон, w — яркость вала, выбросов и дна относительно равнины.
  vec4 regolithImpacts(vec3 p, vec3 up, float weather, float rays) {
    vec3 base = floor(p - 0.5);
    vec4 result = vec4(0.0);
    for (int i = 0; i < 8; ++i) {
      vec3 cell = base + vec3(float(i & 1), float((i >> 1) & 1), float(i >> 2));
      vec4 rnd = impactHash(cell);
      vec3 d = p - cell - rnd.xyz;
      float radial = dot(up, d);
      d -= radial * up;
      float radius = 0.072 + 0.138 * rnd.w * rnd.w;
      float dist = length(d);
      float t = dist / radius;
      if (abs(radial) >= 0.22 || t >= 2.04) continue;
      float cover = (1.0 - smoothstep(0.10, 0.22, abs(radial))) * (0.44 + 0.56 * rnd.y);
      float q = clamp((t - 0.06) / 0.94, 0.0, 1.0);
      float width = t < 1.0 ? 0.30 : -0.55;
      float r = clamp(1.0 + (t - 1.0) / width, 0.0, 1.0);
      float slope = 1.18 * q * (1.0 - q) + 0.34 * r * (1.0 - r) / width;
      float rim = r * r * (3.0 - 2.0 * r);
      float debris = 0.22 * rim * (1.0 + 0.75 * weather) - 0.25 * (1.0 - smoothstep(0.1, 0.96, t));
      // Прерывистые светлые лучи отдельных свежих кратеров. Снаружи
      // вала меняется только отражение, направление задано центром чаши.
      if (rays > 0.0 && rnd.z > 0.47 && t > 0.91) {
        vec3 dUnit = d / max(dist, 1e-5);
        float az = dot(dUnit, rnd.yzx * 2.0 - 1.0);
        float streak = sin(17.0 * az + rnd.x * 23.0) + 0.53 * sin(29.0 * az + 1.3 * weather);
        float skirt = smoothstep(0.91, 1.12, t) * (1.0 - smoothstep(1.13, 2.04, t));
        debris += rays * skirt * (0.058 + 0.34 * smoothstep(0.23, 1.08, streak + 0.38 * weather));
      }
      result += cover * vec4(slope * d / max(dist, 1e-5), debris);
    }
    return result;
  }

  // Узкие ложбины вниз по стене. В каждом узле решётки своё положение,
  // раскрытие и небольшой разброс направлений. Уклон задаёт карта высот.
  // Смещение отсчитываем от узла, чтобы при повороте склона узор не
  // смещался на расстояние, пропорциональное радиусу планеты.
  vec4 slopeGullies(vec3 world, vec3 across, float bend) {
    vec3 origin = floor(world), f = fract(world);
    vec3 w = f * f * (3.0 - 2.0 * f);
    vec4 result = vec4(0.0);
    for (int i = 0; i < 8; ++i) {
      vec3 corner = vec3(float(i & 1), float((i >> 1) & 1), float(i >> 2));
      vec4 rnd = impactHash(origin + corner);
      vec3 weights = mix(1.0 - w, w, corner);
      vec3 axis = across + 0.47 * (rnd.xyz - 0.5);
      float d = (dot(f - corner, axis) + 0.77 * (rnd.w - 0.5)) * (4.0 + 8.0 * rnd.x) + bend;
      // Профиль 1/(1+d²). У широких ложбин больше глубина при том же
      // предельном уклоне. В xyz — поперечный уклон, в w — маска дна.
      float depth = 1.0 / (1.0 + d * d);
      result += weights.x * weights.y * weights.z * depth * vec4(depth * d * axis, 1.0);
    }
    return result;
  }

  #ifdef USE_TERRAIN_DETAIL
    // Отделяем резкие сколы от среднего тона породы по двум mip-уровням.
    // На крупном масштабе в периоде RTC 64 тайла. Для обеих выборок угол
    // и смещение совпадают, иначе на границе вариантов проступит шов.
    vec2 rockTone(vec2 uv, vec2 dx, vec2 dy, float index) {
      vec3 fine = sampleDetiled(uSteepDiffMap, uv, dx, dy, index, false, 64.0).rgb;
      vec3 mean = sampleDetiled(uSteepDiffMap, uv, 7.0 * dx, 7.0 * dy, index, false, 64.0).rgb;
      vec3 lum = vec3(0.2126, 0.7152, 0.0722) * uSteepTintNorm.x;
      return vec2(dot(fine, lum), dot(fine - mean, lum));
    }
  #endif

  // На отвесной стене вдоль луча из центра тела меняется почти только
  // высота. Разный масштаб по радиусу даёт длинные трещины в массиве
  // и короткие сколы, пересекающие границы пластов.
  void distantCliff(inout vec3 normalLocal, inout vec3 color, vec3 up, vec3 p, vec3 wind,
                    float slope, float meters, float footprint, float layerWidth) {
    vec3 h = up * vHeightMeters;
    #ifdef USE_TERRAIN_DETAIL
      // Площадь пикселя на стене считаем до ветвления по уклону.
      vec3 surface = (p + h) / 3350.0;
      vec3 sx = dFdx(surface), sy = dFdy(surface);
    #endif
    float exposure = smoothstep(0.26, 0.81, slope) * smoothstep(6000.0, 18000.0, meters)
                   * (1.0 - smoothstep(102000.0, 220000.0, meters))
                   * (1.0 - smoothstep(144.0, 400.0, footprint));
    #ifdef USE_WATER_EDGE
    #ifdef WATER_REGION_COUNT
      if (terrainInsideBasin)
    #endif
      exposure *= smoothstep(0.0, 240.0, vHeightMeters - uWaterLevelMeters);
    #endif
    if (exposure <= 0.0) return;

    float fine = 1.0 - smoothstep(69.0, 191.0, footprint);
    vec3 offset = vec3(0.38, -0.27, 0.1);
    vec4 mass = snoiseGrad((p + 0.52 * h) / 1510.0 + 3.7 * wind);
    vec4 joint = snoiseGrad((p + 0.19 * h) / 478.0 + offset * 0.67 * mass.x + wind.yzx * 3.0);
    vec4 flake = snoiseGrad((p + h) / 381.0 + offset * 0.77 * (mass.x + joint.x) + 4.65 * wind.zxy) * fine;
    float fracture = 0.78 * joint.x + 0.38 * mass.x + 0.14 * flake.x;
    float crack = 1.0 - smoothstep(0.0, 0.34, abs(fracture));
    float terrace = smoothstep(-0.055, 0.055, 0.64 * mass.x + 0.57 * joint.x + 0.28 * flake.x);
    float tint = 0.12 * (terrace - 0.5) + 0.14 * mass.x + 0.22 * flake.x + 0.24 * joint.x - 0.28 * (crack - 0.32);
    vec3 shift = 0.025 * mass.yzw + 0.029 * flake.yzw + 0.043 * joint.yzw;
    shift += 0.053 * crack * clamp(6.0 * fracture, -1.0, 1.0) * joint.yzw;

    float phase = vHeightMeters * 0.015 + 4.0 * mass.x + 1.6 * flake.x;
    float beds = sin(phase) + 0.64 * sin(1.59 * phase + flake.x);
    float layers = (1.0 - smoothstep(34.0, 138.0, layerWidth))
                 * smoothstep(-0.4, 0.63, 0.64 * mass.x + 0.63 * flake.x);
    tint += layers * (0.099 * beds - 0.18 * (1.0 - smoothstep(0.0, 0.48, abs(beds))));
    shift += 0.152 * layers * cos(phase) * up;

    #ifdef USE_TERRAIN_DETAIL
      // Используем только контраст породы, сохраняя цвет исходной карты.
      if (uSteepGate > 0.0 && uDetailLayerGates.y > 0.0 && slope > 0.48) {
        vec3 q = surface + 0.080 * wind * mass.x + 0.041 * wind.yzx * flake.x;
        vec3 albedo = triplanarBlendRgb(
          textureGrad(uSteepDiffMap, q.zy, sx.zy, sy.zy).rgb,
          textureGrad(uSteepDiffMap, q.xz, sx.xz, sy.xz).rgb,
          textureGrad(uSteepDiffMap, q.xy, sx.xy, sy.xy).rgb, triplanarWeights(normalLocal));
        float contrast = dot(albedo, vec3(0.2126, 0.7152, 0.0722)) * uSteepTintNorm.x - 1.0;
        tint += 0.41 * smoothstep(0.48, 0.85, slope) * clamp(contrast, -0.62, 0.76);
      }
    #endif
    shift -= normalLocal * dot(normalLocal, shift);
    normalLocal = normalize(normalLocal - 0.83 * exposure * shift);
    color *= 1.0 + 0.79 * exposure * clamp(tint, -0.56, 0.7);
  }

  // Старшие слои заданы в метрах вдоль сферы. В пределах патча младшие
  // используют точную RTC-позицию. Для simplex с периодом решётки 289 сдвиг
  // на 3·289 вдоль любой оси переносит все три skew-координаты на целые периоды.
  void applyTerrainLandforms(inout vec3 normalLocal, inout vec3 color, inout float ao,
                              inout float materialSlope, vec3 up, float slope, float viewDistance,
                              vec3 acrossSlope) {
    float profile = uLandformAxis.w;
    if (profile < 0.5) return;
    vec3 wind = uLandformAxis.xyz;
    vec3 p = up * (uBodyRadiusUnits * uLandformMeters);
    float meters = viewDistance * uLandformMeters;
    vec3 dx = dFdx(vViewPosition) * uLandformMeters;
    vec3 dy = dFdy(vViewPosition) * uLandformMeters;
    // У горизонта одна сторона пикселя вытягивается вдоль склона. Площадь
    // сохраняет детали поперёк, нижняя граница гасит рябь в узких проекциях.
    float longAxis = max(length(dx), length(dy));
    float footprint = max(sqrt(length(cross(dx, dy))), 0.32 * longAxis);
    float layerWidth = fwidth(vHeightMeters);
    #ifdef USE_TERRAIN_DETAIL
      // Тот же домен, что у камней вблизи, с целыми 64 повторами на период
      // обёртки. Производные до ветвления, включая участки у кромки воды.
      vec3 rockPosition = vDetailPos * (uDetailScale / 16.0);
      vec3 rockDx = dFdx(rockPosition), rockDy = dFdy(rockPosition);
    #endif

    #ifdef USE_TITAN_DUNES
      // Restore only the slope missing from the filtered mesh. At the
      // poles the original methane shores retain their colour and normals.
      float belt = 1.0 - smoothstep(0.27, 0.54, abs(up.y));
      float sand = uDuneGain * belt * (1.0 - smoothstep(0.035, 0.245, length(acrossSlope)))
                 * (1.0 - smoothstep(235.0, 740.0, footprint));
      float missing = 1.0 - terrainTiltWeight(up);
      if (sand > 0.0) {
        vec4 dune = titanDunes(up);
        vec3 tilt = dune.xyz - up * dot(dune.xyz, up);
        normalLocal = normalize(normalLocal - tilt * (sand * missing));
        float crest = clamp(dune.w * 24.0, -1.0, 1.0);
        color *= 1.0 - 0.36 * sand * crest;
      }
    #endif

    distantCliff(normalLocal, color, up, p, wind, slope, meters, footprint, layerWidth);
    float fade = 1.0 - smoothstep(14000.0, 55000.0, meters);
    #ifdef USE_WATER_EDGE
    #ifdef WATER_REGION_COUNT
      if (terrainInsideBasin)
    #endif
      fade *= smoothstep(0.0, 65.0, vHeightMeters - uWaterLevelMeters);
    #endif
    if (fade <= 0.0) return;

    float slopeWeight = smoothstep(0.08, 0.52, slope);
    float medium = 1.0 - smoothstep(12.0, 56.0, footprint);
    float fine = 1.0 - smoothstep(2.5, 14.0, footprint);
    float grain = 1.0 - smoothstep(0.7, 4.0, footprint);
    vec4 region = snoiseGrad(p / 760.0 + 31.0 * wind);
    vec4 outcrop = snoiseGrad(p / 182.0 + 0.72 * region.x * wind + wind.zxy * 15.0) * medium;
    vec4 chip = vec4(0.0), grit = vec4(0.0);
    #ifdef USE_TERRAIN_DETAIL
      vec3 q = vDetailPos * (uDetailScale * (867.0 / 1024.0));
      if (fine > 0.0) chip = snoiseGrad(q + 0.47 * wind * outcrop.x) * fine;
      if (grain > 0.0) grit = snoiseGrad(4.0 * q + 0.48 * wind.yzx * chip.x) * grain;
    #endif
    float coarse = region.x + 0.54 * outcrop.x;
    float textureValue = chip.x + 0.68 * grit.x;
    float rock = smoothstep(-0.13, 0.70, 0.52 * coarse + 0.43 * textureValue + 0.85 * slopeWeight);
    vec3 gradient = 0.024 * region.yzw + 0.023 * outcrop.yzw + 0.022 * chip.yzw + 0.016 * grit.yzw;
    vec3 tint = vec3(1.0);
    float brightness = 0.12 * coarse + 0.16 * textureValue;
    float crevice = 0.0;

    // Осыпь и разрывы между масштабом отдельных камней и крупных выходов.
    float rubbleWeight = 1.0 - smoothstep(7.0, 23.0, footprint);
    vec4 rubble = vec4(0.0);
    if (rubbleWeight > 0.0) {
      vec3 q = p / 73.0 + wind * 5.0 + vec3(0.11, -0.17, 0.18) * outcrop.x
             + vec3(0.34, 0.33, -0.27) * region.x;
      rubble = snoiseGrad(q) * rubbleWeight;
      float exposure = (0.40 + 0.60 * slopeWeight) * (0.46 + 0.54 * rock);
      brightness += exposure * (0.185 * rubble.x + 0.06 * outcrop.x - 0.012 * rubbleWeight);
      gradient += 0.025 * exposure * rubble.yzw;
    }
    float incline = length(acrossSlope);
    float gullyWeight = smoothstep(0.06, 0.40, incline) * (1.0 - smoothstep(10.0, 37.0, footprint));
    if (gullyWeight > 0.0) {
      float bend = 0.95 * region.x + 0.45 * outcrop.x + 0.23 * rubble.x + 0.14 * textureValue;
      vec4 channel = slopeGullies(p / 287.0 + wind * 47.0, acrossSlope / incline, bend);
      float floorMask = smoothstep(0.03, 0.53, channel.w + 0.08 * region.x - 0.16 * outcrop.x + 0.084 * rubble.x);
      gradient += gullyWeight * (0.82 * channel.xyz + 0.008 * floorMask * rubble.yzw);
      brightness += gullyWeight * (0.11 - 0.29 * channel.w + floorMask * (0.14 * rubble.x - 0.10));
      ao *= 1.0 - fade * 0.28 * gullyWeight * floorMask;
    }

    if (profile < 1.5) {
      // Реголит в чашах темнее. На выбросах проявляются осыпи и свежий камень.
      // Держим эти чаши мельче геометрии даже у небольших лун.
      float bodyScale = clamp(uBodyRadiusUnits * uLandformMeters / 2000000.0, 0.07, 1.0);
      float trace = footprint / bodyScale;
      float apron = (1.0 - slopeWeight) * (1.0 - smoothstep(5.0, 20.0, trace));
      apron *= 0.43 + 0.57 * smoothstep(-0.74, 0.28, region.x);
      gradient *= 0.57 + 0.52 * rock;
      if (apron > 0.0) {
        float rays = uImpactMinerals.x * (1.0 - smoothstep(0.7, 3.8, trace));
        vec4 impacts = regolithImpacts(p / (428.0 * bodyScale) + wind * 27.0, up, textureValue, rays);
        float small = 1.0 - smoothstep(1.7, 7.0, trace);
        if (small > 0.0) {
          float narrow = rays * (1.0 - smoothstep(0.26, 1.2, trace));
          impacts += small * regolithImpacts(p / (126.0 * bodyScale) + wind * 47.0, up, textureValue, narrow);
        }
        gradient += apron * impacts.xyz;
        brightness += apron * impacts.w;
        rock = max(rock, clamp(2.4 * impacts.w * apron, 0.0, 1.0));
      }
      // Знак смещения сетки различает светлый выброс и дно реальной
      // геометрической чаши. На стенах влияние кратеров уступает скалам.
      float ejecta = (1.0 - slopeWeight) * smoothstep(0.006, 0.054, vMidShade.x);
      float floorDust = (1.0 - 0.80 * slopeWeight) * (1.0 - smoothstep(-0.15, -0.015, vMidShade.x));
      brightness += 0.045 * coarse - 0.06 * rock + ejecta * (0.18 + 0.08 * textureValue) - 0.17 * floorDust;
      crevice = 0.14 * floorDust;
      tint = mix(vec3(0.95, 0.97, 1.0), vec3(1.05, 1.02, 0.97), rock);
      if (uImpactMinerals.y > 0.0) {
        // Слегка тёплые равнины и более тёмная порода. Светлая кайма
        // неглубоких впадин прерывается по границам раздробленного слоя.
        float exposed = smoothstep(-0.41, 0.49, 0.57 * coarse + 0.78 * slopeWeight - 0.13);
        vec3 plains = mix(vec3(0.83, 0.73, 0.65), vec3(0.56, 0.55, 0.57), exposed);
        float cluster = fine * smoothstep(0.26, 0.68, 0.78 * region.x + 0.45 * outcrop.x + 0.15 * ejecta);
        float fracture = 0.71 * chip.x + 0.25 * grit.x + 0.34 * outcrop.x;
        float hollow = smoothstep(0.39, 0.62, fracture);
        float rim = cluster * smoothstep(0.22, 0.50, fracture) * (1.0 - 0.48 * hollow);
        gradient -= 0.083 * cluster * hollow * (1.0 - hollow) * (3.4 * chip.yzw + 2.0 * grit.yzw + outcrop.yzw);
        tint = mix(tint, mix(plains, vec3(1.28, 1.39, 1.53), rim), uImpactMinerals.y);
      }
    } else if (profile < 2.5) {
      // Светлый нанос на пологих участках и тёмные выходы слоистого камня.
      // Длинный наветренный склон и короткий подветренный край.
      float dust = (1.0 - smoothstep(0.06, 0.39, slope)) * (1.0 - 0.76 * rock);
      float phase = dot(p * (6.2831853 / 86.0), wind) + 4.65 * region.x + 1.45 * outcrop.x + 0.35 * chip.x + 0.57 * rubble.x;
      float crest = sin(phase) + 0.27 * sin(2.0 * phase - 0.8);
      float breeze = 1.0 - smoothstep(6.0, 24.0, footprint);
      breeze *= 0.16 + 0.79 * smoothstep(-0.2, 0.57, 0.77 * coarse - 0.31 * chip.x + 0.33 * rubble.x);
      vec3 flow = wind + 0.10 * outcrop.yzw + 0.09 * chip.yzw;
      gradient *= 1.54 - 0.93 * dust;
      gradient += 0.095 * breeze * dust * (cos(phase) + 0.54 * cos(2.0 * phase - 0.8)) * flow;
      #ifdef USE_TERRAIN_DETAIL
        // Рябь с шагом около четырёх метров на наносах. Целое число
        // периодов по каждой оси RTC исключает сдвиг на соседнем патче.
        float ripple = dust * (1.0 - smoothstep(0.37, 1.55, max(footprint, 0.54 * longAxis)));
        if (ripple > 0.0 && uDetailScale > 0.0) {
          // На границе двух направлений переноса гребни раздваиваются.
          vec3 crossWind = 0.88 * wind + 0.26 * wind.zxy;
          float cycles = 256.0 * uLandformMeters / uDetailScale;
          vec3 base = vDetailPos * (uDetailScale / 1024.0);
          vec2 turns = vec2(dot(base, round(wind * cycles)), dot(base, round(crossWind * cycles)));
          vec2 drift = 6.2831853 * fract(turns) + vec2(5.2, 6.4) * chip.x
                     + vec2(1.40, 0.90) * grit.x + vec2(8.5, 3.2) * outcrop.x;
          vec2 waves = sin(drift) + 0.19 * sin(2.0 * drift - 0.7);
          vec2 ramp = cos(drift) + 0.38 * cos(2.0 * drift - 0.7);
          float fork = smoothstep(-0.13, 0.54, 0.65 * chip.x + 0.46 * grit.x + 0.48 * outcrop.x);
          vec3 bend = 0.062 * chip.yzw + 0.060 * grit.yzw + 0.024 * outcrop.yzw;
          vec3 rippleSlope = mix(ramp.x * (wind + bend), ramp.y * (crossWind + bend), fork);
          ripple *= smoothstep(0.04, 0.52, 1.0 - abs(dot(wind, up)));
          ripple *= 0.24 + 0.82 * smoothstep(-0.36, 0.31, 0.70 * chip.x + 0.76 * grit.x - 0.41 * outcrop.x);
          gradient += 0.14 * ripple * rippleSlope;
          brightness += 0.23 * ripple * mix(waves.x, waves.y, fork);
        }
      #endif
      float channel = outcrop.x + 0.24 * textureValue + 0.38 * rubble.x;
      float cut = slopeWeight * medium * (1.0 - smoothstep(0.0, 0.38, abs(channel)))
                * smoothstep(-0.48, 0.55, region.x + 0.37 * chip.x);
      // Округлённое дно сохраняет непрерывный наклон при малом округлении RTC.
      gradient += 0.016 * cut * clamp(channel * 10.0, -1.0, 1.0) * (outcrop.yzw + 0.48 * chip.yzw);
      brightness += 0.088 * breeze * dust * crest - 0.27 * rock + 0.095 * textureValue - 0.066 * cut;
      crevice = 0.23 * cut;
      color = mix(color, sandRockColor(color, dust), fade);
    } else if (profile < 3.5) {
      // Лопасти застывших потоков. Рваный фронт повторяет границу тёмной породы.
      // Свежий тёмный поток заполняет низины, а на краях остаётся
      // более тёплая тонкая кайма. Смещение сетки входит и в контур, и в цвет.
      #if defined(USE_BASIN_RELIEF) && !defined(USE_TERRAIN_BOULDER)
        // Подстилающий рельеф и материал используют одну ось потока.
        // Участки ниже плато чаще закрыты застывшей лавой.
        vec3 flow = normalize(uFieldOffset.zxy);
        vec3 trace = p - 0.79 * dot(p, flow) * flow;
        float tongue = snoise(trace / 1380.0 + uFieldOffset.zxy + (0.105 * region.x + 0.04 * outcrop.x) * wind);
        float bed = vHeightMeters / (uBodyRadiusUnits * uLandformMeters);
        float edge = 0.52 * tongue + 0.09 * coarse + 0.065 * textureValue + 1.4 * vMidShade.x
                   + 0.38 * (smoothstep(-0.0038, 0.0024, bed) - 0.4);
      #else
        float edge = 0.52 * coarse + 0.18 * textureValue + 2.8 * vMidShade.x;
      #endif
      float basalt = (1.0 - 0.44 * slopeWeight) * (1.0 - smoothstep(-0.40, -0.065, edge));
      float seam = medium * (1.0 - smoothstep(0.0, 0.105, abs(edge + 0.22)));
      float sulphur = medium * (1.0 - smoothstep(0.0, 0.18, abs(edge + 0.075)));
      gradient *= 0.86 + 0.68 * basalt;
      gradient += seam * (0.036 * outcrop.yzw + 0.048 * chip.yzw);
      tint = mix(vec3(1.03, 1.00, 0.93), vec3(0.23, 0.19, 0.24), basalt);
      tint *= mix(vec3(1.0), vec3(1.16, 0.86, 0.70), sulphur);
      brightness += 0.037 * textureValue - 0.135 * seam;
      crevice = 0.30 * seam;
      rock = max(rock, basalt);
    } else {
      // Промоины и размытые гребни на выветренных склонах.
      float channel = outcrop.x + 0.22 * textureValue;
      float cut = slopeWeight * medium * (1.0 - smoothstep(0.0, 0.33, abs(channel)));
      gradient += 0.070 * cut * clamp(channel * 10.0, -1.0, 1.0) * (outcrop.yzw + 0.38 * chip.yzw);
      brightness -= 0.23 * cut + 0.12 * rock;
      crevice = 0.26 * cut;
    }

    #ifdef USE_TERRAIN_DETAIL
      // В среднем плане берём яркость скалы и вторую карту нормалей.
      // Медленный изгиб следует тем же провинциям, что и дробление стен.
      float rockTrace = sqrt(length(cross(rockDx, rockDy)));
      float wide = smoothstep(350.0, 1700.0, meters) * (1.0 - smoothstep(12900.0, 27500.0, meters))
                 * (1.0 - smoothstep(0.037, 0.135, rockTrace));
      if (wide > 0.0 && uSteepGate > 0.0 && uDetailLayerGates.y > 0.0 && uDetailScale > 0.0) {
        vec3 q = rockPosition + 0.17 * region.x * wind + 0.030 * outcrop.x * wind.zxy;
        vec3 weights = triplanarWeights(normalLocal);
        weights *= smoothstep(vec3(0.012), vec3(0.065), weights);
        weights /= dot(weights, vec3(1.0));
        float index = 5.0 + 2.85 * region.x + 0.42 * outcrop.x + 1.25 * vMidShade.x;
        vec2 tones = vec2(0.0);
        if (weights.x > 0.0) tones += weights.x * rockTone(q.zy, rockDx.zy, rockDy.zy, index);
        if (weights.y > 0.0) tones += weights.y * rockTone(q.xz, rockDx.xz, rockDy.xz, index + 7.0);
        if (weights.z > 0.0) tones += weights.z * rockTone(q.xy, rockDx.xy, rockDy.xy, index + 14.0);
        float exposure = max(slopeWeight, rock);
        float local = clamp(tones.y, -0.34, 0.34);
        float strength = profile == 1.0 ? 0.66 : 1.0;
        float detail = (0.25 + 0.46 * exposure) * (clamp(tones.x, 0.18, 1.96) - 1.0)
                     + (0.47 + 0.68 * exposure) * local * strength;
        color *= 1.0 + fade * wide * clamp(detail, -0.62, 0.88);
        // Переиспользуем вторую карту нормалей при наличии. На реголите
        // смягчаем зерно для скользящего освещения у терминатора.
        if (uDetailLayerGates.z > 0.0) {
          vec3 pos = q * 0.625;
          vec3 dxWide = rockDx * 0.625, dyWide = rockDy * 0.625;
          vec3 bump = triplanarBlendNormal(
            textureGrad(uDetailNor2Map, pos.zy, dxWide.zy, dyWide.zy).xyz * 2.0 - 1.0,
            textureGrad(uDetailNor2Map, pos.xz, dxWide.xz, dyWide.xz).xyz * 2.0 - 1.0,
            textureGrad(uDetailNor2Map, pos.xy, dxWide.xy, dyWide.xy).xyz * 2.0 - 1.0, normalLocal, weights);
          float gain = strength * (0.21 + 0.25 * exposure);
          normalLocal = normalize(mix(normalLocal, bump, gain * fade * wide));
        }
      }
    #endif

    // Уступы на стенах. Фаза следует высоте, смещение меняется медленнее
    // толщины пласта. Изломы выходят на поверхность вдоль отдельных слоёв.
    float layers = slopeWeight * (1.0 - smoothstep(1.3, 6.0, layerWidth)) * medium;
    float phase = vHeightMeters * 0.176 + 4.1 * region.x + 2.45 * outcrop.x + 0.96 * chip.x;
    float band = smoothstep(0.22, 0.93, sin(phase) + 0.65 * sin(2.37 * phase + outcrop.x));
    float ledge = layers * band * smoothstep(-0.24, 0.56, 0.42 * coarse + 0.58 * textureValue);
    gradient += 0.13 * ledge * (up - normalLocal);
    brightness -= 0.185 * ledge;
    crevice += 0.22 * ledge + 0.10 * max(0.0, -textureValue);
    float thin = layers * (1.0 - smoothstep(0.38, 1.65, layerWidth)) * fine;
    if (thin > 0.0) {
      // Тонкие прослои и поперечные трещины. Две несоизмеримые частоты
      // меняют толщину прослоев, зерно размывает кромки выходов.
      float bed = vHeightMeters * 0.93 + 4.5 * region.x + 4.1 * outcrop.x + 1.8 * chip.x + 0.49 * grit.x;
      float joint = chip.x + 0.24 * outcrop.x + 0.48 * grit.x;
      float block = smoothstep(0.035, 0.23, abs(joint));
      float sheet = 0.71 * sin(bed) + 0.67 * sin(1.73 * bed + 2.8 * outcrop.x) + 0.73 * grit.x;
      float split = smoothstep(0.30, 0.94, sheet);
      float stone = smoothstep(-0.47, 0.43, outcrop.x + 0.76 * chip.x - 0.56 * grit.x);
      float strata = thin * stone * (profile == 2.0 ? 0.77 : 0.22);
      float cracks = thin * (1.0 - block) * smoothstep(-0.46, 0.36, grit.x - 0.36 * region.x);
      brightness += strata * (0.092 - 0.30 * split) - 0.22 * cracks;
      crevice += 0.31 * cracks + 0.17 * strata * split;
      vec3 beddingNormal = up - dot(up, normalLocal) * normalLocal;
      gradient += 0.15 * strata * cos(bed) * beddingNormal
                + 0.057 * cracks * clamp(9.0 * joint, -1.0, 1.0) * (chip.yzw + 0.63 * grit.yzw);
    }
    #if defined(USE_BASIN_RELIEF) && defined(USE_TERRAIN_DETAIL) && !defined(USE_TERRAIN_BOULDER)
      surfaceWear(gradient, color, ao, vDetailPos * uDetailScale, footprint * (40.0 * uDetailScale / uLandformMeters),
                  slope, fade, region.x, outcrop.x, rubble, chip, grit);
    #endif
    gradient -= up * dot(gradient, up);
    normalLocal = normalize(normalLocal - gradient * fade);
    color *= mix(vec3(1.0), tint * clamp(1.0 + brightness, 0.38, 1.70), fade);
    ao *= 1.0 - fade * min(0.55, crevice);
    materialSlope = (0.24 * slope + 0.61 * smoothstep(0.53, 0.94, rock)) * fade;
  }
`
