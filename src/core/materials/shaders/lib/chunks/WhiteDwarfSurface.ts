/** Выход в линейный HDR. Зависимость planckLimb подключает материал. */
export const whiteDwarfSurface = `
  #define WD_HDR_CEILING 32.0

  #ifdef WD_PHOTOSPHERE
    // xy — центр в пикселях, z — обратный радиус, w — доля разрешённого диска.
    uniform vec4 uDisc;
    uniform float uScaleHeight;

    // Оптическая толщина вдоль касательной быстро растёт вглубь звезды.
    // Считаем глубину от видимой границы по прицельному параметру луча.
    float wdLimbOpacity(vec3 normal, vec3 view) {
      float b = dot(normal, view);
      float depth = 0.5 * (1.0 - dot(normal, normal) + b * b);
      float pixel = max(fwidth(depth), 1e-7);
      float height = clamp(uScaleHeight, 1e-7, 0.001);
      float resolved = smoothstep(0.15, 0.55, height / pixel);
      if (resolved == 0.0 || depth >= 5.0 * height) return 1.0;

      float tau = 0.15 * exp(max(depth, 0.0) / height);
      return 1.0 - resolved * exp(-tau);
    }
  #endif

  // Ширина края в экранных пикселях одинакова у точки и маленького диска.
  float wdCoverage(float r) {
    return 1.0 - smoothstep(1.0 - max(fwidth(r) * 1.5, 0.00001), 1.0, r);
  }

  vec3 wdShade(float mu, vec3 baseColor, vec3 planckX, float intensity, float exposure) {
    vec3 limb = planckLimb(mu, planckX);
    // Дальняя точка и пульсары сохраняют прежнюю калибровку свечения.
    vec3 point = min(baseColor * intensity * limb, vec3(WD_HDR_CEILING));

    #ifdef WD_PHOTOSPHERE
      // Единый предел для пиковой интенсивности до окраски и потемнения края.
      // Поканальный клип после лимба стирал цвет и весь градиент горячих дисков.
      // Радианс задан на 550 нм, а базовый цвет нормирован по максимуму RGB.
      float radiance = intensity / max(baseColor.g, 0.5);
      float x = radiance / WD_HDR_CEILING;
      float peak = radiance * inversesqrt(1.0 + x * x);

      // Мягкое обесцвечивание самых светлых участков. В глубине диска
      // температура выше, у края остаётся спектральный расчёт limb.
      float heat = 1.0 - smoothstep(0.17, 2.65, planckX.g);
      float white = mix(0.06 + 0.08 * heat, 0.18 + 0.24 * heat, mu * mu);
      vec3 tint = mix(baseColor, vec3(1.0), white);
      // Компенсация сжатия контраста в светах при выводе через AgX.
      vec3 disc = peak * tint * limb * mix(0.54, 1.0, mu);
      return mix(point, disc, uDisc.w) * exposure;
    #else
      return point * exposure;
    #endif
  }
`
