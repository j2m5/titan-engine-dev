import { Color, ShaderChunk, Uniform, Vector3, Vector4 } from 'three'
import { celestialVertexGLSL } from '@/core/graphic/effects/atmosphere/refractionShader'
import { discMaterialFunctions } from './DiscMaterial'
import { planetshineFunctions } from './Planetshine'
import { createEclipseUniforms } from '@/core/eclipse/eclipseUniforms'
import { BASIN_HEIGHT_RANGE } from '@/core/terrain/proceduralBasins'

/**
 * Общие куски шаблонов поверхности планет: сфера (SphereSurfaceShaderTemplate)
 * и патчи рельефа (TerrainShaderTemplate). Вставляются строкой (`${…}`), а не
 * через `#include`: prepareSource раскрывает include на один уровень, а чанки
 * ниже сами подключают чанки. Каждый кусок стоит в обоих шаблонах на одном
 * месте — порядок операторов пути не меняется.
 */

/** Дефолты юниформов, общих для обоих шаблонов (объявлены в общем прологе или читаются обоими путями). */
export const planetSurfaceDefaultUniforms = {
  ...createEclipseUniforms(),
  lightPosition: new Uniform(new Vector3()),
  uLightColor: new Uniform(new Color(1, 1, 1)),
  uDiscTone: new Uniform(new Vector4()),
  uDiscResponse: new Uniform(new Vector4()),
  uDiscBands: new Uniform(new Vector3()),
  uDiscStorm: new Uniform(new Vector3()),
  uDiscVortex: new Uniform(new Vector4(0, 0, 0, 0)),
  uZonalFlow: new Uniform(new Vector4(0, 0, 0, 0)),
  diffuseMap: new Uniform(null),
  uDiffuseCorrection: new Uniform(new Vector3()),
  nightMap: new Uniform(null),
  emission: new Uniform(1),
  uNightThreshold: new Uniform(0.06),
  uNightSoftness: new Uniform(0.18),
  // Ламберт: 0 — тинт на всём диффузе, без пола
  uTerrainLambert: new Uniform(0),
  // Пол ламберта на обратных к солнцу склонах дневной стороны (под AgX 0.04 читался углём)
  uTerrainAmbient: new Uniform(0.15),
  // N·L (геометрический) полного пола: ниже пол ∝ солнцу над горизонтом, у терминатора → 0
  uTerrainAmbientSunRef: new Uniform(0.3),
  // Закон реголита (USE_REGOLITH): доля Ломмеля–Зелигера и всплеск
  uRegolithMix: new Uniform(0),
  uOppositionSurge: new Uniform(0.3)
}

/** Varying'и, общие для вершинника и фрагментника обоих путей. */
export const planetSurfaceVaryings = `
    #ifdef USE_BODY_FIGURE
      uniform vec3 uBodyAxes;
    #endif
    varying vec3 vNormal;
    varying vec3 vPosition;
    varying vec3 vViewLightDirection;
    varying vec3 vLocalLightDirection;
    varying vec3 vViewPosition;
    varying vec3 vLocalDir;
    #ifdef USE_DISC_MATERIAL
      varying float vDiscDistance;
    #endif
`

/** Пролог вершинника: точность, чанки three, позиция звезды, varying'и. */
export const planetSurfaceVertexPars = `
    precision highp float;

    ${ShaderChunk['common']}
    ${ShaderChunk['logdepthbuf_pars_vertex']}
    ${celestialVertexGLSL}

    uniform vec3 lightPosition;

    ${planetSurfaceVaryings}
`

