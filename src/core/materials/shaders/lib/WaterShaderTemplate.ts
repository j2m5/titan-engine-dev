import { waterColorUniforms } from './waterColorUniforms'
import { celestialVertexGLSL } from '@/core/graphic/effects/atmosphere/refractionShader'
import { planetshineFunctions } from './chunks/Planetshine'
import { waterWindFunctions } from './chunks/WaterWind'
import { waterBreakerFunctions, waterPatternFunctions, waterSurfFunctions } from './chunks/WaterSurf'
import { waterCoastReflection } from './chunks/WaterCoastReflection'
import { waterGridColumn, waterGridUniforms, waterGridVertex } from './chunks/WaterGrid'
import { waterRegionFunctions } from './chunks/WaterRegions'
import { ShaderProps } from '@/core/materials/shaders/AbstractShader'
import { Color, ShaderChunk, Uniform, UniformsUtils, Vector2, Vector3, Vector4 } from 'three'
import { createSkyboxSampleUniforms } from '@/core/materials/shaders/lib/chunks/SkyboxSample'
import { WATER_DEFAULT_PIXEL_ANGLE, WATER_FAR_ALPHA2 } from '@/core/materials/shaders/lib/chunks/waterOctavesMath'
import { SpaceScale } from '@/core/constants'
import { createEclipseUniforms } from '@/core/eclipse/eclipseUniforms'
import { waterLightingFunctions, waterOceanFunctions, waterOceanShading, waterTropicalFunctions } from './chunks/WaterOcean'
import { createWaterSkyUniforms, waterSkyFunctions } from './chunks/WaterSky'
import { waterBathymetryFunctions } from './chunks/WaterBathymetry'

// Юниты сцены → метры (арка water-shader, Task 2, находка ревью фикс-раунда
// 1 №1): дисторсия Water.js писана для сцены В МЕТРАХ (0.001 + 1/distance,
// distance — метры), у нас 1 юнит сцены ≈ 1995 км (см. SpaceScale) — без
// перевода добавка на 4-5 порядков превышала единичный вектор reflectDir,
// normalize() переставал зависеть от взгляда вовсе. 1000 — км в метре,
// SpaceScale — юниты сцены на км (см. scaling.ts toThreeJSUnits).
const WATER_METERS_PER_UNIT = 1000 / SpaceScale

const defaultUniforms = {
  ...createEclipseUniforms(),
  ...createWaterSkyUniforms(),
  // «Звезда в нуле» — общедвижковая конвенция (см. AtmosphereEffect.fillSlot:
  // sunDir = normalize(−centerWorld)): движок не доставляет позицию светила в
  // материалы, ноль здесь корректен и согласован с терминатором планеты.
  lightPosition: new Uniform(new Vector3()),
  uLightColor: new Uniform(new Color(1, 1, 1)),
  // Автономный материал без карты высот читает запечённую глубину из канала A.
  uSlopeMap: new Uniform(null),
  uWaterHeightMap: new Uniform(null),
  uWaterHeightSize: new Uniform(new Vector2()),
  uWaterHeightDecode: new Uniform(new Vector4()),
  ...waterColorUniforms(),
  // Для совместимости данных: в режиме глубины не читается (роль у поглощения)
  uWaterShallowColor: new Uniform(new Color(0x2e8b9e)),
  uWaterAlphaDeep: new Uniform(0.85),
  // Поверхность воды (арка «Вода 2»): значения per-body приходят из WaterShader
  uWaterRoughness: new Uniform(0.02),
  // α² блика при всех погасших октавах (орбита, путь без волн) — ставит WaterShader по данным тела
  uWaterFarAlpha2: new Uniform(WATER_FAR_ALPHA2),
  // множитель блика; 1 — одобренный ближний вид бит-в-бит
  uWaterGlintGain: new Uniform(1),
  uWaterAbsorption: new Uniform(new Vector3(0.45, 0.07, 0.03)),
  uWaterGrid: new Uniform(new Vector4(0, 0, 0, 0)),
  uWaterGridEast: new Uniform(new Vector3()),
  uWaterGridOrigin: new Uniform(new Vector3()),
  uWaterTerrainMap: new Uniform(null),
  uWaterBankColor: new Uniform(new Vector4(0, 0, 0, 0)),
  uWaterGridCell: new Uniform(new Vector4()),
  uWaterSwell: new Uniform(1),
  uWaterRippleStrength: new Uniform(1),
  uWaterDepthRangeMeters: new Uniform(200),
  uWaterPixelAngle: new Uniform(WATER_DEFAULT_PIXEL_ANGLE),
  uBodyRadiusUnits: new Uniform(0),
  // Ряд волн (арка water-shader, Task 1) — все четыре инертны без
  // USE_WATER_WAVES (гейт по наличию waterNormal-текстуры, см. WaterMaterial):
  // сэмплер null, uTime/scale нулевые заглушки — реальные значения
  // приходят из WaterShader (per-body) и WaterMaterial (per-frame uTime).
  uWaterNormalMap: new Uniform(null),
  uWaterMappedWaves: new Uniform(false),
  uTime: new Uniform(0),
  uWaterWaveScale: new Uniform(0),
  uWaterWaveSpeed: new Uniform(1),
  // Пена прибоя — инертна без USE_WATER_WAVES && USE_WATER_DEPTH: strength 0,
  // ширины — положительные заглушки (знаменатели), тексель карты и радиус —
  // от материала при приходе slope-карты (WaterMaterial.updateMaterial).
  uFoamStrength: new Uniform(0),
  uFoamShoreMeters: new Uniform(1),
  uFoamSurfStrength: new Uniform(0),
  uFoamSurfMeters: new Uniform(2),
  uFoamWavelengthMeters: new Uniform(1),
  uFoamPeriod: new Uniform(1),
  uFoamNoiseScale: new Uniform(1),
  uFoamColor: new Uniform(new Color(0xe6e9ec)),
  uFoamRadiusMeters: new Uniform(1),
  uSlopeTexel: new Uniform(new Vector2()),
  // vec2: u-тексель (экваториальный, сжимается на cos широты) и v-тексель
  // (постоянный) — равнопрямоугольная сетка терраформного UV несёт разные
  // метры на тексель по осям (см. блок пены во фрагментнике).
  uSlopeTexelMeters: new Uniform(new Vector2()),
  // Отражение фоновой кубмапы (арка water-shader, Task 2) — инертно без
  // USE_WATER_REFLECTION (гейт по факту доставки кубмапы, см. WaterMaterial):
  // сэмплер null до конструктора материала, дисторсия — честная ручка (см.
  // IPlanetRenderingObject.waterDistortion). Набор ручек общей выборки фона
  // (highlight/floor/gain/flip) — тот же `createSkyboxSampleUniforms`, что и
  // SkyboxBackground/BlackHole, ЖЕЛЕЗНЫЙ констрейнт: сэмплировать фон можно
  // только через этот общий чанк (см. её докблок про uSkyFlipX).
  uSkyboxMap: new Uniform(null),
  uWaterDistortion: new Uniform(20),
  ...createSkyboxSampleUniforms()
}

