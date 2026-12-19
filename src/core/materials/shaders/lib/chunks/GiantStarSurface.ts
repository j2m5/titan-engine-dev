/**
 * Фотосфера для обоих LOD. Зависимости: noiseFunctions, starSurface,
 * planckLimb, giantStarConvection. Производные считаются в шаблонах ДО
 * ветвления. CPU-зеркало композиции — tests/giantStar/giantStarSurfaceMirror.ts.
 */
export const giantStarSurface = `
  // Завихрения идут вдоль поверхности, сдвиг задаётся в единицах
  // очередной октавы. Горячие ячейки разбиты тёмными прожилками,
  // в прохладных впадинах выделяются отдельные светлые гранулы.
  float gsGranules(vec3 domain, float domainPerPixel, vec3 offset, float time, vec3 flow, float lift) {
    vec3 radial = normalize(domain);
    float frequency = 2.4;
    float amplitude = 0.23;
    float sum = 0.0;
    float fold = mix(1.02, -0.36, lift);
    vec3 drift = time * vec3(0.58, -0.37, 0.26);

    for (int i = 0; i < 12; ++i) {
      float weight = starGranulationFade(domainPerPixel * frequency);
      if (weight <= 0.0) break;

      vec4 eddy = snoiseGrad(domain * frequency + offset + flow + drift);
      // Между светлыми зёрнами — узкие холодные струи.
      float lane = 1.0 - smoothstep(0.0, 0.17, abs(eddy.x));
      sum += weight * amplitude * (0.83 * eddy.x + fold * (abs(eddy.x) - 0.30) - 0.43 * (lane - 0.16));

      flow = cross(radial, eddy.yzw) * mix(0.076, 0.046, lift);
      offset = offset.zxy + 5.3;
      drift = drift.yzx * -1.12;
      frequency *= 2.53;
      amplitude = max(0.111, amplitude * 0.74);
    }
    return sum;
  }

  // Поле температуры, 0 — холодный стоп палитры, 0.5 — база, 1 — горячий.
  float gsCellT(vec3 domain, float domainPerPixel, float seed, float time) {
    float flowFade = starGranulationFade(domainPerPixel * 0.46);
    if (flowFade <= 0.0) return 0.5;

    vec3 offset = gsSeedOffset(seed);
    vec4 flow = gsConvection(domain, offset, time);
    float delta = flowFade * (0.59 * flow.x - 0.066);
    float cellFade = starGranulationFade(domainPerPixel * 1.25);
    if (cellFade > 0.0) {
      vec3 p = domain * 0.82 + offset.zxy + flow.yzw;
      vec4 cell = snoiseGrad(p + time * vec3(0.19, 0.36, -0.26));
      vec2 borders = cellular3d(p + 0.103 * cell.zwy);
      float downflow = 1.0 - smoothstep(0.0, 0.14, borders.y - borders.x);
      float lanes = starGranulationFade(domainPerPixel * 4.0);
      delta += cellFade * (0.275 * cell.x - 0.145 * lanes * (downflow - 0.25) - 0.05);
      vec3 shear = 0.08 * cross(normalize(domain), cell.yzw);
      float lift = smoothstep(-0.15, 0.23, delta);
      delta += gsGranules(domain, domainPerPixel, offset, time, shear, lift);
    }

    // Мягкое плечо вместо плоских пятен на обоих концах палитры.
    float d2 = delta * delta;
    return 0.5 + delta * inversesqrt(sqrt(1.0 + 16.0 * d2 * d2));
  }

  // Отношение яркостей при локальной и базовой температуре, на той
  // же длине волны 550 нм, что и visibleBandRadianceRatio на CPU.
  float gsEnergy(float t, float x, float relativeSpread) {
    float ratio = 1.0 + (2.0 * t - 1.0) * relativeSpread;
    return (exp(x) - 1.0) / max(exp(x / max(ratio, 1e-6)) - 1.0, 1e-6);
  }

  // Локальная компенсация обесцвечивания после тонмаппинга. Только
  // для холодных гигантов. Без разброса температур сохраняется база.
  vec3 gsDisplayColor(vec3 color, float t, vec3 cellEnergy, vec3 planckX) {
    float warmth = smoothstep(4.6, 6.8, planckX.x);
    float contrast = smoothstep(0.0, 2.0, cellEnergy.z - cellEnergy.x);
    float heat = smoothstep(0.10, 0.88, t);
    vec3 band = color * color;
    band.g *= mix(color.g, 1.54, heat);
    band.b *= mix(color.b, 0.68, heat * heat);
    vec3 tinted = color * mix(vec3(1.0), band, warmth * contrast);
    // Вдали от звезды горячие участки усредняются. Сохраняем яркость
    // каждого стопа палитры, иначе даже центр уходит ниже порога bloom.
    return tinted * (luminance(color) / max(luminance(tinted), 1e-6));
  }

  vec3 gsCompose(
    float t, float mu,
    vec3 cool, vec3 base, vec3 hot, vec3 cellEnergy,
    vec3 planckX, float relativeSpread, float intensity, float exposure
  ) {
    vec3 color = starGranuleColor(t, cool, base, hot);
    float energy = gsEnergy(t, planckX.y, relativeSpread) * intensity;

    vec3 emission = gsDisplayColor(color, t, cellEnergy, planckX) * energy;
    return gsExpose(emission * planckLimb(mu, planckX), exposure);
  }

  // Единственная точка композиции тела: оба LOD зовут её одним списком аргументов.
  // domainPerPixel — starDomainPerPixel(domain), посчитанный ДО ветвления
  vec3 giantStarShade(
    vec3 domain, float domainPerPixel, float seed, float time, float mu,
    vec3 cool, vec3 base, vec3 hot, vec3 cellEnergy,
    vec3 planckX, float relativeSpread, float intensity, float exposure
  ) {
    float t = cellEnergy.z > cellEnergy.x ? gsCellT(domain, domainPerPixel, seed, time) : 0.5;
    return gsCompose(t, mu, cool, base, hot, cellEnergy, planckX, relativeSpread, intensity, exposure);
  }
`