/** Вершинник: позиция по morphedPosition и направление на звезду. */
export const planetSurfaceVertexLight = `
      vec4 worldPosition = modelMatrix * vec4(morphedPosition, 1.0);
      vec4 mvPosition = modelViewMatrix * vec4(morphedPosition, 1.0);

      gl_Position = projectionMatrix * apparentPosition(mvPosition);

      vec3 worldLightDirection = normalize(worldPosition.xyz - lightPosition);
      // Транспонирование даёт обратный поворот с покомпонентным
      // масштабом тела. Полное обращение 4×4 на вершину не требуется.
      vec3 localLightDirection = transpose(mat3(modelMatrix)) * worldLightDirection;
      #ifdef USE_BODY_FIGURE
        // Убрать масштаб из обратного поворота. Кольца и затмения живут
        // в ортонормированной системе тела.
        localLightDirection /= uBodyAxes;
      #endif
      vec4 viewLightDirection = viewMatrix * vec4(lightPosition, 1.0);
`

/** Вершинник: varying'и из vertexDir (радиальное направление вершины в системе тела). */
export const planetSurfaceVertexOutputs = `
      vNormal = normalize(normalMatrix * vertexDir);
      // У патчей position — смещение от центра патча (RTC), не от центра тела:
      // тень кольца (USE_RING) на патчах неверна
      vPosition = morphedPosition;
      // Тот же вектор — во фрагментник: UV рельефа и облачного слоя считаются из него
      vLocalDir = vertexDir;
      vViewLightDirection = normalize(viewLightDirection.xyz - mvPosition.xyz);
      vLocalLightDirection = localLightDirection;
      vViewPosition = -mvPosition.xyz;
`

/** Пролог фрагментника: общие юниформы (деталь гиганта и varying'и — следом в шаблоне). */
export const planetSurfaceFragmentPars = `
    precision highp float;

    ${ShaderChunk['common']}
    ${ShaderChunk['logdepthbuf_pars_fragment']}

    uniform sampler2D diffuseMap;
    uniform vec3 uDiffuseCorrection;
    uniform sampler2D nightMap;
    uniform float emission;
    uniform float uNightThreshold;
    uniform float uNightSoftness;
    uniform float uTerrainLambert;
    uniform float uTerrainAmbient;
    uniform float uTerrainAmbientSunRef;
    // Радиус тела в единицах сцены: затмения и домен средней полосы.
    uniform float uBodyRadiusUnits;
    // Доля окклюзии на ПРЯМОМ свете: 0 — AO/полость не гасят солнце (физика),
    // 1 — окклюзия множит и прямой свет
    uniform float uTerrainOcclusionDirect;
    // three не биндит normalMatrix во фрагментник автоматически (только в
    // вершинный пролог) — объявление делает общий юниформ программы видимым.
    uniform mat3 normalMatrix;

    #ifdef USE_BINARY_SUN
      uniform vec3 uPrimaryLight, uSecondaryLight;
      uniform int uSecondaryCount;
      uniform vec3 uSecondaryStar;
      uniform float uSecondaryStarRadius;
      uniform vec4 uSecondaryOccluders[4], uSecondaryUmbra[4];
      float secondaryTerraceShadow = 1.0;
    #endif

    #ifdef USE_LIGHT_TINT
      // Цвет прямого света звезды, linear; амбиент и ночная сторона им не красятся
      uniform vec3 uLightColor;
    #endif

    #ifdef USE_SUN_TINT
      #include <sunTransmittanceUniforms>
    #endif
`

