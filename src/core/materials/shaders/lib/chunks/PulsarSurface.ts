/** Тепловая карта пульсара в системе магнитной оси. Зависимость — whiteDwarfSurface. */
export const pulsarSurface = `
  // u = 2GM / (Rc²), h = 1 - R / D. D — расстояние от центра до камеры.
  uniform vec3 uPulsarOptics; // (u, h, D/R)
  uniform vec4 uPulsarRay;

  // Угол между направлением на наблюдателя и радиусом точки излучения.
  // Интеграл прямого луча в метрике Шварцшильда обрывается у камеры.
  // Подстановка t² = (1-u) cos²α + (2-3u) sin²α (1-R/r) убирает
  // особенность на касательной. Три узла Гаусса считаем одновременно.
  float pulsarObserverAngle(float sinAlpha, float cosAlpha) {
    float u = uPulsarOptics.x;
    float h = uPulsarOptics.y;
    float a = sqrt(1.0 - u) * cosAlpha;
    float b = sqrt(a * a + (2.0 - 3.0 * u) * sinAlpha * sinAlpha * h);
    float scale = h / max(a + b, 1e-7);
    const vec3 nodes = vec3(0.112701665, 0.5, 0.887298335);
    vec3 t = a + (b - a) * nodes;
    vec3 y = scale * nodes * (a + t);
    vec3 k = sinAlpha * y / max(t, vec3(1e-7));
    vec3 integrand = inversesqrt(1.0 + k * k * ((3.0 - y) * u - 1.0));
    return sinAlpha * scale * dot(integrand, vec3(5.0, 8.0, 5.0)) / 9.0;
  }

  float pulsarPatch(vec2 p, vec2 width) {
    vec2 d = p / width;
    return exp(-dot(d, d));
  }

  // Широкий градиент температуры и локальный нагрев у полюсов.
  // Южная область смещена и слабее северной, без шва на экваторе.
  float pulsarHeat(vec3 p) {
    float north = smoothstep(-0.4, 0.4, p.z);
    // Диполь с небольшой квадрупольной составляющей.
    float field = p.z + 0.49 * p.x * p.y - 0.18 * (p.x * p.x - p.y * p.y) + 0.08 * p.x;
    float belt = field * field / (0.52 + field * field);
    // Стереографическая проекция от своего полюса у каждой области.
    vec2 uv = (2.0 / (1.0 + abs(p.z))) * p.xy + (1.0 - north) * vec2(-0.12, 0.065);
    float halo, core, spur;
    #ifdef PULSAR_CRESCENT
      uv = mat2(0.8, 0.6, -0.6, 0.8) * uv;
      uv.y += mix(-1.5, 1.36, north) * uv.x * uv.x;
      halo = pulsarPatch(uv, vec2(0.4, 0.155));
      uv.y += 0.04 + 0.04 * uv.x;
      core = pulsarPatch(uv + vec2(0.061, 0.0), vec2(0.273, 0.045));
      spur = pulsarPatch(uv + vec2(-0.16, 0.031), vec2(0.081, 0.049));
    #else
      uv.y += 0.34 * uv.x + 0.69 * uv.x * uv.x;
      halo = pulsarPatch(uv, vec2(0.418, 0.299));
      core = pulsarPatch(uv, vec2(0.134, 0.077));
      spur = pulsarPatch(uv + vec2(0.168, 0.046), vec2(0.058, 0.036));
    #endif
    float pole = mix(0.83, 1.0, north) * (0.205 * halo + 0.65 * core + 0.48 * spur);
    return clamp(0.225 * belt + pole * smoothstep(0.15, 0.6, abs(p.z)), 0.0, 1.0);
  }

  vec3 pulsarSample(vec3 eye, vec3 impact, vec3 base) {
    float sinAlpha = min(1.0, length(impact));
    float mu = sqrt(max(0.0, 1.0 - sinAlpha * sinAlpha));
    float psi = pulsarObserverAngle(sinAlpha, mu);
    vec3 side = cross(eye, impact) / max(sinAlpha, 1e-7);
    vec3 p = cos(psi) * eye + sin(psi) * side;
    float heat = pulsarHeat(p);

    // Сохраняем холодный оттенок поверхности и почти белые ядра пятен.
    vec3 tint = mix(base, vec3(1.0), 0.082 + 0.918 * heat);
    float limb = mix(0.45, 1.0, mu) + 0.53 * (1.0 - mu) * heat;
    // Слабое усиление излучения под скользящими углами.
    float fan = 1.0 - smoothstep(0.0, 0.39, mu);
    float power = mix(limb * (0.38 + 0.62 * heat), 1.0, 0.49 * fan);
    return power * tint;
  }

  vec3 pulsarRadiance(vec3 base, float intensity) {
    // Аналитический луч через центр пикселя. У маленького диска интерполяция
    // на субпиксельных гранях могла разорвать узкую дугу у края.
    vec3 ray = normalize(vec3((uPulsarRay.xy - gl_FragCoord.xy) * uPulsarRay.zw, 1.0));
    vec3 eye = vMagneticEye;
    vec3 impact = cross(eye, ray * vMagneticBasis) * uPulsarOptics.z;
    vec3 dx = dFdx(impact), dy = dFdy(impact);
    // В проекции у лимба узкая дуга сжимается до доли пикселя.
    float mu = sqrt(max(0.0, 1.0 - dot(impact, impact)));
    float pixel = max(length(dx), length(dy)) / max(mu, 0.05);
    float radius = 0.28 * smoothstep(0.006, 0.025, pixel);
    vec3 light;
    if (radius > 0.0) {
      vec3 a = radius * (dx + dy);
      vec3 b = radius * (dx - dy);
      light = 0.25 * (
        pulsarSample(eye, impact - a, base) + pulsarSample(eye, impact + a, base) +
        pulsarSample(eye, impact - b, base) + pulsarSample(eye, impact + b, base)
      );
    } else {
      light = pulsarSample(eye, impact, base);
    }
    return min(intensity, WD_HDR_CEILING) * light;
  }
`
