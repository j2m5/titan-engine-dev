/** Отражённый свет планеты. Общий для сферы, рельефа, валунов и водной оболочки. */
export const planetshineFunctions = /* glsl */ `
  uniform vec4 uPlanetshineSource;
  uniform vec3 uPlanetshineLight;
  uniform float uPlanetshineExposure;

  vec3 planetshine(vec3 localUp, vec3 up, vec3 face, float sunlight) {
    if (uPlanetshineSource.w <= 0.0 || sunlight >= 0.32) return vec3(0.0);

    // Начала координат патчей разные. Восстанавливаем точку на датуме,
    // чтобы направление не зависело от LOD и точности мировых координат.
    vec3 point = localUp * uBodyRadiusUnits;
    #ifdef USE_BODY_FIGURE
      point *= uBodyAxes;
    #endif
    vec3 offset = uPlanetshineSource.xyz - point;
    float distanceToPlanet = max(length(offset), uPlanetshineSource.w);
    float width = uPlanetshineSource.w / distanceToPlanet;
    vec3 ray = offset / distanceToPlanet;
    #ifdef USE_BODY_FIGURE
      ray *= uBodyAxes;
    #endif
    vec3 direction = normalize(normalMatrix * ray);
    float elevation = dot(up, direction);
    if (elevation <= -width) return vec3(0.0);

    // Сглаженный положительный косинус по угловому радиусу диска.
    // Видимость над горизонтом ограничивает даже обращённые к планете склоны.
    float incidence = dot(face, direction);
    float rim = max(width - abs(incidence), 0.0);
    float diffuse = max(incidence, 0.0) + rim * rim / (4.0 * width);
    diffuse *= smoothstep(-width, 0.0, elevation);
    #ifdef PLANETSHINE_TERRAIN_HORIZON
      if (diffuse > 0.0) diffuse *= planetHorizon(localUp, ray, elevation, width);
    #endif

    vec3 light = uPlanetshineLight;
    #ifdef USE_REGOLITH
      // Тот же характер рассеяния, что на солнечной стороне. У широкого
      // источника нет точечного оппозиционного всплеска и резкого блика на лимбе.
      float muV = max(0.0, dot(up, normalize(vViewPosition)));
      float scatter = 2.0 / max(0.62, muV + diffuse + 0.25 * width);
      diffuse *= mix(1.0, scatter, uRegolithMix);
    #endif
    #ifdef USE_SUN_TINT
      float altitude = max(0.0, elevation + 0.4 * width);
      light *= mix(vec3(1.0), sunTint(min(altitude, 1.0)), uSunTintStrength);
    #endif
    return light * (uPlanetshineExposure * diffuse * (1.0 - smoothstep(0.0, 0.32, sunlight)));
  }
`

/** Только для патчей с картой высот. */
export const planetshineHorizon = /* glsl */ `
  #ifdef USE_PLANETSHINE
    #define PLANETSHINE_TERRAIN_HORIZON
    // Угол местного горизонта вдоль азимута планеты. Уже есть карта
    // для солнечной тени. Для широкого диска достаточно редких отсчётов.
    float planetHorizon(vec3 up, vec3 ray, float elevation, float width) {
      float weight = uTerrainShadowStrength * (1.0 - smoothstep(0.35, 0.65, elevation - width));
      if (weight <= 0.0 || uShadowTexelAngle <= 0.0) return 1.0;
      vec3 tangent = ray - up * dot(ray, up);
      tangent /= max(length(tangent), 1e-6);
      float h = terrainShadowHeight(up);
      float bias = uShadowTexelAngle * uBodyRadiusUnits * TERRAIN_SHADOW_BIAS_SLOPE;
      float slope = 0.0;
      float stepAngle = 1.25 * uShadowTexelAngle;
      for (int i = 0; i < 7; ++i) {
        float distanceAlong = stepAngle * uBodyRadiusUnits;
        if (distanceAlong > uShadowMaxDistUnits) break;
        vec3 sampleDir = normalize(up + stepAngle * tangent);
        float rise = terrainShadowHeight(sampleDir) - h - bias;
        // Локальный уклон за вычетом кривизны сферы.
        slope = max(slope, rise / distanceAlong - 0.5 * stepAngle);
        stepAngle *= 1.75;
      }
      float blocker = slope * inversesqrt(1.0 + slope * slope);
      float penumbra = max(width, 0.018);
      // Геометрический горизонт уже учтён. Закрываем только часть
      // оставшегося диска, которую действительно заслоняет гребень.
      float sky = smoothstep(-penumbra, penumbra, elevation);
      float visible = smoothstep(-penumbra, penumbra, elevation - blocker);
      return mix(1.0, visible / max(sky, 1e-5), weight);
    }
  #endif
`