export const planetSurfaceDiffuse = `
      // RepeatWrapping leaves screen derivatives continuous across the shifted meridian.
      vec2 diffuseUv = uv + vec2(uDiffuseCorrection.x, 0.0);
      #if defined(VENUS_CLOUD_TOPS) && defined(SCENE_CLOUD_NEAR)
        // Linear mean of resource 22. Leave terrain relief, AO and shadowing intact.
        vec3 diffuseSample = vec3(0.71247, 0.50645, 0.23394);
      #elif defined(USE_BASIN_RELIEF)
        // The procedural field is sampled on a sphere. Near a pole neighbouring
        // rays span many longitudes but still cover a small patch of terrain.
        // Match the angular footprint used by basinSlope on both meshes.
        vec3 surfaceDir = normalize(vLocalDir);
        float surfacePixel = max(length(dFdx(surfaceDir)), length(dFdy(surfaceDir)));
        float mapWidth = float(textureSize(diffuseMap, 0).x);
        float footprint = max(1.0, surfacePixel * mapWidth / 6.28318530718);
        float surfaceLod = log2(footprint);
        vec3 diffuseSample = textureLod(diffuseMap, diffuseUv, surfaceLod).rgb;
        // Meridians converge. Average across their share of the footprint
        // without coarsening the latitude mip or stretching grain into rays.
        float cosLat = length(surfaceDir.xz);
        if (cosLat < 0.6) {
          float turns = footprint / max(footprint, mapWidth * cosLat);
          vec2 offset = vec2(turns / 3.0, 0.0);
          vec3 sides = textureLod(diffuseMap, diffuseUv - offset, surfaceLod).rgb
                     + textureLod(diffuseMap, diffuseUv + offset, surfaceLod).rgb;
          float weight = 1.0 - smoothstep(0.2, 0.6, cosLat);
          diffuseSample = mix(diffuseSample, (diffuseSample + sides) / 3.0, weight);
        }
      #else
        vec3 diffuseSample = texture2D(diffuseMap, diffuseUv).rgb;
        // Mercury's mosaic contains long black shadows at the poles.
        // Fade towards the regional albedo from 78° to 87° and let the
        // live terrain cast shadows. At the pole use one longitude-independent tone.
        float poleDegrees = 180.0 * min(uv.y, 1.0 - uv.y);
        if (uDiffuseCorrection.z > 0.0 && poleDegrees < 12.0) {
          float cap = 1.0 - smoothstep(3.0, 12.0, poleDegrees);
          float lod = log2(float(textureSize(diffuseMap, 0).x)) - min(2.0, poleDegrees);
          vec3 tone = textureLod(diffuseMap, diffuseUv, max(0.0, lod)).rgb;
          diffuseSample = mix(diffuseSample, tone, cap * uDiffuseCorrection.z);
        }
        if (uDiffuseCorrection.y > 0.0) {
          // Lift only local dark outliers on the two artistic mosaics.
          // Keep the broad regional colours and fade at orbital pixel sizes.
          float size = float(textureSize(diffuseMap, 0).x);
          float detail = 1.0 - smoothstep(0.001, 0.004, max(length(dFdx(diffuseUv)), length(dFdy(diffuseUv))));
          vec3 surround = textureLod(diffuseMap, diffuseUv, max(0.0, log2(size / 256.0))).rgb;
          const vec3 lum = vec3(0.2126, 0.7152, 0.0722);
          float dark = 1.0 - dot(diffuseSample, lum) / max(dot(surround, lum), 0.001);
          diffuseSample = mix(diffuseSample, surround, uDiffuseCorrection.y * detail * smoothstep(0.0, 0.66, dark));
        }
      #endif
      #ifdef USE_DISC_MATERIAL
        float discWeight = smoothstep(1.13, 2.15, vDiscDistance / max(uBodyRadiusUnits, 1e-9));
        vec3 discDir = normalize(vLocalDir);
        float discPixel = max(length(dFdx(discDir)), length(dFdy(discDir)));
        diffuseSample = discAlbedo(diffuseSample, diffuseUv, discPixel, discWeight);
      #endif
`