export const WaterShaderTemplate: ShaderProps = {
  // UniformsUtils.merge (не {...defaultUniforms}) — та же конвенция, что у
  // шаблонов поверхности: клонирует значения (Vector3/Color — новыми
  // экземплярами), не только сам объект-контейнер. Мелкий spread оставлял бы
  // ОДНИ И ТЕ ЖЕ Color/Vector3 инстансы у каждого потребителя шаблона —
  // будущий второй экземпляр WaterShader получил бы алиасинг на юниформы
  // первого (находка ревью Task 4, фикс-раунд 1, №7).
  uniforms: UniformsUtils.merge([defaultUniforms]),
  vertexShader: `
    precision highp float;

    ${ShaderChunk['common']}
    ${ShaderChunk['logdepthbuf_pars_vertex']}
    ${celestialVertexGLSL}

    uniform vec3 lightPosition;

    varying vec3 vNormal;
    varying vec3 vViewLightDirection;
    varying vec3 vLocalLightDirection;
    varying vec3 vViewPosition;
    varying vec3 vLocalDir;
    varying vec3 vLocalViewDir;
    varying vec3 vDetailPos;

    // Удалённые патчи кубосферы передают центр и обёрнутый домен ряби атрибутами.
    attribute vec3 patchCenter;
    // Смещение патча center − k·W (WATER_DETAIL_WRAP), юниты сцены: домен мелкой ряби — position + detailOrigin.
    attribute vec3 detailOrigin;

    #ifdef USE_WATER_GRID
      const float WATER_METERS_PER_UNIT = ${WATER_METERS_PER_UNIT};
      ${waterGridVertex}
    #endif

    void main() {
      vec3 localPosition = position;
      vec3 vertexDir = normalize(position + patchCenter);
      vDetailPos = position + detailOrigin;
      #ifdef USE_WATER_GRID
        vWaterRunup = 0.0;
        if (uWaterGrid.w > 0.0) {
          vec3 detail;
          localPosition = waterGridPosition(position, vertexDir, detail) / WATER_METERS_PER_UNIT;
          vDetailPos = detail / WATER_METERS_PER_UNIT;
        }
      #endif
      vec4 worldPosition = modelMatrix * vec4(localPosition, 1.0);
      vec4 mvPosition = modelViewMatrix * vec4(localPosition, 1.0);
      gl_Position = projectionMatrix * apparentPosition(mvPosition);

      // Направление ОТ солнца к фрагменту в body-локальных осях — вход μ_s
      // тинта заката (см. фрагментник): те же строки, что у палубы
      // (TerrainShaderTemplate), парный строковый страж в тестах.
      vec3 worldLightDirection = normalize(worldPosition.xyz - lightPosition);
      vec3 localLightDirection = transpose(mat3(modelMatrix)) * worldLightDirection;
      vec4 viewLightDirection = viewMatrix * vec4(lightPosition, 1.0);

      // Радиальное направление для UV и угла наблюдения. Наклон волн вычисляется попиксельно.
      vNormal = normalize(normalMatrix * vertexDir);
      vLocalDir = vertexDir;
      vViewLightDirection = normalize(viewLightDirection.xyz - mvPosition.xyz);
      vLocalLightDirection = localLightDirection;
      // Взгляд в системе тела нужен для отражения неба на ближнем океане.
      vLocalViewDir = transpose(mat3(modelMatrix)) * (transpose(mat3(viewMatrix)) * mvPosition.xyz);
      vViewPosition = -mvPosition.xyz;

      ${ShaderChunk['logdepthbuf_vertex']}
    }
  `,
  fragmentShader: `
    precision highp float;

    ${ShaderChunk['common']}
    ${ShaderChunk['logdepthbuf_pars_fragment']}

    uniform sampler2D uSlopeMap;
    #ifdef SCENE_CLOUD_WATER_DEPTH
      uniform sampler2D sceneCloudOpaqueDepth;
      uniform vec2 sceneCloudViewport;
    #endif
    uniform vec3 uWaterColor;
    uniform vec3 uWaterShallowColor;
    uniform float uWaterAlphaDeep;
    uniform vec3 uWaterFresnelTint;
    uniform float uWaterNightFloor;
    uniform float uWaterFarAlpha2;
    uniform float uWaterGlintGain;

    #ifdef USE_SUN_TINT
      #include <sunTransmittanceUniforms>
    #endif

    varying vec3 vNormal;
    varying vec3 vViewLightDirection;
    varying vec3 vLocalLightDirection;
    varying vec3 vViewPosition;
    varying vec3 vLocalDir;
    varying vec3 vLocalViewDir;
    varying vec3 vDetailPos;
    // Блик воды — общий чанк (и с легаси-сферой тела): нужен и без USE_WATER_WAVES
    #include <waterGlintFunctions>

    // Цвет светила приходит только при подписке лайттинта (lightTintOf) —
    // иначе, как и раньше, белый: sunColor Water.js здесь константа по умолчанию.
    #ifdef USE_LIGHT_TINT
      uniform vec3 uLightColor;
      #define waterSunColor uLightColor
    #else
      const vec3 waterSunColor = vec3(1.0);
    #endif

    // Радиус тела (юниты): точка датума для затмения и облачного слоя
    uniform float uBodyRadiusUnits;
    // Затмения (чанк Eclipse); без тел — 1
    #include <eclipseFunctions>
    #include <eclipseHostFunctions>

    #ifdef USE_WATER_DEPTH
      #include <terrainUvFunctions>
      // поглощение по каналам, 1/м; глубина при depthA = 1, м
      uniform vec3 uWaterAbsorption;
      uniform float uWaterDepthRangeMeters;
      #ifdef USE_WATER_HEIGHT
        #if defined(USE_WATER_WAVES) && !(defined(USE_WATER_GRID) && defined(SCENE_CLOUD_WATER_DEPTH))
          #define WATER_FOAM_SLOPE (uFoamStrength > 0.0)
        #else
          #define WATER_FOAM_SLOPE false
        #endif
        ${waterRegionFunctions}
        ${waterBathymetryFunctions}
      #endif
    #endif


    #ifdef USE_SUN_TINT
      #include <sunTransmittanceFunctions>
    #endif


    #ifdef USE_WATER_WAVES
      uniform sampler2D uWaterNormalMap;
      uniform float uTime;
      uniform float uWaterWaveScale;
      uniform float uWaterWaveSpeed;
      uniform float uWaterRoughness;
      uniform float uWaterSwell;
      uniform float uFoamRadiusMeters;
      #ifdef USE_WATER_GRID
        uniform bool uWaterMappedWaves;
        ${waterGridUniforms}
        ${waterGridColumn}
      #endif
      uniform float uWaterRippleStrength;
      // угол пикселя, рад (2·tan(fov/2)/высота кадра) — вход футпринта весов октав
      uniform float uWaterPixelAngle;
      // Пена прибоя (внутри USE_WATER_WAVES: время, шум и fade — общие с волнами)
      uniform float uFoamStrength;
      uniform float uFoamShoreMeters;
      uniform float uFoamSurfStrength;
      uniform float uFoamSurfMeters;
      uniform float uFoamWavelengthMeters;
      uniform float uFoamPeriod;
      uniform float uFoamNoiseScale;
      uniform vec3 uFoamColor;
      uniform vec2 uSlopeTexel;
      uniform vec2 uSlopeTexelMeters;
      // Смещение уреза в текселях: суша клампит канал A в 0, билинейный скат
      // начинается на полтекселя раньше берега — на урезе оценка dist = texel/3
      #define FOAM_SHORE_BIAS 0.3333333
      // three не биндит normalMatrix во фрагментник автоматически (см. тот же
      // приём в TerrainShaderTemplate) — юниформ общий на программу, объявление
      // здесь просто делает его видимым этому шейдеру.
      uniform mat3 normalMatrix;

      // Приёмочная волна 3, №1 (владелец: звёздная сыпь на ночном океане —
      // кубмапа выключена решением владельца, см. докблок-рулинг в
      // WaterMaterial.ts) — modelMatrix/uWaterDistortion раньше жили только
      // под USE_WATER_REFLECTION; дневной "небесный" градиент (skyColor,
      // приёмочная волна 2) переехал в БЕЗУСЛОВНУЮ часть USE_WATER_WAVES —
      // он читает только геометрию отражённого луча, кубмапу не сэмплирует
      // вовсе, поэтому больше не завязан на гейт отражения.
      uniform mat4 modelMatrix;
      uniform float uWaterDistortion;

      // Юниты сцены → метры (см. её докблок вверху файла) — дисторсия
      // Water.js писана для метров, не для юнитов сцены (~1995 км/юнит).
      const float WATER_METERS_PER_UNIT = ${WATER_METERS_PER_UNIT};

      // Приёмочная волна 2, №1 (владелец: молочная вода на подлёте) —
      // дневное "небо" было плоским uWaterFresnelTint на всю полусферу
      // (0.1 + reflection·0.9 при waveReflectance→1 на скользящем взгляде
      // давало почти-белый цвет ВЕЗДЕ, не только у горизонта, где реальное
      // небо реально светлеет). Затемнение зенита — константа, не ручка
      // (YAGNI, владелец явно просил не плодить): 0.35 — тот же порядок,
      // что типичное отношение яркости зенита к горизонту ясного неба.
      const float ZENITH_DARKEN = 0.35;

      // Мелкие октавы ряби (2560…10 м) и веса октав по футпринту пикселя
      #include <waterOctavesFunctions>
      ${waterLightingFunctions}
      ${waterCoastReflection}
      ${waterOceanFunctions}
      ${waterSkyFunctions}

      // getNoiseWeighted — структура Water.js (three/examples/jsm/objects/
      // Water.js): 4 выборки по разным периодам/скоростям скролла, декод
      // 2t − 1, среднее — взвешенное весами октав w (вес по футпринту
      // пикселя, см. main()); при всех w = 1 — ровно прежнее sum·0.5 − 1.
      // Все w = 0 ⇒ плоская несущая (0, 0, 1), не 0/0.
      // Октавы 2/3 АНИЗОТРОПНЫ (vec2 на ось), как и у Water.js (vec2(8907,9803)/vec2(1091,1027)) — фикс-раунд 1, №4:
      // скаляр ломает пропорцию читаемой плитки, часть структуры оригинала.
      // Ряд периодов и коэффициенты времени — СВОИ (домен water-shader,
      // метры реальной поверхности, а не абстрактные юниты плоского
      // Water.js): 3000/9000/[25736.53,28325.50]/[92761.91,87320.33] м —
      // страж кванта считает по мельчайшему СКАЛЯРУ (3000, октава 0), см.
      // WaterWaves.spec.ts. Ряд честно поднят дважды: план предлагал
      // 1000/3000/9000/30000 (не проходил страж для Земли на бумаге), первая
      // реализация — 1500/4500/13500/45000 (не проходила страж для
      // ФАКТИЧЕСКОГО ассета 1024×1024 — страж в Task-1 был на 512 текселей
      // литералом, находка ревью Task 1 фикс-раунд 1 №1); нынешний ряд
      // (×2 от той реализации) даёт +28.8% запаса для Земли на реальных 1024
      // текселях, страж теста читает N текселей из фактического файла
      // ассета, не литералом. Анизотропные пары получены геометрическим
      // средним = прежнему скалярному значению октавы (25736.53×28325.50=
      // 27000², 92761.91×87320.33=90000²) — сохраняет эффективный масштаб
      // плитки при переходе скаляр→пара. Коэффициенты времени пересчитаны
      // так, чтобы фазовая скорость period/T осталась тем же порядком
      // величины, что у Water.js (мелкие октавы ~3-6, крупная ~85-100,
      // средняя ~9-10 доменных единиц/сек) — см. таблицу в task-1-report.md
      // (знаки октав 1/3 у нас ЗЕРКАЛЬНЫ Water.js, не совпадают — там же).
      vec4 getNoiseWeighted(vec2 uv, vec4 w) {
        float t = uTime * uWaterWaveSpeed;
        vec2 uv0 = uv / 3000.0 + vec2(t / 500.0, t / 860.0);
        vec2 uv1 = uv / 9000.0 + vec2(t / -1600.0, t / 2600.0);
        vec2 uv2 = uv / vec2(25736.53, 28325.50) + vec2(t / 300.0, t / 280.0);
        vec2 uv3 = uv / vec2(92761.91, 87320.33) + vec2(t / 9000.0, t / -10000.0);
        vec4 noise = w.x * (2.0 * texture2D(uWaterNormalMap, uv0) - 1.0) +
          w.y * (2.0 * texture2D(uWaterNormalMap, uv1) - 1.0) +
          w.z * (2.0 * texture2D(uWaterNormalMap, uv2) - 1.0) +
          w.w * (2.0 * texture2D(uWaterNormalMap, uv3) - 1.0);
        float wSum = w.x + w.y + w.z + w.w;
        return (noise + vec4(0.0, 0.0, max(1e-4 - wSum, 0.0), 0.0)) / max(wSum, 1e-4);
      }

      // sunLight — диффузная часть Water.js (коэффициент 0.5 у вызывающей
      // стороны); sunDirection — vViewLightDirection, общий конвейер света
      // движка. Блик — waterGlintGlsl (чанк waterGlintFunctions), после пены.
      void sunLight(const vec3 surfaceNormal, float diffuse, inout vec3 diffuseColor) {
        vec3 waterSunDirection = normalize(vViewLightDirection);
        diffuseColor += max(dot(waterSunDirection, surfaceNormal), 0.0) * waterSunColor * diffuse;
      }

      // Трипланарная возмущённая нормаль — фикс-раунд 1, №2: прежняя версия
      // блендила .x/.y/.z ТРЁХ проекций (разных осей!) в одну (T,B,N)-тройку
      // ПОСЛЕ суммирования — наивно, компоненты складывались вдоль общего T
      // не будучи в одной системе координат. Верно — реориентация КАЖДОЙ
      // проекции в общий body-локальный XYZ ДО суммирования: тот же порядок
      // свизлов, что triplanarBlendNormal (chunks/TriplanarDetail.ts,
      // whiteout Ben Golus) — X-проекция (p.zy) → .zyx, Y-проекция (p.xz) →
      // .xzy (это ДОСЛОВНО одноплоскостная формула Water.js — она и есть
      // Y-facing случай, world.xz + up=world.y), Z-проекция (p.xy) → .xyz.
      // Каждая тройка домножена на Water.js веса (1.5 — тангенциальные оси
      // проекции, 1.0 — ось up этой проекции), итог — прямой аналог
      // triplanarBlendNormal.return (tx.zyx*w.x+ty.xzy*w.y+tz.xyz*w.z), уже
      // в body-локальном XYZ (той же системе, что dirLocal).
      //
      // getNoiseWeighted — ДЕКОД усреднённой карты нормалей, не «сырой
      // шумовой сигнал»: взвешенное среднее 2·выборка_i−1 (при равных весах
      // ≡ sum(4 выборки)·0.5−1.0). Ассет (waternormals.jpg) — настоящая
      // тангенциальная карта нормалей, её B-канал (несущая «почти вверх» z-компонента)
      // статистически смещён к сильно положительному: замер mean(R,G,B)/255
      // = (0.498, 0.498, 0.983) → decoded mean ≈ (−0.004, −0.004, +0.965).
      //
      // Отсюда и знаковая часть whiteout chunk'а (abs(tx.z) * n.x —
      // несущая компонента домножается на ЗНАК геометрической нормали по
      // ЭТОЙ оси): без него несущая компонента любой проекции была бы
      // ВСЕГДА положительна (тот самый смещённый к +z ассет), и на
      // октантах, где dirLocal отрицателен по соответствующей оси,
      // реориентированный вектор указывал бы «в мир», а не «наружу» —
      // БЛОКЕР финального ревью, №1 (7 из 8 октантов давали угол 167–176°
      // между perturbed и dirLocal; theta=dot(viewDir,normal)=0 гасил
      // scatter/diffuse Water.js целиком; на границе fade — normalize(mix(
      // dirLocal, perturbed, ~0.5)) двух почти противоположных единичных
      // векторов давал длину ≈0 — NaN-кольцо на дистанции fade, замерено
      // 926-2316 км). Фикс — axisSign = sign(dirLocal), несущая
      // компонента каждой проекции домножается на СВОЮ ось: fromX.x умножен
      // на axisSign.x, fromY.y — на axisSign.y, fromZ.z — на axisSign.z
      // (после фикса угол 3.2-14.5° на всех проверенных направлениях, см.
      // страж WaterWaves.spec.ts). Полный whiteout +n.zy/xz/xy
      // (сложение тангенциальных компонент с геометрической нормалью) НЕ
      // переносим — тангенциальные R/G-каналы ассета центрированы у нуля
      // (примерно 0.004), добавка была бы произвольной; переносим ровно
      // знаковую часть — минимально необходимую для ЭТОГО (blue-смещённого) ассета.
      //
      // Полюсный гард (eastLen<1e-4, круг ~636 м у полюса Земли) — НЕ
      // трогаем (рулинг контроллера, фикс-раунд 1, №8): та же граница, что
      // SlopeNormal. T/B полюсного фрейма сам больше не нужен
      // (реориентация теперь в XYZ, не TBN), но порог остаётся — дешёвый
      // ранний выход у полюса, поведение принято как есть.
      //
      // Рябь мелких октав (posM — домен патча, м; footprint — м) считается
      // ДО полюсного гарда: внутри экранные производные, им нужен
      // однородный поток; rippleVariance — Σ(1 − wᵢ)·(s·gain)²·V погасших мелких октав. waveWeights —
      // веса крупных октав (3, 9, 27, 90 км), fade — вес октавы 3 км.
      vec3 waterWaveNormal(vec3 dirLocal, vec3 posM, float footprint, vec4 waveWeights, float fade, out float rippleVariance, out vec3 ripple) {
        #ifdef USE_WATER_GRID
          if (!uWaterMappedWaves) {
            ripple = vec3(0.0);
            rippleVariance = 0.0;
            return dirLocal;
          }
        #endif
        ripple = waterRippleDeviation(posM, dirLocal, footprint, rippleVariance);

        vec3 eastRaw = cross(vec3(0.0, 1.0, 0.0), dirLocal);
        float eastLen = length(eastRaw);
        if (eastLen < 1e-4) return dirLocal; // полюс: тангенс вырожден

        vec3 w = abs(dirLocal);
        w /= max(w.x + w.y + w.z, 1e-6);

        vec3 p = dirLocal * uWaterWaveScale;
        vec3 axisSign = sign(dirLocal);
        vec3 fromX = getNoiseWeighted(p.zy, waveWeights).zyx * vec3(1.0, 1.5, 1.5) * vec3(axisSign.x, 1.0, 1.0);
        vec3 fromY = getNoiseWeighted(p.xz, waveWeights).xzy * vec3(1.5, 1.0, 1.5) * vec3(1.0, axisSign.y, 1.0);
        vec3 fromZ = getNoiseWeighted(p.xy, waveWeights).xyz * vec3(1.5, 1.5, 1.0) * vec3(1.0, 1.0, axisSign.z);

        vec3 perturbed = normalize(fromX * w.x + fromY * w.y + fromZ * w.z);
        // рябь тангенциальна, perturbed почти радиален — сумма не вырождается
        perturbed = normalize(perturbed + ripple);

        return normalize(mix(dirLocal, perturbed, fade));
      }

      ${waterPatternFunctions}
      ${waterTropicalFunctions}
      ${waterWindFunctions}
      #ifdef USE_WATER_DEPTH
        ${waterBreakerFunctions}
        ${waterSurfFunctions}
      #endif

      // Отражение фоновой кубмапы (арка water-shader, Task 2) —
      // ЗАКОНСЕРВИРОВАНО решением владельца (2026-08-19, приёмочная волна
      // 3, №1): ночная кубмапа давала звёздную сыпь — HDR-звёзды,
      // размазанные grazing-дисторсией отражённого луча, читались яркими
      // кляксами по тёмному океану. Материал больше НЕ ставит
      // USE_WATER_REFLECTION (см. докблок-рулинг в WaterMaterial.ts) —
      // вернуть можно одной строкой там же; код и доставка skyboxTexture из
      // RenderableFactory НЕ разобраны — обратимость. Геометрия отражённого
      // луча (worldNormal/reflectDir/дисторсия) и дневной "небесный"
      // градиент (skyColor, приёмочная волна 2) переехали в БЕЗУСЛОВНУЮ
      // часть USE_WATER_WAVES выше — они кубмапу не читают, здесь остаётся
      // только сам сэмпл.
      #ifdef USE_WATER_REFLECTION
        uniform samplerCube uSkyboxMap;

        #include <skyboxSampleUniforms>
        #include <skyboxSampleFunctions>
      #endif
    #endif

    #ifdef USE_PLANETSHINE
      #ifndef USE_WATER_WAVES
        uniform mat3 normalMatrix;
      #endif
      ${planetshineFunctions}
    #endif

    void main() {
      ${ShaderChunk['logdepthbuf_fragment']}

      vec3 normal = normalize(vNormal);
      vec3 viewDir = normalize(vViewPosition);

      #ifdef USE_WATER_DEPTH
        vec3 dirLocal = normalize(vLocalDir);
        vec2 uv = terrainUv(dirLocal);
        #ifdef USE_WATER_HEIGHT
          // Сначала восстанавливаем дно, затем ограничиваем оптическую глубину.
          float minCellDepth;
          vec3 column;
          #ifdef USE_WATER_GRID
            if (uWaterGrid.w > 0.0) column = waterGridSample(vDetailPos * WATER_METERS_PER_UNIT, WATER_FOAM_SLOPE, minCellDepth);
            else
          #endif
          {
            column = waterColumnAndSlope(uv, WATER_FOAM_SLOPE, minCellDepth);
            #ifdef USE_SHORE_RELIEF
              waterShoreRelief(dirLocal, column, minCellDepth);
            #endif
          }
          #ifdef USE_WATER_GRID
            column.x += vWaterRunup;
          #endif
          float depthMeters = clamp(column.x, 0.0, uWaterDepthRangeMeters);
        #else
          float depthA = texture2D(uSlopeMap, uv).a;
          float depthMeters = depthA * uWaterDepthRangeMeters;
        #endif
        // Бер–Ламберт по каналам: путь вниз и обратно вверх по столбу;
        // μv — по аналитической нормали: длину пути задаёт геометрия, не рябь.
        float muV = max(dot(viewDir, normal), 0.1);
        #ifdef USE_WATER_HEIGHT
          // The submerged ray bends towards the normal. Its optical path stays
          // finite even at grazing incidence (relative index close to 1.33).
          muV = sqrt(1.0 - 0.565 * (1.0 - muV * muV));
        #endif
        vec3 transmittance = exp(-uWaterAbsorption * depthMeters * (1.0 + 1.0 / muV));
        // Пропускание одно на все каналы (одно альфа-смешивание): альфа по
        // яркости 1 − T (Rec.709), цвет делён на неё — вклад слоя (до клампа)
        // uWaterColor·(1 − T). На урезе d = 0 ⇒ alpha = 0: закрывает
        // z-fighting стыка без масок (см. WaterMaterial, depthWrite=false).
        // Финальная alpha (ниже) поднимает этот пол к 1.0 по Френелю.
        float depthAlpha = 1.0 - dot(transmittance, vec3(0.2126, 0.7152, 0.0722));
        vec3 baseColor = min(uWaterColor * (1.0 - transmittance) / max(depthAlpha, 1e-3), vec3(1.0));
        #ifdef USE_WATER_HEIGHT
          // Scatter from the illuminated shelf fades on the clearest channel's
          // attenuation scale. Preserve transmission of the actual seabed.
          float clarity = min(uWaterAbsorption.r, min(uWaterAbsorption.g, uWaterAbsorption.b));
          float shelf = 0.91 * exp(-depthMeters * (1.55 * clarity + 0.014));
          baseColor = mix(baseColor, uWaterShallowColor, shelf);
          #if defined(USE_TROPICAL_WATER) && defined(USE_WATER_WAVES) && !defined(SCENE_CLOUD_WATER_DEPTH)
            baseColor = tropicalWater(baseColor, dirLocal, column.x, length(vViewPosition) * WATER_METERS_PER_UNIT);
          #endif
        #endif
      #else
        // Без запечённой глубины (карты нет / тело не готово Task 6) —
        // константный режим: единая непрозрачность, единый глубокий цвет.
        vec3 baseColor = uWaterColor;
        float depthAlpha = uWaterAlphaDeep;
      #endif

      // Френель Шлика-класса: грань тела светлеет к тинту — грубая замена
      // честному отражению неба/окружения, которого у Task 4 («базовый вид»)
      // ещё нет. Показатель 5 — классический ход Шлика при F0≈0.
      float fresnel = pow(1.0 - clamp(dot(viewDir, normal), 0.0, 1.0), 5.0);
      vec3 color = mix(baseColor, uWaterFresnelTint, fresnel);

      // Приёмочная волна 4, №2 (владелец: звёзды сквозь воду на горизонте) —
      // depthAlpha держал потолок uWaterAlphaDeep (0.85) ВЕЗДЕ, включая
      // скользящий взгляд у лимба, где физически вода непрозрачна (Френель→1,
      // почти всё падающее/уходящее рассеяно поверхностью, а не пропущено
      // насквозь) — лимб просвечивал звёзды фона. Тот же fresnel, что и у
      // цвета выше: в надир (theta≈1, вид из космоса в центр диска) fresnel≈0,
      // alpha=depthAlpha без изменений (дальний план не сдвинулся); к
      // горизонту fresnel→1, alpha→1.0 (непрозрачно).
      float alpha = mix(depthAlpha, 1.0, fresnel);

      #ifdef USE_SUN_TINT
        // Тинт только дневной составляющей — ночной пол uWaterNightFloor
        // остаётся, как у палубы; минус — vLocalLightDirection от солнца.
        vec3 sunTintFactor = mix(vec3(1.0), sunTint(dot(normalize(vLocalDir), -normalize(vLocalLightDirection))), uSunTintStrength);
      #endif

      // Ночная сторона темнее, не чёрная: вода не светится сама, но полный
      // ноль на терминаторе неправдоподобен (рассеянный свет неба/атмосферы).
      // Терминатор — та же зона, что у TerrainShaderTemplate (эстетическая
      // консистентность суши/воды); ночной пол — ручка uWaterNightFloor
      // (дефолт 0.08, честно помеченный), приёмка вида — за владельцем.
      vec3 lightDirection = normalize(vViewLightDirection);
      float NdotL = dot(normal, lightDirection);
      float dayFactor = smoothstep(-0.08, 0.25, NdotL);
      // Затмение: свет звезды в точке датума с учётом тел-соседей (1 — без затмения)
      vec3 eclipse = eclipseLight(normalize(vLocalDir) * uBodyRadiusUnits);
      float cloudShadow = 1.0;
      #ifdef SCENE_CLOUD_RECEIVER
        cloudShadow *= sceneCloudSampleSunTransmittanceMeters(sceneCloudPositionMeters(-vViewPosition));
      #endif
      #ifdef USE_SUN_TINT
        color *= mix(vec3(uWaterNightFloor), sunTintFactor * cloudShadow * eclipse, dayFactor);
      #else
        color *= mix(vec3(uWaterNightFloor), vec3(cloudShadow) * eclipse, dayFactor);
      #endif

      // Блик: без волн и с орбиты — аналитическая нормаль и шероховатость всех
      // погасших октав (широкое тусклое пятно, не точка); блок волн ниже
      // перезаписывает их своими. При waveFade → 0 волновая нормаль сама → dir̂,
      // α² растёт с погасшими октавами — блик непрерывен.
      vec3 glintNormal = normal;
      float glintAlpha2 = uWaterFarAlpha2;
      float glintDayFactor = dayFactor;
      // Плотность пены; без USE_WATER_DEPTH (и с выключенной пеной) — 0
      float foam = 0.0;

      #ifdef USE_WATER_WAVES
        // На этом месте (снаружи этого #ifdef) color — ПОЛНОСТЬЮ готовый
        // фундаментный цвет (Task 4, byte-в-byte тот же, что и без
        // USE_WATER_WAVES — см. паритетный тест): фундамент/ночной пол
        // выше ни разу не тронуты этой правкой, только точка, где им дают
        // говорить последнее слово, сдвинута сюда.
        //
        // Затухание по октавам: вес каждой — по футпринту пикселя на
        // поверхности (дистанция, угол пикселя, косинус взгляда), не по
        // экранной производной — домен патча прыгает на k·W. waveFade — вес
        // октавы 3000 м (0 с ≈1737 км в надир при 50°/1080p, вне надира раньше): с орбиты формула волн не
        // действует (молочный океан из космоса отвергнут), при 0 цвет === фундамент + дальний блик.
        // Веса октав 9–90 км равны 1, пока waveFade > 0, — их затухание по
        // октавам неактивно; взвешивание оставлено для общности и защиты от NaN.
        vec3 posM = vDetailPos * WATER_METERS_PER_UNIT;
        #ifdef USE_WATER_GRID
          if (uWaterGrid.w > 0.0) posM += uWaterGridOrigin;
        #endif
        float waveDist = length(vViewPosition);
        float waveFootprint = waterFootprintMeters(waveDist * WATER_METERS_PER_UNIT, uWaterPixelAngle, max(dot(viewDir, normal), 0.0));
        vec4 waveWeights = vec4(waterOctaveWeight(WATER_WAVE_PERIOD_0, waveFootprint), waterOctaveWeight(WATER_WAVE_PERIOD_1, waveFootprint), waterOctaveWeight(WATER_WAVE_PERIOD_2, waveFootprint), waterOctaveWeight(WATER_WAVE_PERIOD_3, waveFootprint));
        float waveFade = waveWeights.x;
        // Σ(1 − wᵢ)·(s·gain)²·V погасших мелких октав — вход шероховатости блика
        float rippleVariance = 0.0;
        vec3 waveDirLocal = normalize(vLocalDir);
        vec3 fineRipple;
        vec3 waveLocalNormal = waterWaveNormal(waveDirLocal, posM, waveFootprint, waveWeights, waveFade, rippleVariance, fineRipple);
        float distMeters = waveDist * WATER_METERS_PER_UNIT;

        #ifndef USE_WATER_GRID
        // СВОЙ вектор waveNormal, не общий normal (приёмочный фикс —
        // владелец: молочный океан по всему диску + яркое пятно в центре +
        // голубое гало за лимбом на скрине из космоса, см. докблок ниже).
        // Раньше эта строка ПЕРЕЗАПИСЫВАЛА общий normal, и вся waves-
        // формула цвета считалась НА НЁМ безусловно; normal теперь
        // остаётся аналитическим dir̂ (тем же, что у фундамента выше),
        // единственный normalMatrix-переход применяется к своей переменной.
        vec3 waveNormal = normalize(normalMatrix * waveLocalNormal);

        // Терминатор waveNormal — общий для дневного бленда отражения (если
        // USE_WATER_REFLECTION) И для собственного ночного пола waves-цвета
        // ниже: одна величина, не пересчитывается дважды. lightDirection
        // уже посчитан выше (фундаментный блок) — тот же вектор, повторно
        // не заводим.
        float waveNdotL = dot(waveNormal, lightDirection);
        float waveDayFactor = smoothstep(-0.08, 0.25, waveNdotL);

        // Albedo Water.js ДОСЛОВНО (getShadowMask опущен — теней в движке
        // нет, см. докблок класса): reflectance по Шлику (rf0=0.3),
        // scatter — рассеяние в толще по уже посчитанному baseColor
        // (мелководье/константа сохранены — тот же вход, что у fresnel-mix
        // выше), reflectionSample — градиентное небо зенит/горизонт (кубмапа
        // отключена рулингом, см. USE_WATER_REFLECTION).
        vec3 waveDiffuseLight = vec3(0.0);
        sunLight(waveNormal, 0.5, waveDiffuseLight);

        float waveTheta = clamp(dot(viewDir, waveNormal), 0.0, 1.0);
        float waveRf0 = 0.3;
        float waveReflectance = waveRf0 + (1.0 - waveRf0) * pow((1.0 - waveTheta), 5.0);
        vec3 waveScatter = max(0.0, dot(waveNormal, viewDir)) * baseColor;

        // Приёмочная волна 4, №2 — тот же паттерн alpha→1 на скользящем
        // взгляде, что и у фундамента выше, но по waveReflectance (волновая
        // нормаль, не аналитическая dir̂): reflectance держит физический пол
        // waveRf0=0.3 даже в надир (theta=1), где alpha не должна расти —
        // вычитаем пол и перенормируем на его дополнение, оставляя чистый
        // grazing-прогресс: (waveReflectance-waveRf0)/(1-waveRf0) ≡
        // pow(1-waveTheta,5) алгебраически (та же форма Френеля), явная
        // форма через reflectance — чтобы не заводить второй независимый
        // pow5 по другому входу.
        float waveGrazing = (waveReflectance - waveRf0) / (1.0 - waveRf0);
        float waveAlpha = mix(depthAlpha, 1.0, waveGrazing);
        alpha = mix(alpha, waveAlpha, waveFade);

        // Геометрия отражённого луча — МИРОВЫЕ оси, БЕЗ мировых координат на
        // GPU (находка ревью фикс-раунда 1 №2: первая версия заводила
        // варьинг мировой позиции фрагмента — умножение модельной матрицы на
        // позицию вершины в f32 несёт полную гелиоцентрическую координату, а
        // вычитание из мировой позиции камеры давало катастрофическое
        // сокращение вплоть до нулевого вектора). Нормаль — поворот
        // mat3(modelMatrix) (тела вращаются); взгляд — уже RTC-безопасный
        // view-space viewDir, повёрнутый в мир через transpose(mat3(
        // viewMatrix)) (viewMatrix биндит three сам; обратная матрица
        // чистого поворота = транспонированная, дешевле inverse()).
        // БЕЗУСЛОВНО с приёмочной волны 3 (кубмапа исключена решением
        // владельца, №1, звёздная сыпь) — эта геометрия кубмапу не читает,
        // нужна только дневному градиенту ниже, который теперь тоже
        // безусловен.
        vec3 worldNormal = normalize(mat3(modelMatrix) * waveLocalNormal);
        vec3 worldViewDir = transpose(mat3(viewMatrix)) * viewDir;

        // Дисторсия — тангенциальное отклонение волны от базового
        // радиального направления, а НЕ произвольный срез мировой нормали по
        // двум осям (находка ревью фикс-раунда 1 №3: такой срез несёт саму
        // радиальную/несущую компоненту нормали — сила искажения гуляла бы
        // 0..1 по долготе относительно мировой оси Z). dev — проекция
        // waveLocalNormal на тангентную плоскость к waveDirLocal (обе
        // единичные — отклонение только от шума волны, малое и изотропное по
        // построению, честный аналог тангенциальной компоненты нормали карты
        // Water.js без несущей оси "up").
        vec3 dev = waveLocalNormal - waveDirLocal * dot(waveLocalNormal, waveDirLocal);
        vec3 worldDev = mat3(modelMatrix) * dev;

        vec3 reflectDir = reflect(-worldViewDir, worldNormal);
        reflectDir += worldDev * (0.001 + 1.0 / max(distMeters, 1e-6)) * uWaterDistortion;

        // Дневное "небо" — градиент по высоте отражённого луча, не плоский
        // uWaterFresnelTint на всю полусферу (приёмочная волна 2, №1:
        // владелец увидел молочную воду на подлёте — при скользящем взгляде
        // waveReflectance→1, и albedo≈0.1+reflection·0.9 читало ЕДИНСТВЕННЫЙ
        // плоский цвет по всему диску, а не посветление к горизонту, как у
        // настоящего неба). Зенит фрагмента — waveDirLocal (аналитический
        // dir̂, НЕ возмущённая волнами waveLocalNormal — «где верх» не должно
        // дрожать от ряби), повёрнутый в мир тем же mat3(modelMatrix), что и
        // worldNormal. upFactor=1 — луч смотрит в зенит (тёмное небо,
        // ZENITH_DARKEN·tint), upFactor=0 — луч смотрит к горизонту (светлый
        // tint как есть — больше воздуха на луче в реальном небе, горизонт
        // светлее зенита).
        //
        // Приёмочная волна 3, №1: reflection воды — ТОЛЬКО этот градиент,
        // ДЕНЬ И НОЧЬ, без сэмпла кубмапы вовсе (ночная кубмапа давала
        // звёздную сыпь — HDR-звёзды, размазанные grazing-дисторсией
        // reflectDir, читались яркими кляксами по тёмному океану). Ночная
        // темнота — не от day/night-бленда reflection (того больше нет), а
        // от общего ночного пола waves-цвета ниже (wavesColor *=
        // mix(uWaterNightFloor,...)) — та же логика, что у фундамента.
        vec3 worldZenith = normalize(mat3(modelMatrix) * waveDirLocal);
        float upFactor = clamp(dot(normalize(reflectDir), worldZenith), 0.0, 1.0);
        vec3 skyColor = mix(uWaterFresnelTint, uWaterFresnelTint * ZENITH_DARKEN, upFactor);
        vec3 waveReflectionSample = skyColor;

        #ifdef USE_WATER_REFLECTION
        {
          // ЗАКОНСЕРВИРОВАНО решением владельца (см. докблок-декларацию
          // выше) — материал больше не ставит этот гейт, блок мёртв по
          // умолчанию. Если понадобится вернуть кубмапу: этот mix заменит
          // безусловное присваивание waveReflectionSample=skyColor выше на
          // честный день/ночь бленд, как было в приёмочной волне 2.
          vec3 skySample = sampleSkyboxHdr(uSkyboxMap, normalize(reflectDir), uSkyFlipX);

          waveReflectionSample = mix(skySample, skyColor, waveDayFactor);
        }
        #endif

        // Приёмочная волна 4, №1 (владелец: дневная вода слишком СЕРАЯ) —
        // Water.js слагаемое vec3(0.1) в albedo-миксе было вкладом
        // ЗЕРКАЛЬНОЙ СЦЕНЫ (ambient окружения демо three.js: комната/небо в
        // отражении зеркала-пола). У нас зеркала нет — плоская серая
        // константа обесцвечивала весь дневной альбедо к нейтральному серому
        // вместо тона неба. Адаптация: тот же вклад, но тонированный
        // градиентным skyColor (уже посчитан выше, тот же зенит/горизонт,
        // что и у reflection) — 0.1·skyColor, не vec3(0.1).
        vec3 wavesColor = mix(
          waterSunColor * waveDiffuseLight * 0.3 * cloudShadow + waveScatter,
          // Солнечного спекуляра здесь нет: блик — отдельно, после пены
          0.1 * skyColor + waveReflectionSample * 0.9,
          waveReflectance
        );
        // Свой ночной пол waves-цвета (waveDayFactor, НЕ общий dayFactor
        // фундамента) — та же форма терминатора (парный строковый страж),
        // другой NdotL (waveNormal, не аналитический normal): без этого
        // при waveFade=0 равенство фундаменту держалось бы только на
        // спекуляре/reflectance, а не на цвете целиком.
        #ifdef USE_SUN_TINT
          wavesColor *= mix(vec3(uWaterNightFloor), sunTintFactor * eclipse, waveDayFactor);
        #else
          wavesColor *= mix(vec3(uWaterNightFloor), eclipse, waveDayFactor);
        #endif

        // ПРИЁМОЧНЫЙ ФИКС (владелец: молочный океан по всему диску + яркое
        // пятно в центре диска + голубое гало за лимбом на скрине из
        // космоса). Корень: fade раньше гасил ТОЛЬКО возмущение нормали
        // (waterWaveNormal сама честно деградирует в dir̂ при waveFade→0,
        // см. её докблок) — но СОСТАВ ФОРМУЛЫ ЦВЕТА оставался waves-веткой
        // безусловно (простая перезапись color= на любой дистанции).
        // Water.js reflectance держит пол 0.3 (0.3 + 0.7·pow5(1-theta)) —
        // минимум 30% тинта/отражения даже в надир (theta=1), где
        // фундаментный pow5-Френель даёт ≈0 — отсюда молочность ВСЕГО диска
        // с орбиты. sunLight-спекуляр pow100 по гладкой (fade→dir̂) сфере
        // давал концентрированное яркое пятно ровно там, где отражение
        // солнца совпадает со взглядом (в фундаменте спекуляра нет вовсе).
        // Спека §2: «за fade-порогом вода деградирует РОВНО в базовый вид
        // фундамента — дальний план не меняется вовсе» — было нарушено.
        //
        // Фикс — смешивание ДВУХ ПОЛНОСТЬЮ ГОТОВЫХ цветов (оба уже несут
        // СВОЙ ночной пол): color здесь — фундаментный (посчитан ВЫШЕ,
        // byte-в-byte тем же путём, что и без USE_WATER_WAVES, см.
        // паритетный тест), wavesColor — полная формула Water.js. При
        // waveFade=0.0 mix(color, wavesColor, 0.0) РОВНО равен
        // фундаментному color (IEEE mix: a·(1−0)+b·0=a), НЕЗАВИСИМО от
        // wavesColor — reflectance-надбавка растёт строго от fade
        // (за порогом — нулевой вклад в смеси по построению самого mix, не
        // по случайному совпадению). Непрерывность по fade — color,
        // wavesColor и сам waveFade непрерывны каждый по отдельности
        // (smoothstep/mix/dot/pow — гладкие функции, дублирующихся веток
        // нет), значит непрерывен и итог, разрыва ни на пороге, ни в
        // середине. Двойного счёта тинта нет: mix — ВЫПУКЛАЯ комбинация
        // (не сумма) двух самодостаточных цветов; фундаментный Френель-тинт
        // в wavesColor не входит вовсе.
        color = mix(color, wavesColor, waveFade);
        #endif

        #ifdef USE_WATER_DEPTH
          // Гейт юниформный (однородный поток: fwidth и выборки ниже определены);
          // тела с выключенной пеной и до прихода карты не платят ни одной выборки
          if (uFoamStrength > 0.0 && uSlopeTexelMeters.y > 0.0) {
            #ifdef USE_WATER_HEIGHT
              vec2 texelMeters = uSlopeTexelMeters * vec2(length(dirLocal.xz), 1.0);
              float foamRange = max(1.15 * uFoamShoreMeters, uFoamSurfStrength > 0.0 ? uFoamSurfMeters : 0.0);
              float dist;
              #ifdef USE_WATER_GRID
                // The local bilinear slope and signed depth retain sub-texel
                // precision. Use the transect for coasts beyond the current cell.
                float grade = length(column.yz / max(texelMeters, vec2(1e-5)));
                if (depthMeters > 16.0) {
                  dist = foamRange;
                } else if (uWaterGrid.w > 0.0 && minCellDepth <= 0.0 && grade > 1e-6) {
                  dist = clamp(column.x / grade, 0.0, foamRange);
                } else
              #endif
              dist = waterShoreDistance(uv, column, minCellDepth, texelMeters, foamRange);
            #else
            // Резервный расчёт для материала только с запечённой глубиной.
            // Расстояние до уреза — из глубины и её градиента по метру:
            // dist = depth/|∇depth|, диапазон обмеления сокращается. Плоское
            // дно: градиент под полом → dist → ∞, пены нет.
            float a0 = depthA;
            float aE = texture2D(uSlopeMap, uv + vec2(uSlopeTexel.x, 0.0)).a;
            float aS = texture2D(uSlopeMap, uv - vec2(0.0, uSlopeTexel.y)).a; // юг = −v; нужна только длина
            // метры текселя: u сжимается на cos(широты) (у полюсов кламп), v — постоянный
            float cosLat = max(sqrt(max(1.0 - dirLocal.y * dirLocal.y, 0.0)), 0.05);
            vec2 texelM = vec2(uSlopeTexelMeters.x * cosLat, uSlopeTexelMeters.y);
            vec2 gradM = vec2(aE - a0, aS - a0) / texelM;                 // прирост A на метр
            float gradLen = max(length(gradM), 1e-4 / uSlopeTexelMeters.y); // пол: 1e-4 на тексель, как раньше
            float dist = a0 / gradLen;
            // тексель вдоль градиента: смещение уреза (texel/3) считается по нему
            float texelAlong = gradLen / max(length(gradM / texelM), 1e-12);
            dist = max(dist - FOAM_SHORE_BIAS * texelAlong, 0.0);
            #endif
            float distFootprint = fwidth(dist);
            float foamWeight = (1.0 - smoothstep(0.5, 1.0, distFootprint / uFoamShoreMeters)) * waveFade;
            float t = uTime / uFoamPeriod;
            foam = waterSurf(posM, dist, depthMeters, waveFootprint, distFootprint, t);
            foam = clamp(foam * uFoamStrength * foamWeight, 0.0, 1.0);
            #ifndef USE_WATER_GRID
              // Match near-water lighting: clouds attenuate direct sunlight, ambient retains its floor.
              vec3 foamSunTint = vec3(1.0);
              #ifdef USE_SUN_TINT
                foamSunTint = sunTintFactor;
              #endif
              vec3 foamLit = waterFoamLight(NdotL, foamSunTint, eclipse, cloudShadow);
              // после готового цвета волн: отражение под пеной гаснет самим mix, блик — множителем (1 − foam) ниже
              color = mix(color, foamLit, foam);
              alpha = max(alpha, foam);
            #endif
          }
        #endif

        #ifndef USE_WATER_GRID
          // Блик по шероховатости: α² = r² + 1.5²·Σ(1 − wᵢ)·σ² погасших октав (Токсвиг) —
          // вблизи искры на гребнях видимой ряби, издалека широкая тусклая дорожка.
          // Крупная октава — 1/4 доля среднего getNoiseWeighted: V/16.
          // Октава «погасла», если вышла из нормали: либо упал её вес, либо вся волновая
          // нормаль растворилась по waveFade (при 1 как раньше, при 0 α² = uWaterFarAlpha2).
          float bigVariance = dot(1.0 - waveWeights * waveFade, vec4(WATER_OCTAVE_SLOPE_VARIANCE / 16.0));
          float alpha2 = clamp(uWaterRoughness * uWaterRoughness + WATER_TRIPLANAR_SLOPE_GAIN2 * (rippleVariance + bigVariance), WATER_MIN_ALPHA2, WATER_MAX_ALPHA2);
          glintNormal = waveNormal;
          glintAlpha2 = alpha2;
          glintDayFactor = waveDayFactor;
        #endif
      #endif

      // waterSunColor под USE_LIGHT_TINT — uLightColor; dayFactor — терминатор аналитической нормали
      // (как у фундамента): волновая нормаль на ночной стороне не даёт искр
      vec3 glint = waterGlintGlsl(glintNormal, lightDirection, viewDir, glintAlpha2) * waterSunColor * dayFactor;
      #ifdef USE_SUN_TINT
        glint *= sunTintFactor * glintDayFactor;
      #endif
      // тени облаков рвут солнечную дорожку
      glint *= cloudShadow * eclipse;
      // потолок: искры блумят, кляксы — нет; под пеной блика нет; gain 1 — прежний ближний вид
      color += min(glint, WATER_GLINT_CEILING) * uWaterGlintGain * (1.0 - foam);

      // Measure the full pixel quad before discarding dry fragments.
      // Keep the expensive wave and reflection search on covered pixels.
      #ifdef USE_WATER_WAVES
        vec3 oceanPixelDx = dFdx(posM);
        vec3 oceanPixelDy = dFdy(posM);
      #endif
      #ifdef USE_WATER_HEIGHT
        float coverage = waterCoastCoverage(column.x, fwidth(column.x));
        #ifdef WATER_REGION_COUNT
          if (!inWaterRegion(dirLocal)) discard;
        #endif
        if (coverage <= 0.0) discard;
      #endif

      #ifdef USE_WATER_WAVES
        ${waterOceanShading}
      #endif

      #ifdef USE_PLANETSHINE
        color += mix(baseColor, uWaterFresnelTint, fresnel)
               * planetshine(normalize(vLocalDir), normal, glintNormal, NdotL);
      #endif

      #ifdef USE_WATER_HEIGHT
        alpha *= coverage;
        #if defined(USE_WATER_GRID) && defined(USE_LOGARITHMIC_DEPTH_BUFFER)
          float pixel = distMeters * uWaterPixelAngle;
          if (vIsPerspective > 0.0 && uWaterGrid.w > 0.0 && column.x > 0.0 && column.x < 2.0) {
            // Interpolating 1 + clip.w loses ~24 cm per float step at sea
            // level. Recover clip.w before adding 1 and reserve two such
            // steps for the submerged bed. Dry samples retain their depth.
            float rounding = (2.0 / 8388608.0) * (1.0 - smoothstep(0.5, 2.0, column.x));
            gl_FragDepth = log2(1.0 + max(0.0, vViewPosition.z - rounding)) * logDepthBufFC * 0.5;
          } else if (vIsPerspective > 0.0 && uWaterGrid.w == 0.0 && pixel > 10.0 && column.x > 0.0) {
            // Remote terrain triangles and the shell have different chord errors.
            // Favour wet samples by at most 1/10 px along the camera axis.
            float lift = min(125.0, 0.1 * (pixel - 10.0)) * smoothstep(0.0, 0.08, dot(viewDir, normal));
            gl_FragDepth = log2(max(1.0, vFragDepth - lift / WATER_METERS_PER_UNIT)) * logDepthBufFC * 0.5;
          }
        #endif
      #endif
      #ifdef SCENE_CLOUD_WATER_DEPTH
        // On the grid, Fresnel >= 0.02 and coverage already rejected dry
        // samples. Keeping alpha out of this pass drops all lighting work.
        #ifndef USE_WATER_GRID
          if (alpha <= 0.0) discard;
        #endif
        float opaqueDepth = texture2D(sceneCloudOpaqueDepth, gl_FragCoord.xy / sceneCloudViewport).r;
        if (gl_FragDepth > opaqueDepth) discard;
        gl_FragColor = vec4(0.0);
        return;
      #endif

      #ifdef SCENE_CLOUD_RECEIVER
        color = sceneCloudFarComposite(color, -vViewPosition, vLocalDir, -vLocalLightDirection);
      #endif
      gl_FragColor = vec4(color, alpha);

      ${ShaderChunk['tonemapping_fragment']}
      ${ShaderChunk['colorspace_fragment']}
    }
  `
}
