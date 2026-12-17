import { brownDwarfWeather } from './BrownDwarfWeather'

/**
 * Формулы поверхности коричневого карлика, общие для диска
 * (BrownDwarfShaderTemplate, через #include <brownDwarfSurface>) и
 * билборда-импостора (BrownDwarfImpostorShaderTemplate) — паттерн starSurface:
 * одна формула, два LOD-потребителя, рассинхронизация невозможна без правки
 * чанка.
 *
 * Числовое зеркало: tests/brownDwarf/brownDwarfSurfaceMirror.ts — менять
 * строго синхронно.
 */
export const brownDwarfSurface = `
  ${brownDwarfWeather}
  #define BD_BAND_NOISE_MIX 0.35
  #define BD_GAP_MIN_WIDTH 0.004

  /** Растяжка высоты: сырой fbm держится в ±0.4, и палуба не доходила до краёв */
  #define BD_HEIGHT_CONTRAST 1.65

  /**
   * Разброс толщи палубы ВЫШЕ порога. Порог обрезает всё плотнее себя в
   * единицу, и палуба выходит ровной — хотя вихри и турбулентность в
   * плотности там ровно те же, что в светлых прогалинах. Множитель
   * возвращает их форму: плотные места непрозрачнее, разрежённые
   * пропускают чуть больше свечения снизу. Равенство единице — откат.
   */
  #define BD_DECK_RELIEF_LOW 0.85
  #define BD_DECK_RELIEF_HIGH 1.25

  #define BD_FINE_SCALE 4.0
  #define BD_FINE_OCTAVES 6

  /**
   * Порог Найквиста для октавы и точка полного гашения. Октава несёт
   * информацию, пока на её период приходится хотя бы два пикселя; дальше
   * остаётся один алиасинг.
   *
   * Это критерий выборки, а не вкус, поэтому константы, а не ручки. Откат —
   * поднять CUTOFF выше любого достижимого футпринта.
   */
  #define BD_OCTAVE_NYQUIST 0.5
  #define BD_OCTAVE_CUTOFF 1.0

  /**
   * Вес октавы по экранному следу. Ниже порога — РОВНО единица, поэтому
   * вблизи ограничение полосы тождественно и крупный план не меняется.
   * Гашение плавное: жёсткая отсечка щёлкала бы при движении камеры.
   */
  float bdOctaveWeight(float footprint, float frequency) {
    return 1.0 - smoothstep(BD_OCTAVE_NYQUIST, BD_OCTAVE_CUTOFF, footprint * frequency);
  }

  /**
   * fbm с ограничением полосы по экрану. Своя, а не общая из чанка звезды:
   * ту делят starGranulationT и генератор текстуры чёрной дыры.
   *
   * Минимальная сумма весов соответствует примерно двум октавам. Иначе
   * при отдалении последняя октава усиливается и резко обрывается на отсечке.
   *
   * Ловушка: footprint обязан быть в единицах домена ВЫЗОВА. Кто сэмплит
   * pos * k, тот передаёт footprint * k, иначе полоса сядет мимо частоты.
   */
  float bdFbm(vec3 pos, int octaves, float persistence, float footprint) {
    float total = 0.0;
    float frequency = 1.0;
    float amplitude = 1.0;
    float maxValue = 0.0;

    for (int i = 0; i < octaves; i++) {
      float w = bdOctaveWeight(footprint, frequency);

      if (w <= 0.0) break;
      total += snoise(pos * frequency) * amplitude * w;
      maxValue += amplitude * w;

      amplitude *= persistence;
      frequency *= 2.0;
    }

    return total / max(maxValue, 1.75);
  }

  // Отдельное поле высоты для сдвига облачных слоёв вдоль луча.
  float bdHeight(vec3 dir) {
    vec3 p = bdAir(dir) * 2.76 + bdOffset() + 11.0;
    return 0.5 + 0.3 * snoise(p) + 0.15 * snoise(p * 2.0);
  }

  // Угол вихря закручивает одновременно границу пояса и волокна облаков.
  // В маске x описывает просвет в рукавах, y — плотный глаз.
  vec2 bdVortices(vec3 air, float pixel, out vec2 cyclone) {
    float lon = atan(air.z, air.x + 1e-9);
    vec2 shift = vec2(0.0);
    float polar = 1.0 - smoothstep(0.94, 1.0, abs(air.y));
    cyclone = vec2(0.0);

    for (int i = 0; i < uStormCount; i++) {
      vec4 c = uStorms[i];
      float dLon = mod(lon - c.y + PI, PI2) - PI;
      vec2 axes = vec2(abs(c.w), c.z);
      vec2 e = vec2(dLon, air.y - c.x) * axes;
      float r2 = dot(e, e);
      if (r2 >= 4.0) continue;

      float r = sqrt(r2);
      float visible = (1.0 - smoothstep(0.12, 0.55, pixel * c.z)) * polar;
      float spin = sign(c.w);
      float roll = (1.0 - smoothstep(0.0, 2.0, r)) * spin * uVortexStrength;
      float angle = 8.5 * roll;
      vec2 bent = e * cos(angle) + vec2(-e.y, e.x) * sin(angle);

      // Пара меньших вихрей подхватывает поток на концах главного.
      if (i == 0) {
        vec2 satellite = vec2(1.28, 0.42) * (e.x < 0.0 ? -1.0 : 1.0);
        vec2 local = e - satellite;
        float turn = spin * uVortexStrength * 8.0 * (1.0 - smoothstep(0.0, 0.48, length(local)));
        bent += local * (cos(turn) - 1.0) - vec2(-local.y, local.x) * sin(turn);
      }
      // Сдвиг входит в домен экранных производных ниже. Вес по pixel
      // применяем только к видимости рукавов и глаза.
      shift += (bent - e) * polar / axes;

      // Два рукава. Вычисляем cos(2 * угол) по направлению, без разрыва
      // вдоль меридиана и без atan(0,0) в центре.
      float phase = spin * (2.0 * uWeatherPhase + r * 2.3);
      float x = dot(bent, vec2(cos(phase), sin(phase)));
      float spiral = clamp(x * x / max(r2, 1e-5), 0.0, 1.0);
      float eye = 1.0 - smoothstep(0.05, 0.3, r);
      float arms = (1.0 - eye) * (1.0 - smoothstep(0.36, 1.6, r));
      arms *= 0.58 + 0.39 * spiral + 0.13 * x;
      cyclone = max(cyclone, visible * vec2(arms, eye));
    }

    return shift;
  }

  /**
   * Насколько глубоко видно сквозь прогалину: 1 — палуба разошлась полностью,
   * 0 — сомкнута. Берёт плотность ДО порога: после порога значение почти
   * двоичное, и градиента в нём уже нет.
   */
  float bdDepth(float density, float threshold) {
    // Нижняя восьмая часть диапазона плотности соответствует открытому ядру.
    // При нулевом пороге границы smoothstep совпали бы.
    float openFraction = threshold > 0.0 ? 1.0 - smoothstep(0.125 * threshold, threshold, density) : 0.0;
    return openFraction * mix(openFraction, 1.0, 0.5);
  }

  vec3 bdCloudLayer(float density, float height, float gapThreshold, float w) {
    float relief = mix(BD_DECK_RELIEF_LOW, BD_DECK_RELIEF_HIGH, density);
    float tau = smoothstep(gapThreshold - w, gapThreshold + w, density) * relief;
    // Остаточная дымка смягчает просветы при взгляде по касательной.
    // При нулевой плотности сохраняется полностью прозрачное окно.
    tau += 0.28 * density * max(1.0 - tau, 0.0);
    float depth = bdDepth(density, gapThreshold);

    return vec3(tau, height, depth);
  }

  float bdPolarWeight(float y) {
    return 1.0 - smoothstep(0.75, 0.95, abs(y)) * uPolarChaos;
  }

  // Один проход даёт плотность, высоту, ширину края и покрытие верхнего слоя.
  vec4 bdField(vec3 dir, vec3 upperDir, out float meanShift) {
    vec3 air = bdAir(dir);
    float pixel = starDomainPerPixel(dir);
    vec2 cyclone;
    vec2 shift = bdVortices(air, pixel, cyclone);
    vec3 flow = bdRotate(air, shift.x);
    flow.y += shift.y;
    vec3 offset = bdOffset();

    // Независимые области восходящего и нисходящего потока меняют толщину
    // облаков на всей ширине пояса. Соседние струи огибают плотные острова.
    float region = snoise(flow * vec3(1.55, 1.75, 1.55) + offset + 13.0);
    float warp = snoise(flow * vec3(2.15, 3.1, 2.15) + offset + 37.0);
    float polar = bdPolarWeight(dir.y);
    float lat = flow.y + uBandWarp * (0.48 * region + 0.42 * warp) * (1.0 - dir.y * dir.y);
    float shear = sin(lat * PI * uBandCount) * uZonalShear * (0.9 + 0.25 * sin(uWeatherPhase));
    vec3 swept = bdRotate(flow, shear);
    vec3 p = swept * vec3(2.4, 6.0, 2.4) + offset;
    float footprint = starDomainPerPixel(p);
    float coarse = bdFbm(p, 6, 0.85, footprint);
    // Мелкая облачность сносится ветром, сохраняя детали в растянутых рукавах.
    vec3 wisps = bdRotate(air, 0.17 * shear) * vec3(5.5, 10.0, 5.5) + offset;
    float fine = bdFbm(wisps * BD_FINE_SCALE + 23.0, BD_FINE_OCTAVES, 0.7,
                       starDomainPerPixel(wisps) * BD_FINE_SCALE);
    float noise = 1.45 * coarse + fine * uFineDetail;
    float chaos = clamp(0.7 + 0.38 * region, 0.4, 1.0);
    float phase = lat * PI * uBandCount + noise * uTurbulence * chaos;
    float bands = 0.5 + 0.5 * sin(phase);

    // У раздвоения струи вторая волна раскрывается плавно и снова
    // сливается с основной. Полярное затухание одинаково для обеих.
    // Крупные разрывы видны дольше отдельных волокон. Если погасить их
    // раньше, излучение в центре просвета перестанет давать вклад в bloom.
    float breakup = uBreakup * (1.0 - smoothstep(0.075, 0.17, pixel));
    float fork = smoothstep(0.08, 0.8, warp - region * 0.35);
    float branch = 0.5 + 0.5 * sin(phase + 2.8 * fork);
    bands = mix(bands, min(bands, branch), breakup * fork);
    float density = mix(0.5 + 0.5 * noise, bands, (1.0 - BD_BAND_NOISE_MIX) * polar);
    density += fine * uFineDetail * 0.85;
    float weather = 0.34 * region + 0.12 * warp;
    density += breakup * (weather + 0.045);
    // Даже с потерей отдельных поясов полушария отличаются облачностью.
    // На большой дистанции сохраняем низкочастотную часть этого сдвига.
    meanShift = uBreakup * (0.6 * weather + 0.012);

    // Просветы в стенке вихря оставляют в центре более холодный глаз.
    float cover = bdVeil(upperDir);
    float arm = cyclone.x * uStormDepth * (1.1 + 0.75 * fine - 0.24 * cover);
    density = mix(density, 0.1 + 0.14 * noise + 0.18 * fine, min(1.0, arm * 1.6));
    density = clamp(density + cyclone.y * uStormDepth, 0.0, 1.0);

    // У отфильтрованного шума уже есть экранные производные. Для ширины
    // перехода берём только наклон широтной волны.
    float slope = 0.5 * (1.0 - BD_BAND_NOISE_MIX) * PI * uBandCount * polar;
    float pixelWidth = 0.5 * slope * fwidth(lat) * abs(cos(phase));
    float w = length(vec2(pixelWidth, uDeckSoftness + BD_GAP_MIN_WIDTH));

    float top = bdFbm(p * 2.3 + 11.0, 4, 0.7, footprint * 2.3);
    float height = clamp(0.5 + BD_HEIGHT_CONTRAST * (top * 0.6 + fine * 0.4) + 0.2 * region, 0.0, 1.0);

    return vec4(density, height, w, cover);
  }

  // Эффективная оптическая толща палубы. mu — косинус (нормаль сферы, луч на
  // камеру): у кромки луч идёт по касательной и набирает больше вещества,
  // поэтому палуба к лимбу темнеет сама.
  //
  // Ловушка: у прогалины tau равен НУЛЮ, и ноль, делённый на mu, остаётся
  // нулём при любом угле — ей потемнение даёт отдельный член в bdShade.
  // Отсечка mu снизу даёт на самом лимбе чистый цвет палубы, а не NaN.
  float bdTauEff(float tau, float mu, float opticalDepth) {
    return tau * opticalDepth / max(mu, 1e-3);
  }

  // Пропускание палубы. Непрерывно и края не имеет — в отличие от порогового
  // smoothstep, который под HDR-контрастом работает усилителем субпиксельного
  // шума.
  float bdTransmit(float tauEff) {
    return exp(-tauEff);
  }

  // Композиция слоёв. Множитель (1 - transmit) у палубы — не подгонка, а закон
  // Кирхгофа: излучательная способность слоя равна единице минус пропускание.
  // tau -> 0 оставляет чистое нутро, tau -> бесконечность — чистую палубу.
  vec3 bdCompose(vec3 cloud, vec3 hot, float transmit) {
    return cloud * (1.0 - transmit) + hot * transmit;
  }

  // При t = 100 * фаза синусы совершают ровно 11, 7 и 19 циклов.
  float bdBreath(vec3 dir, float t, float amplitude) {
    float s = sin(dot(dir, vec3(0.71, 0.43, 0.55)) * 3.0 + t * 0.11)
            + sin(dot(dir, vec3(-0.36, 0.82, 0.44)) * 5.0 - t * 0.07)
            + sin(dot(dir, vec3(0.52, -0.29, 0.8)) * 8.0 + t * 0.19);

    return 1.0 + amplitude * s / 3.0;
  }

  /** Яркость мелкой прорехи как доля от глубокой: ноль сделал бы её чёрной дырой */
  #define BD_GAP_GLOW_FLOOR 0.29

  #define BD_HDR_CEILING 64.0

  // field.r — оптическая толща, g — высота верхушки, b — глубина просвета.
  vec3 bdLayerRadiance(vec3 field, float mu, float glow, float incident) {
    float transmit = bdTransmit(bdTauEff(field.r, mu, uOpticalDepth));
    // В оптически плотном облаке просвет уже закрыт и дальнейший рост
    // tau не меняет цвет. У лимба видны более высокие, холодные слои.
    vec3 cloudLit = mix(uColorCloud, uColorCloudHigh, field.g) * mix(0.32, 1.0, mu);
    vec3 hotLit = mix(uColorHot, uColorHotDeep, field.z) * glow * mix(BD_GAP_GLOW_FLOOR, 1.0, field.z);

    vec3 emission = bdCompose(cloudLit, hotLit, transmit);
    if (incident <= 0.0) return emission;

    // У отражённого света два пути через облака. В просветах виден
    // более тёмный газ, а высокие плотные облака отражают больше света.
    float window = transmit * bdTransmit(bdTauEff(field.r, incident, uOpticalDepth));
    vec3 gas = uGapAlbedo * mix(1.0, 0.52, field.z);
    float height = clamp(0.7 * field.g + 0.3 * field.r, 0.0, 1.0);
    vec3 cloud = uCloudAlbedo * mix(0.24, 1.0, height);
    return emission + uIrradiance * incident * mix(cloud, gas, window);
  }

  // Две выборки по плотности воспроизводят среднее и разброс скрытых
  // деталей. Шум повторно не вычисляется. Вблизи достаточно одной выборки.
  vec3 bdFilteredLayer(vec3 field, float spread, float mu, float glow, float incident) {
    vec3 thin = bdCloudLayer(max(0.0, field.x - spread), field.y, uGapThreshold, field.z);
    vec3 light = bdLayerRadiance(thin, mu, glow, incident);
    if (spread <= 0.0) return light;
    vec3 thick = bdCloudLayer(min(1.0, field.x + spread), field.y, uGapThreshold, field.z);
    return 0.5 * (light + bdLayerRadiance(thick, mu, glow, incident));
  }

  // Одинаковая фотометрия для сферы и импостора. У открытой прогалины
  // tau = 0, поэтому её потемнение к лимбу задаётся отдельно.
  vec3 bdShade(vec4 field, float meanShift, float mu, vec3 dir) {
    float incident = max(0.0, dot(dir, uLightDirection));
    float limb = 1.0 - uLimbDarkening * (1.0 - mu);
    float glow = uGapGlow * limb * bdBreath(dir, uWeatherPhase * 100.0, uBreathAmplitude);
    float pixel = min(length(dFdx(dir)), length(dFdy(dir)));
    // Оценка среднеквадратичного отклонения плотности для крупных и
    // мелких облаков. По мере разрешения волокон их заменяет само поле.
    float sigma = min(0.15, 0.03 + abs(uFineDetail) * 0.14);
    float spread = sigma * smoothstep(0.005, 0.04, pixel);

    // От 2.5 до 1.6 пикселя на пояс переходим к среднему излучению за
    // период. Усреднение толщи до exp(-tau) поглощало узкие просветы.
    // Меньшая производная ограничивает размытие вблизи лимба.
    float unresolved = smoothstep(0.4, 0.625, pixel * uBandCount);
    vec3 color = vec3(0.0);
    if (unresolved < 1.0) color = bdFilteredLayer(field.xyz, spread, mu, glow, incident);
    if (unresolved > 0.0) {
      // Четыре середины равных интервалов фазы на монотонной половине
      // волны, cos((i + 0.5) * PI / 4). Без повторных выборок шума.
      const vec4 wave = vec4(0.9238795, 0.3826834, -0.3826834, -0.9238795);
      float polar = bdPolarWeight(dir.y);
      float amplitude = 0.5 * (1.0 - BD_BAND_NOISE_MIX) * polar;
      vec3 average = vec3(0.0);
      for (int i = 0; i < 4; i++) {
        float density = clamp(0.5 + meanShift + amplitude * wave[i], 0.0, 1.0);
        vec3 layer = vec3(density, 0.5, uDeckSoftness + BD_GAP_MIN_WIDTH);
        average += bdFilteredLayer(layer, min(0.17, sigma + 0.035 * uBreakup), mu, glow, incident);
      }
      color = mix(color, average * 0.25, unresolved);
    }

    // Верхний слой получает рассеянное излучение снизу. В просветах его
    // окрашивает горячий слой, на касательных лучах растёт путь в дымке.
    float cover = mix(field.w, 0.5, unresolved);
    float haze = uHaze * (0.035 + 0.24 * cover) / max(mu, 0.12);
    vec3 bounce = uColorHot * glow * mix(0.08, 0.012, mix(field.x, 0.5, unresolved));
    vec3 source = uColorCloudHigh * vec3(0.85, 0.9, 1.6) + bounce;
    // На горизонте видимый слой переходит в ту же дымку, что и за диском.
    source = mix(bdHazeColor(uColorHot), source, smoothstep(0.0, 0.18, mu));
    source += uHazeAlbedo * uIrradiance * incident;
    color = mix(source, color, exp(-haze));
    return min(color, vec3(BD_HDR_CEILING));
  }
`