/** Функции фрагментника: тинт солнца, облачный слой, закон реголита. */
export const planetSurfaceFragmentFunctions = `
    #if defined(USE_BASIN_RELIEF) && !defined(USE_TERRAIN_BOULDER)
      // Linear alpha stores height / radius. Use a constant angular stencil
      // in both directions. The texel footprint, not longitude, sets its mip.
      vec2 basinGradient(vec2 uv, float spacing, float lod, float cosLat) {
        vec2 du = vec2(spacing / (6.28318530718 * cosLat), 0.0);
        vec2 dv = vec2(0.0, spacing / 3.14159265359);
        float u = textureLod(diffuseMap, uv + du, lod).a - textureLod(diffuseMap, uv - du, lod).a;
        float v = textureLod(diffuseMap, uv + dv, lod).a - textureLod(diffuseMap, uv - dv, lod).a;
        float fade = smoothstep(spacing, 4.0 * spacing, cosLat);
        return vec2(u, v) * (fade / spacing);
      }

      vec3 basinSlope(vec3 up, vec2 uv, float weight) {
        float pixel = max(length(dFdx(up)), length(dFdy(up)));
        float dx = 6.28318530718 / float(textureSize(diffuseMap, 0).x);
        float spacing = max(dx * 0.61, pixel * 0.53);
        vec3 east = vec3(up.z, 0.0, -up.x);
        float cosLat = length(east);
        if (weight <= 0.0 || cosLat <= spacing) return vec3(0.0);
        east /= cosLat;
        float lod = log2(max(1.0, pixel * 0.78 / dx));
        vec2 g = basinGradient(uv, spacing, lod, cosLat);
        // The large, shallow walls need a broader stencil. Match their
        // angular radius even as the texture switches between 1K and 4K.
        float wide = 0.0075;
        float resolved = 1.0 - smoothstep(wide, 2.0 * wide, pixel);
        if (resolved > 0.0) {
          float mip = log2(max(1.0, max(0.78 * pixel, 1.25 * wide) / dx));
          g += 1.65 * resolved * basinGradient(uv, max(spacing, wide), mip, cosLat);
        }
        return (g.x * east + g.y * cross(up, east)) * (${BASIN_HEIGHT_RANGE} * 0.5 * weight * 2.75);
      }
    #endif

    #ifdef USE_SUN_TINT
      #include <sunTransmittanceFunctions>
    #endif


    // Закон реголита безатмосферных тел (Lommel–Seeliger + оппозиционный всплеск) — функция чанка AsteroidBrdf
    #ifdef USE_REGOLITH
      uniform float uRegolithMix;
      uniform float uOppositionSurge;
      #include <asteroidBrdfFunctions>
    #endif

    // Затмения: доля видимого диска звезды при перекрытии телами-соседями (чанк Eclipse); без тел — 1
    #include <eclipseFunctions>
    #include <eclipseHostFunctions>
    #ifdef USE_PLANETSHINE
      ${planetshineFunctions}
    #endif
    ${discMaterialFunctions}
`

/** Тень кольца; щели лунок (ringGapMask) — до функций тени, они её зовут. */
export const planetSurfaceRingShadowPars = `
    #ifdef USE_RING
      #include <ringShadowUniforms>
      #include <ringGapUniforms>
      #include <ringGapFunctions>
      #include <ringShadowFunctions>
    #endif
`

/** Начало main фрагментника: множители, которые наполняет ветка пути. */
export const planetSurfaceFragmentPrologue = `
      ${ShaderChunk['logdepthbuf_fragment']}
      vec3 normal = normalize(vNormal);
      // albedoMul — ЦВЕТ (fbm полосы, тинт детали, мокрое, деталь гигантов)
      // occlusion — ЗАТЕНЕНИЕ (cavity, AO детали, уступы): амбиент целиком, прямой свет ручкой
      vec3 albedoMul = vec3(1.0);
      float occlusion = 1.0;
`

