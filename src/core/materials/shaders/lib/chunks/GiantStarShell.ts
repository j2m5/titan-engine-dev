/**
 * Протяжённая атмосфера для обоих LOD. Все длины в радиусах фотосферы.
 * Зависимости: noiseFunctions, starSurface, giantStarConvection.
 * CPU-зеркало гладкого профиля и его нормировка — GiantStar/shellMath.ts.
 */
export const giantStarShell = `
  #define GS_SHELL_STEPS 7
  #define GS_SHELL_SCALE_FRACTION 0.25

  float gsShellDensity(float r, float height) {
    float scale = height * GS_SHELL_SCALE_FRACTION;
    float cut = exp(-height / scale);
    return max(exp(-(r - 1.0) / scale) - cut, 0.0) / (1.0 - cut);
  }

  // Доля спокойного газа и восходящих потоков в пробе.
  // Совпадает с конвекцией фотосферы у основания. Выше потоки
  // отклоняются вбок, расходятся на волокна и остывают.
  vec2 gsGas(vec3 domain, float h, float footprint, vec3 offset, float time, float fade) {
    if (fade <= 0.0) return vec2(1.0, 0.0);

    vec4 flow = gsConvection(domain + h * vec3(0.21, 0.13, -0.22), offset, time);
    float heat = flow.x - 0.28 * h;
    float detail = 0.36 * starGranulationFade(footprint * 2.4);
    const float ribbonWeight = 0.55;
    const float bound = 1.0 + ribbonWeight;
    // Если даже максимальный вихрь не поднимет газ до порога,
    // пропускаем обе мелкие выборки. Граница совпадает с clamp ниже.
    if (detail > 0.0 && heat + bound * detail > 0.07) {
      vec3 p = domain * 1.1 + flow.yzw * (1.0 + 2.4 * h) + offset.zxy;
      vec4 shear = snoiseGrad(p + time * vec3(0.23, -0.5, 0.83) - h * vec3(0.32, -0.63, 1.2));
      float ribbon = snoise(2.73 * p + shear.zwy * 0.115 - h * 2.6 + 0.885 * time);
      heat += detail * clamp(shear.x + ribbonWeight * ribbon, -bound, bound);
    }

    float plume = smoothstep(0.07, 0.64, heat);
    float base = mix(0.79, 0.26, smoothstep(0.0, 0.58, h));
    float jets = plume * (2.25 + 4.3 * h);
    return vec2(mix(1.0, base + jets, fade), fade * jets * (1.0 - h));
  }

  // Луч обрезан камерой и непрозрачной сферой. s идёт от основания
  // перпендикуляра к прямой луча: даже вдали нет вычитания квадратов
  // больших расстояний ни в дискриминанте, ни в радиусе пробы.
  vec4 giantStarShell(
    vec3 origin, vec3 dir, float height, float densityScale, float footprint,
    float cellCount, float seed, float time,
    vec3 coolColor, float coolEnergy, float intensity, float exposure
  ) {
    if (densityScale <= 0.0) return vec4(0.0);

    float b = dot(origin, dir);
    float outer = 1.0 + height;
    vec3 perp = origin - dir * b;
    float p2 = dot(perp, perp);
    float discOuter = outer * outer - p2;

    // При промахе длина хорды равна нулю. Ранний выход для части
    // фрагментов на кромке обнуляет производные у соседей на ANGLE
    // и возвращает мелкий шум даже на дальнем диске.
    float root = sqrt(max(discOuter, 0.0));
    float start = clamp(b, -root, root);
    float end = root;
    float discCore = 1.0 - p2;
    if (discCore > 0.0) {
      float core = -sqrt(max(discCore, 0.0));
      if (core > b) end = core;
    }

    // На коротких и почти радиальных лучах оставляем гладкий профиль.
    // Дорогая структура нужна вдоль края диска и при взгляде сквозь газ.
    float span = (end - start) * sqrt(max(p2, 0.0));
    float fade = starGranulationFade(footprint * 0.75) * smoothstep(0.20, 0.68, span);
    vec3 offset = gsSeedOffset(seed);

    // Сгущаем пробы к плотному газу вблизи s = 0. Замена переменной
    // u = s / sqrt(a² + s²) ограничена |u| <= sqrt(2/3) даже на
    // тонкой оболочке. Шаг по s учитывает ds/du = a / (1 - u²)^(3/2).
    float a2 = 0.5 * max(discOuter, outer * outer - 1.0);
    float a = sqrt(max(a2, 0.0));
    float lo = start * inversesqrt(a2 + start * start);
    float hi = end * inversesqrt(a2 + end * end);
    const float n = float(GS_SHELL_STEPS);
    float ds = a * (hi - lo) / n;

    vec2 column = vec2(0.0);
    for (int i = 0; i < GS_SHELL_STEPS; ++i) {
      // Поправка второго момента равномерной сетки, см. shellMath.ts.
      float q = 0.5 + (float(i) + 0.5 - 0.5 * n) * inversesqrt(n * n - 1.0);
      float u = mix(lo, hi, q);
      float w = inversesqrt(1.0 - u * u);
      float s = a * u * w;
      float r = sqrt(max(p2 + s * s, 0.0));
      vec3 domain = (perp + dir * s) * (cellCount / max(r, 1e-6));
      float h = clamp((r - 1.0) / height, 0.0, 1.0);
      column += (w * w * w) * gsShellDensity(r, height) * gsGas(domain, h, footprint, offset, time, fade);
    }

    float alpha = 1.0 - exp(-column.x * ds * densityScale);
    float uplift = column.y / max(column.x, 1e-6);
    vec3 tint = coolColor * mix(coolColor * coolColor, coolColor, uplift * 0.65);
    vec3 emission = gsExpose(tint * coolEnergy * intensity * (0.97 + 1.81 * uplift), exposure);
    return vec4(emission * alpha, alpha);
  }
`