/** Свет: направления, тинт солнца, амбиент; кончается заготовкой тени облаков. */
export const planetSurfaceLightBegin = `
      // Нормали, цвет пород и полости рассчитаны один раз. Повторяем только
      // освещение. Последняя итерация выводит суммарный свет в planetSurfaceFragmentOutput.
      #ifdef USE_BINARY_SUN
        vec3 combinedLight = vec3(0.0);
        vec3 datum = normalize(vLocalDir) * uBodyRadiusUnits;
        #ifdef USE_BODY_FIGURE
          datum *= uBodyAxes;
        #endif
        int sunCount = uSecondaryStarRadius > 0.0 ? 2 : 1;
        for (int sunIndex = 0; sunIndex < sunCount; ++sunIndex) {
          bool companion = sunIndex == 1;
          // Первое светило уже в lightPosition. Этот путь работает и при
          // предварительной отрисовке до того, как будут известны обе орбиты.
          vec3 localSun = companion ? normalize(uSecondaryStar - datum) : -normalize(vLocalLightDirection);
          #ifdef USE_BODY_FIGURE
            vec3 lightDirection = normalize(normalMatrix * (localSun * uBodyAxes));
          #else
            vec3 lightDirection = normalize(normalMatrix * localSun);
          #endif
      #else
        vec3 lightDirection = normalize(vViewLightDirection);
      #endif
      float NdotLraw = dot(normal, lightDirection);
      // Направление на камеру (view-space) — вход закона реголита и бликов
      vec3 viewDir = normalize(vViewPosition);
      // Угол солнца над геометрическим горизонтом (радиальная нормаль сферы) —
      // терминатор и масштаб пола ламберта; рельеф сюда не входит.
      float sunElevation = dot(normalize(vNormal), lightDirection);
      // Косинус солнца по радиальному направлению тела: общий вход амбиента
      // и тинта солнца. vLocalLightDirection направлен ОТ солнца к точке
      // (см. вершинник) — минус даёт +1 в зените.
      #ifdef USE_BINARY_SUN
        float muS = sunElevation;
      #elif defined(USE_BODY_FIGURE)
        float muS = dot(normalize(vLocalDir), -normalize(vLocalLightDirection / uBodyAxes));
      #else
        float muS = dot(normalize(vLocalDir), -normalize(vLocalLightDirection));
      #endif

      // Небо из irradiance-LUT пропускание уже несёт — второй раз его не множить
      vec3 sunTintMix = vec3(1.0);
      #ifdef USE_SUN_TINT
        sunTintMix = mix(vec3(1.0), sunTint(muS), uSunTintStrength);
      #endif

      // Затмение: свет звезды в точке датума с учётом тел-соседей (1 — без затмения)
      #ifdef USE_BINARY_SUN
        vec3 eclipse = companion
          ? eclipseLightAt(datum, uSecondaryCount, uSecondaryOccluders, uSecondaryStar, uSecondaryStarRadius, uSecondaryUmbra)
          : eclipseLight(datum);
      #elif defined(USE_BODY_FIGURE)
        vec3 eclipse = eclipseLight(normalize(vLocalDir) * uBodyRadiusUnits * uBodyAxes);
      #else
        vec3 eclipse = eclipseLight(normalize(vLocalDir) * uBodyRadiusUnits);
      #endif

      // Собственная тень рельефа; 1 без гейта — блики ниже читают её всегда
      float terrainShadow = 1.0;

      // Освещение общее для обоих путей: сфера (гиганты всегда, твёрдые тела до
      // карты высот) получает тот же ламберт с полом, что рельеф (безатмосферные
      // тела — закон реголита), — на гейте карты высот вид не прыгает. На сфере
      // occlusion ≡ 1, normal — радиальная.
      // Амбиент — свет от неба/соседнего грунта: серый пол ∝ солнцу над геометрическим
      // горизонтом (безвоздушные тела); у тел с атмосферой — цвет и спад из irradiance-LUT
      vec3 skyTerm = vec3(clamp(sunElevation / max(uTerrainAmbientSunRef, 1e-3), 0.0, 1.0)) * sunTintMix;
      #if defined(USE_SKY_AMBIENT) && defined(USE_SUN_TINT)
        // ветка юниформная (без производных внутри): при 0 два тапа LUT не платятся
        if (uSkyAmbientStrength > 0.0) skyTerm = mix(skyTerm, skyAmbientTint(muS), uSkyAmbientStrength);
      #endif
      vec3 ambient = uTerrainAmbient * skyTerm * occlusion * eclipse;
      // Тень облаков на земле — только прямой свет и только у рельефа (базис east/north)
      float cloudShadow = 1.0;
`

/** Окклюзия на прямом свете — ручкой: 0 — AO не гасит солнце (физика), 1 — множит. */
export const planetSurfaceDirectGain = `
      float sceneCloudSunVisibility = 1.0;
      #ifdef SCENE_CLOUD_RECEIVER
        sceneCloudSunVisibility = sceneCloudSampleSunTransmittanceMeters(sceneCloudPositionMeters(-vViewPosition));
        cloudShadow *= sceneCloudSunVisibility;
      #endif
      float directGain = mix(1.0, occlusion, uTerrainOcclusionDirect) * cloudShadow;
      #ifdef USE_BASIN_RELIEF
        // A bright facet cannot keep the full solar disc in view as its
        // local horizon enters shadow. Leave room for illuminated peaks.
        directGain *= smoothstep(-0.055, 0.20, sunElevation);
      #endif
`

/** Вес прямого света (ламберт или реголит), свёртка с полом, альбедо поверхности. */
export const planetSurfaceDirectLight = `
      // Вес прямого света: ламберт; у безатмосферных тел — закон реголита
      // (ровный диск в полнолуние, вспышка в противостоянии, нормаль — рельефная)
      float directWeight = max(NdotLraw, 0.0);
      #ifdef USE_REGOLITH
        // μ — по нормали рельефа, но не меньше половины геометрического: грань, отвёрнутая от камеры
        // нормальной картой, иначе прыгала бы к весу 2 (крапинки на серпе, чёрные провалы в тени)
        float regolithMu = max(dot(normal, viewDir), 0.5 * dot(normalize(vNormal), viewDir));
        directWeight = asteroidRegolithDiffuse(NdotLraw, regolithMu, dot(lightDirection, viewDir), uRegolithMix, uOppositionSurge);
      #endif
      #ifdef USE_DISC_MATERIAL
        directWeight = discReflectance(directWeight, NdotLraw, diffuseSample, lightDirection, viewDir, discWeight);
      #endif
      // Форма mix(пол, прямой, вес) до веса 1, сверх него — избыток только на прямом свете (см. lit ниже);
      // в полдень при occlusion = 1 и без тени ровно 1; вес — directWeight (ламберт или реголит)
      #ifdef USE_LIGHT_TINT
        vec3 litDirect = vec3(directGain) * uLightColor * sunTintMix;
      #else
        vec3 litDirect = vec3(directGain) * sunTintMix;
      #endif
      litDirect *= eclipse;
      // вес до 1 — mix(пол, прямой); избыток реголита сверх 1 добавляет только прямой свет:
      // экстраполяция mix увела бы тень (directGain ≈ 0) ниже пола, в минус
      vec3 lit = mix(ambient, litDirect, min(directWeight, 1.0)) + max(directWeight - 1.0, 0.0) * litDirect;
      vec3 surfaceAlbedo = diffuseSample * albedoMul;
`

/** Сборка: день, ночь, облака, терминатор, тень кольца, кламп блума; кончается заготовкой бликов. */
export const planetSurfaceComposite = `
      // lambert = 0 — тинт на всём диффузе
      vec3 dayColor = surfaceAlbedo * mix(sunTintMix * eclipse * sceneCloudSunVisibility, lit, uTerrainLambert);

      // Ночная и облачная карты есть не у всех тел: без гейта корректность
      // держалась бы на правиле GL «непривязанная текстура читается чёрной».
      vec3 nightColor = vec3(0.0);
      #ifdef USE_NIGHT
        nightColor = texture2D(nightMap, uv).rgb;
      #endif


      // Огни городов: порог с мягкостью (квадрат душил середину и оставлял
      // ореол вокруг агломераций). Тинт по яркости: тусклые окраины
      // натриево-оранжевые, яркие центры белее. Под клампом 0.99 — огни не блумят.
      float nightLum = dot(nightColor, vec3(0.2126, 0.7152, 0.0722));
      float nightMask = smoothstep(uNightThreshold, uNightThreshold + uNightSoftness, nightLum);
      vec3 nightTint = mix(vec3(1.0, 0.78, 0.45), vec3(1.0, 0.97, 0.92), smoothstep(0.15, 0.6, nightLum));
      vec3 night = nightColor * nightTint * nightMask * emission;

      // Угол солнца для терминатора — по геометрической (радиальной) нормали:
      // рельефная normal уводила бы обратные склоны дневной стороны в «ночь».
      float terminatorNdotL = sunElevation;

      // Терминатор: компактная smoothstep-зона; края — ручки приёмки. Цвет не
      // подкрашивается: покраснение заката — рассеяние в атмосфере (слой Брюнетона).
      float dayFactor = smoothstep(-0.08, 0.25, terminatorNdotL);

      // Ночные огни только в темноте
      float nightGate = 1.0 - smoothstep(-0.05, 0.12, terminatorNdotL);
      night *= nightGate;

      // Поверхность под ламбертом самогасится (пол → 0 за горизонтом).
      float landGate = mix(dayFactor, 1.0, uTerrainLambert);
      vec3 day = dayColor * landGate;
      vec3 finalColor = night * (1.0 - dayFactor) + day;
      finalColor = clamp(finalColor, 0.0, 1.0);

      // Единый теневой множитель кольца: гасит и диффуз, и блик ниже
      vec3 ringShadowFactor = vec3(1.0);
      #ifdef USE_RING
        ringShadowFactor = getShadowFromRings(vec3(1.0), normalize(vLocalLightDirection));
      #endif
      finalColor *= ringShadowFactor;

      // Своя видимость планеты, независимо от затмения и направления солнечной тени.
      #ifdef USE_PLANETSHINE
        vec3 reflectedLight = planetshine(normalize(vLocalDir), normalize(vNormal), normal, sunElevation * terrainShadow);
        finalColor += surfaceAlbedo * occlusion * reflectedLight;
      #endif

      // Bloom-guard владельца: диффуз-композит планеты клампится НИЖЕ порога
      // bloom (0.99 < 1.0) — планета не блумит. Блики добавляются ПОСЛЕ.
      #ifdef USE_BINARY_SUN
        finalColor *= companion ? uSecondaryLight : uPrimaryLight;
      #endif
      finalColor = clamp(finalColor, 0.0, 0.99);

      #ifdef USE_LIGHT_TINT
        vec3 preGlint = finalColor;
      #endif
`

/** Хвост main: тинт бликов цветом звезды, потолок, тонмап и цветовое пространство. */
export const planetSurfaceFragmentOutput = `
      #ifdef USE_LIGHT_TINT
        // Все блики выше — отражение звезды: красим их разом, диффуз не трогаем
        finalColor = preGlint + (finalColor - preGlint) * uLightColor;
      #endif

      #ifdef USE_BINARY_SUN
        combinedLight += finalColor;
        if (sunIndex + 1 < sunCount) continue;
        finalColor = min(combinedLight, vec3(0.99));
      #endif

      // Потолок глинта: планета целиком остаётся далеко под half-float/AgX.
      // Потолок 4.0 оставляет запас под блики (пик глинта воды ≈ 0.027·uWaterGlintGain;
      // у льда и мокрой кромки свои пики).
      #ifdef SCENE_CLOUD_RECEIVER
        finalColor = sceneCloudFarComposite(finalColor, -vViewPosition, vLocalDir, -vLocalLightDirection);
      #endif
      gl_FragColor = vec4(min(finalColor, vec3(4.0)), 1.0);

      ${ShaderChunk['tonemapping_fragment']}
      ${ShaderChunk['colorspace_fragment']}
      #ifdef USE_BINARY_SUN
        }
      #endif
`
