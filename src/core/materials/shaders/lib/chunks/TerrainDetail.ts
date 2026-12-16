/**
 * TerrainDetail — терраформный детальный слой (фрагмент, USE_TERRAIN_DETAIL).
 *
 * Две трипланарные шкалы поверх body-локальной нормали терраформного пути
 * (см. TerrainShaderTemplate — хук сразу после slope-пертурбации, перед
 * единственным normalMatrix). Крупная шкала (период uDetailScale) несёт
 * нормаль + AO + diffuse-модуляцию, мелкая (uDetailScale2) — только нормаль:
 * высокочастотный микрорельеф не даёт выигрыша в читаемости от повторной
 * AO/diffuse-модуляции на этой частоте, только шум. AO — окклюзия
 * (аккумулятор occlusion), не альбедо: гасит амбиент целиком, прямой свет —
 * ручкой uTerrainOcclusionDirect; тинт остаётся цветом (albedoMul). Крупная
 * шкала также отдаёт шероховатость (канал G того же ARM-сэмпла) наружу через
 * inout roughness — applyTerrainDetail сводит её к 1 через fade1 (mix(1.0, …,
 * fade1)), это значение читает хостовый блеск льда (terrainIceGlint).
 *
 * Проекции и whiteout-бленд — переиспользованы из чанка TriplanarDetail
 * (triplanarWeights/triplanarBlendRgb/triplanarBlendNormal). Домен адресации
 * текстур — varying vDetailPos/vDetailPos2 (вершинник: position + инстансные
 * detailOrigin/detailOrigin2, см. TerrainShaderTemplate): тело-локальная
 * позиция вершины минус k·W патча (k общий на патч, W = WRAP_TILES периодов слоя, см.
 * detailWrap.ts) — не единичный dirLocal, чей float32 не различает соседние
 * тексели 40/7-метровых тайлов на теле планетного радиуса. Период честный
 * в метрах, без поправки на радиус. Веса трипланара (triplanarWeights)
 * берутся от nLocal (общей нормали после slope-карты и полосы, до наклона
 * деталью) — это ориентация проекций, не адресация карты (Task 4: раньше
 * был единичный dirLocal — на стенах проекция сверху растягивала деталь
 * 1.4–2.2×; nLocal мип-фильтрована, веса непрерывны). Любая новая функция,
 * читающая позиции detailPos/detailPos2 (включая vnoise ниже), обязана быть
 * W-периодичной — иначе обёртка вносит шов на границе k.
 *
 * СТОХАСТИЧЕСКИЙ АНТИ-ТАЙЛИНГ: обе шкалы (крупная и мелкая нормаль) читаются
 * через стохастические обёртки triplanarNormalDetiled/ArmDetiled/AlbedoDetiled
 * (ниже) вместо классических triplanarNormal/Arm/Albedo — компенсирует повтор
 * текстурного тайла на больших ровных участках рельефа.
 *
 * Индекс варианта — не floor(uv) самой текстуры (та ячейка разрывна на
 * КАЖДОЙ своей границе: обе выборки скачком меняют UV ровно там, где
 * blend-вес их не компенсирует), а floor(l) НЕПРЕРЫВНОЙ скалярной функции
 * позиции l = 8·vnoise(0.25·uv) (IQ «texture repetition» technique 3 /
 * Suslik, value noise без текстур). floor(l) меняется РОВНО там, где fract(l)
 * проходит через 0 — а в этой точке smoothstep-вес уже полностью на стороне
 * входящего варианта (offB текущего интервала — hash22 от floor(l)+1 —
 * численно равен offA следующего интервала, вычисленному от того же
 * floor(l)+1), поэтому результат непрерывен по построению и свободен от
 * сеточных швов.
 *
 * Экономика: l — не текстурная выборка, а ALU (vnoise — 4 хеша + билинейный
 * mix), и он НЕ зависит от конкретной карты — один l на ПРОЕКЦИОННУЮ ОСЬ
 * (zy/xz/xy), общий для всех 4 карт (крупная нормаль, ARM, diffuse, мелкая
 * нормаль): 3 вызова vnoise на пиксель суммарно, не 4×3. Единый l на карту
 * важен и содержательно — все слои переключают вариант синхронно в одном
 * месте, а не вразнобой.
 *
 * Каждый вариант получает свой UV-сдвиг (hash22). Для каменистого грунта
 * добавляется квантованный поворот вместе с ddx/ddy, а касательная нормаль
 * возвращается в исходный базис. Плавный изгиб крупной карты до расчёта
 * производных разбивает длинные повторяющиеся полосы на пологих участках.
 *
 * Хеш — по-прежнему от КВАНТОВАННОЙ величины на каждом вызове: floor(p) в
 * vnoise (углы ячейки value noise), floor(l)/floor(l)+1 в sampleDetiled
 * (индекс варианта) — не от сырого варьинга (см. Noise.ts, hashSurface11:
 * ULP-джиттер интерполяции усиливается градиентом хеша до пиксельного шума).
 *
 * БЮДЖЕТ (худший случай, обе шкалы + все три канала крупной): было 12 выборок
 * (3 проекции × 4 карты, по одной выборке каждая); стохастика удваивает
 * каждую планарную выборку (2 варианта вместо одного) — 3 проекции × 2
 * варианта × 4 карты (норм. крупная, ARM, diffuse, норм. мелкая) = 24
 * выборки текстур на пиксель. Выбор варианта добавляет 3 вызова vnoise,
 * изгиб пород ещё 3. Fade по дистанции (ниже) ограничивает эту работу.
 *
 * triplanarNormalDetiled/ArmDetiled/AlbedoDetiled принимают масштаб явным
 * параметром scale (а не читают глобальный uDetailScale) — крупный слой
 * зовётся с (detailPos, uDetailScale), мелкий (только нормаль) — со своей
 * позицией (detailPos2, uDetailScale2): функции переиспользуются без
 * копирования бленда под вторую шкалу. Общий l (см. выше) вычислен из
 * домена КРУПНОЙ шкалы и переиспользуется мелкой — вариант мелкой карты
 * переключается на частоте крупной оси, это осознанное упрощение ради ALU.
 *
 * uDetailLayerGates (x=AO, y=diffuse, z=мелкая нормаль) — рантайм-множители
 * по факту наличия текстуры (материал), не #ifdef: опциональные слои можно
 * долить без перекомпиляции программы. Базовая крупная нормаль (uDetailNorMap)
 * гейта не имеет — её наличие и есть условие самого USE_TERRAIN_DETAIL
 * (hasHeightField && detailNormalTexture, см. TerrainMaterial).
 *
 * Осыпь (USE_TERRAIN_TALUS) добавляет цвет каменистого грунта на мелкой
 * шкале. Нормаль переиспользует uDetailNor2Map, цвет — те же UV/градиенты/l.
 * Только внутри осыпи добавляются 6 выборок диффуза; вне её — ни одной.
 * Sampler компилируется лишь для тел с настроенным материалом осыпи.
 *
 * Fade по дистанции — не только косметика: без него трипланар (см. БЮДЖЕТ
 * выше) считался бы на каждом пикселе планеты независимо от удаления камеры.
 * Пороги — ручки пер-тела в метрах дистанции камеры (detailFadeMeters/
 * detailFade2Meters, конец fade каждой шкалы; начало — 0.4 × конца, зашито
 * в TerrainShader), CPU переводит их в юниты и кладёт в uDetailFadeRange
 * (vec4: start1, end1, start2, end2). Дефолты 30000/5000 м — дистанция, на
 * которой период соответствующей шкалы (40 м / 7 м) опускается ниже ~1
 * экранного пикселя (1080p, fov ~50°). uDetailLayerGates — по-слойные
 * uniform-гейты (одинаковы для всех пикселей драв-колла). Ветка
 * `if (max(fade1, fade2) > 0.0)` — другое: viewDistance попиксельна, поэтому
 * дивергентна и она. Текстурные градиенты (dFdx/dFdy) считаются через
 * triplanarUvFor (см. «ЗОНЫ МАТЕРИАЛА») сразу после w/l — ДО ВСЕХ
 * ВНУТРЕННИХ ветвлений (fade1/fade2 и маска зон m ниже) — и передаются в
 * sampleDetiled/triplanar*Detiled явно параметром TriplanarUv, а не
 * пересчитываются внутри условных веток. Сам вызов triplanarUvFor физически
 * остаётся ВНУТРИ внешней `if (max(fade1, fade2) > 0.0)` (иначе она не
 * защищала бы от расчёта детали там, где деталь не видна вообще — см. её
 * смысл выше) — эта внешняя граница НЕ устранена и UB на ней тот же, что
 * был всегда: viewDistance плавная по экрану (не шумовая), соседние
 * инвокации квада почти всегда на одной стороне границы, а редкий случай на
 * самой кромке умножается на fade → 0 — практически безвредно, как и до
 * фикса. Устранено ДРУГОЕ: раньше (до фикс-раунда 2) производные считались
 * ещё и ВНУТРИ fade1/маски — там, где маска m ветвится на ПИКСЕЛЬНОЙ частоте
 * (шумовая breakup-граница, не плавная viewDistance), и там UB был ВИДИМ —
 * мип-волоски вдоль изоконтуров m = STEEP_EPS / 1-EPS (фикс-раунд 2). Вынос
 * закрывает именно этот класс — внутренние, пиксельно-частые ветвления, не
 * внешнюю fade-границу. Производные для sampleDetiled по-прежнему берутся
 * ДО стохастического сдвига offA/offB (см. её докстроку) — вынос выше этот
 * аргумент не портит.
 *
 * ЗОНЫ МАТЕРИАЛА ПО УКЛОНУ (крупная шкала, fade1-ветка; мелкая шкала задачи 4
 * зон не знает — см. её код ниже, вне маски). Второй набор карт (uSteep*)
 * читается тем же доменом адресации, что родной (тот же detailPos/scale/w/l —
 * зона меняет ТЕКСТУРЫ, не проекцию и не индекс варианта sampleDetiled).
 * Маска m ∈ [0,1] — smoothstep по tan уклона (slopeTan, аргумент функции;
 * приходит из TerrainShaderTemplate — декод той же slope-карты, что и
 * perturbNormalFromSlope, см. её докстроку) с рваной границей: к порогам
 * uSteepMask.xy прибавлен uSteepMask.z·(l.z/8.0 − 0.5) — домен и ось те же,
 * что у l.z (detailPos.xy·uDetailScale, та же W-периодичность 1024, что у l
 * выше), готовое значение просто переиспользуется делением на 8 (обратное
 * домножению в определении l) — ни нового vnoise, ни новой выборки текстуры;
 * граница зоны не обязана совпадать с фазой l, но математически это та же
 * функция позиции. Множитель uSteepGate — часть
 * произведения самой маски (рулинг: не отдельный if), поэтому m ≡ 0 при
 * выключенном/неполном steep-наборе (Task 3 гарантирует это на CPU) —
 * дальше работает только ветка STEEP_EPS-ниже, значения численно совпадают
 * с кодом до этой задачи.
 *
 * Ветвление на STEEP_EPS (0.003) — не оптимизация читаемости, а экономия
 * бюджета: без него компилятор обязан читать ОБА набора на каждом пикселе,
 * даже там, где второй даёт вклад 0 (m точно 0 или 1 почти никогда из-за
 * шумовой границы и float, поэтому голый `m > 0.0`/`m < 1.0` не разрежал бы
 * ничего). Три ветки: m < EPS — только родной набор (одна выборка на
 * распаковку), m > 1-EPS — только steep, иначе — обе. Общее чтение тройки
 * (нормаль/AO/тинт-diffuse) вынесено в sampleDetailSet — тело идентично
 * старому коду ветки fade1, просто параметризовано тремя сэмплерами; звать
 * его 1 раз (края маски) или 2 (полоса перехода) вместо копипаста.
 *
 * В полосе перехода оба материала используют одну исходную нормаль.
 * Их нормали интерполируются по покрытию m и нормализуются, затем сила
 * детали и fade применяются один раз. Это альтернативные материалы:
 * последовательное наложение меняло наклон даже у двух одинаковых карт
 * и делало освещение зависимым от порядка наборов. Крупная и мелкая
 * шкалы по-прежнему накладываются последовательно. AO/tint — обычный mix.
 *
 * БЮДЖЕТ ПОЛОСЫ (худший случай, обе шкалы + все три канала крупной, ОБА
 * набора крупной шкалы одновременно): 3 карты (нормаль/ARM/диффуз) × 3
 * проекции × 2 стохастических варианта × 2 набора (родной + steep) = 36,
 * плюс мелкая шкала (одна нормаль, зон не знает) 3 × 2 × 1 = 6 — итого 42
 * против 24 вне полосы (см. БЮДЖЕТ выше). Полоса — по построению узкая
 * (ширина ~uSteepMask.y − uSteepMask.x, ручка Task 3), поэтому среднее по
 * кадру ближе к 24, чем к 42.
 *
 * uSteepTint — цвет каменной зоны: множит tintSteep сразу после sampleDetailSet
 * steep-набора, в обеих ветках, где steep-тинт вообще читается (чистый steep
 * и полоса перехода) — до mix/whiteout с родным тинтом, поэтому доля вклада
 * в полосе задаётся той же m, что и у остальных каналов.
 */
import { bedrockTalusFunctions, bedrockTalusUniforms } from './TerrainBedrockTalus'

export const terrainDetailUniforms = `
  ${bedrockTalusUniforms}
  uniform sampler2D uDetailDiffMap;
  uniform sampler2D uDetailNorMap;
  uniform sampler2D uDetailArmMap;
  #ifdef USE_SHARED_DETAIL_NORMAL
    #define uDetailNor2Map uDetailNorMap
  #else
    uniform sampler2D uDetailNor2Map;
  #endif
  #ifdef USE_TERRAIN_TALUS
    #ifdef USE_SHARED_TALUS_DIFFUSE
      #define uTalusDiffMap uDetailDiffMap
    #else
      uniform sampler2D uTalusDiffMap;
    #endif
    uniform float uTalusGate;
    uniform float uTalusTintNorm;
  #endif
  uniform float uDetailScale;
  uniform float uDetailScale2;
  uniform float uDetailNormalScale;
  uniform float uDetailSaturation;
  uniform float uDetailBrightness;
  uniform float uDetailAoInfluence;
  uniform vec3 uDetailLayerGates;
  uniform vec4 uDetailFadeRange;
  // Нормировка набора к его средним (detailTextureStats.ts): x = 1/meanLum
  // диффуза, y = 1/meanAo ARM. Без неё деталь умножала альбедо на среднюю
  // яркость файла (rocky ≈ 0.23) и тело темнело по мере вхождения слоя.
  uniform vec2 uDetailTintNorm;
  uniform vec2 uSteepTintNorm;
  uniform sampler2D uSteepNorMap;
  uniform sampler2D uSteepArmMap;
  uniform sampler2D uSteepDiffMap;
  // 0/1 по факту наличия всех трёх steep-карт И несовпадения с родным
  // набором (rocky-тела — вырожденный бленд, гейт держит Task 3 на CPU).
  uniform float uSteepGate;
  // x = steepStart, y = steepFull, z = steepBreakup — tan-единицы уклона
  // (см. докстроку чанка, раздел «ЗОНЫ МАТЕРИАЛА»; резолвит Task 3).
  uniform vec3 uSteepMask;
  // Цвет каменной зоны — множитель tintSteep (обе ветки: чистый steep и
  // полоса перехода), после нормировки к среднему (uSteepTintNorm) и ПОСЛЕ
  // насыщенности/яркости общих ручек детали (они внутри sampleDetailSet).
  uniform vec3 uSteepTint;
`

export const terrainDetailFunctions = `
  ${bedrockTalusFunctions}
  // Полуширина ветвления маски зон (см. докстроку чанка, «ЗОНЫ МАТЕРИАЛА»):
  // < EPS/> 1-EPS читает один набор, между ними — оба.
  #define STEEP_EPS 0.003

  // Скалярный/векторный хеш — от КВАНТОВАННОЙ величины на вызове (floor(p)
  // передаёт вызывающая сторона), не от сырого варьинга.
  float hash21(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  vec2 hash22(vec2 p) {
    vec2 h = vec2(
      dot(p, vec2(127.1, 311.7)),
      dot(p, vec2(269.5, 183.3))
    );
    return fract(sin(h) * 43758.5453);
  }

  // Value noise — непрерывная скалярная функция без текстур: билинейный mix
  // хешей четырёх углов ячейки floor(p) по Hermite-сглаженной дробной части.
  // Нужна как НЕПРЕРЫВНЫЙ индекс варианта для sampleDetiled — см. её докстроку.
  // Решётка хеша — по модулю 256 ячеек: p приходит из детального домена
  // (detailPos*scale, ячейка 4 тайла из-за множителя 0.25 в applyTerrainDetail)
  // — 256×4 = 1024 = WRAP_TILES (detailWrap.ts), поэтому шов обёртки k·W
  // домена невидим для vnoise. Сосед сворачивается ОТДЕЛЬНО от базовой ячейки
  // (i1 = mod(i + 1.0, 256.0)), а не как (i + 1) от уже свёрнутого i — иначе
  // правый угол ячейки 255 хешируется от 256, а левый угол ячейки 0 (тот же
  // физический угол решётки) — от 0: разные хеши одной точки дают разрыв l
  // на каждой границе периода.
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 i0 = mod(i, 256.0);
    vec2 i1 = mod(i + 1.0, 256.0);
    float a = hash21(i0);
    float b = hash21(vec2(i1.x, i0.y));
    float c = hash21(vec2(i0.x, i1.y));
    float d = hash21(i1);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  #ifdef USE_ROCK_DETAIL
    // Медленный изгиб разбивает параллельные полосы одной и той же породы.
    // Оба поля периодичны по 1024, расчёт до dFdx/dFdy включает изгиб в mip.
    vec3 rockDetailBend(vec3 q, vec3 l) {
      vec3 offsets = vec3(vnoise(q.zx), vnoise(q.yz + 17.0), vnoise(q.xy + 52.0));
      return 0.85 * (l.zxy / 8.0 - 0.5) + 0.34 * (offsets - 0.5);
    }

    // Угол сохраняет период RTC-обёртки. При сдвиге UV на полный период
    // после поворота обе координаты снова сдвигаются на целое число тайлов.
    mat2 rockDetailFrame(vec2 offset, float tiles) {
      vec2 axis = offset - 0.5;
      if (dot(axis, axis) < 1e-6) return mat2(1.0);
      axis = round(tiles * normalize(axis)) / tiles;
      return mat2(axis, vec2(-axis.y, axis.x));
    }
  #endif

  // Стохастическая детайлизация одной карты — непрерывный 2-тап (IQ «texture
  // repetition» technique 3 / Suslik): вариант выбирается НЕ ячейкой самого
  // uv (та схема разрывна на каждой границе ячейки текстуры), а
  // floor(l)/fract(l) НЕПРЕРЫВНОГО индекса l (см. вызывающую сторону —
  // applyTerrainDetail считает l = 8·vnoise(0.25·uv) один раз на ось). floor(l)
  // меняется РОВНО там, где fract(l) проходит через 0 — в этой точке вес b
  // уже полностью переключён на входящий вариант (offB текущего интервала ==
  // offA следующего, оба — hash22 одного и того же floor(l)+1), поэтому
  // результат непрерывен по построению. Производные (ddx/ddy) — от ИСХОДНОГО
  // uv, посчитаны вызывающей стороной ДО стохастического сдвига offA/offB —
  // иначе выбор мипа скачет вместе со сдвигом и на переходах виден шов.
  vec4 sampleDetiled(sampler2D map, vec2 uv, vec2 ddx, vec2 ddy, float l, bool tangent, float tiles) {
    float ia = floor(l);
    float f = fract(l);
    vec2 offA = hash22(vec2(ia, 3.0));
    vec2 offB = hash22(vec2(ia + 1.0, 3.0));
    float b = smoothstep(0.2, 0.8, f);
    #ifdef USE_ROCK_DETAIL
      mat2 aFrame = rockDetailFrame(offA, tiles);
      mat2 bFrame = rockDetailFrame(offB, tiles);
      vec4 colA = texture2DGradEXT(map, aFrame * uv + offA, aFrame * ddx, aFrame * ddy);
      vec4 colB = texture2DGradEXT(map, bFrame * uv + offB, bFrame * ddx, bFrame * ddy);
      // Наклон — производная по исходным UV. Возвращаем его транспонированной
      // матрицей каждого варианта ДО их смешивания.
      if (tangent) {
        colA.xy = (colA.xy - 0.5) * aFrame + 0.5;
        colB.xy = (colB.xy - 0.5) * bFrame + 0.5;
      }
    #else
      vec4 colA = texture2DGradEXT(map, uv + offA, ddx, ddy);
      vec4 colB = texture2DGradEXT(map, uv + offB, ddx, ddy);
    #endif
    return mix(colA, colB, b);
  }

  vec4 sampleDetiled(sampler2D map, vec2 uv, vec2 ddx, vec2 ddy, float l, bool tangent) {
    return sampleDetiled(map, uv, ddx, ddy, l, tangent, 1024.0);
  }

  vec4 sampleDetiled(sampler2D map, vec2 uv, vec2 ddx, vec2 ddy, float l) {
    return sampleDetiled(map, uv, ddx, ddy, l, false);
  }

  // Группа uv + производные для трёх планарных проекций (zy/xz/xy) ОДНОГО
  // домена (p*scale). Вычисляется в triplanarUvFor ниже — ОДИН раз, в
  // однородном потоке, до любых ветвлений по fade/маске (см. докстроку
  // чанка) — dFdx/dFdy под дивергентным потоком формально UB, а маска зон
  // ветвится на пиксельной частоте, где UB был видимым (мип-волоски).
  struct TriplanarUv {
    vec2 zy; vec2 zyDx; vec2 zyDy;
    vec2 xz; vec2 xzDx; vec2 xzDy;
    vec2 xy; vec2 xyDx; vec2 xyDy;
  };

  TriplanarUv triplanarUvFor(vec3 p, float scale) {
    TriplanarUv t;
    t.zy = p.zy * scale;
    t.xz = p.xz * scale;
    t.xy = p.xy * scale;
    t.zyDx = dFdx(t.zy);
    t.zyDy = dFdy(t.zy);
    t.xzDx = dFdx(t.xz);
    t.xzDy = dFdy(t.xz);
    t.xyDx = dFdx(t.xy);
    t.xyDy = dFdy(t.xy);
    return t;
  }

  // Стохастические обёртки террейна: те же 3 планарные проекции, что и
  // классические triplanarAlbedo/Arm/Normal, но каждая читается через
  // sampleDetiled вместо прямой выборки. l — общий индекс на ось (см.
  // докстроку чанка), делится всеми четырьмя картами и обеими шкалами.
  // uv+производные приходят готовыми (TriplanarUv, см. выше) — обёртки сами
  // больше не считают dFdx/dFdy, только читают текстуру. Один и тот же t
  // обслуживает оба набора крупной шкалы (родной/steep — зона меняет
  // ТЕКСТУРЫ, не домен адресации) и, с другим t (от detailPos2/uDetailScale2),
  // мелкую шкалу — функции переиспользуются без копирования бленда. Бленд
  // трёх проекций — ОБЩЕЕ ядро из чанка TriplanarDetail (triplanarBlendRgb/
  // Normal), не копия.
  vec3 triplanarAlbedoDetiled(sampler2D map, TriplanarUv t, vec3 w, vec3 l) {
    vec3 cx = sampleDetiled(map, t.zy, t.zyDx, t.zyDy, l.x).rgb;
    vec3 cy = sampleDetiled(map, t.xz, t.xzDx, t.xzDy, l.y).rgb;
    vec3 cz = sampleDetiled(map, t.xy, t.xyDx, t.xyDy, l.z).rgb;
    return triplanarBlendRgb(cx, cy, cz, w);
  }

  vec3 triplanarArmDetiled(sampler2D map, TriplanarUv t, vec3 w, vec3 l) {
    vec3 ax = sampleDetiled(map, t.zy, t.zyDx, t.zyDy, l.x).rgb;
    vec3 ay = sampleDetiled(map, t.xz, t.xzDx, t.xzDy, l.y).rgb;
    vec3 az = sampleDetiled(map, t.xy, t.xyDx, t.xyDy, l.z).rgb;
    return triplanarBlendRgb(ax, ay, az, w);
  }

  vec3 triplanarNormalDetiled(sampler2D map, TriplanarUv t, vec3 n, vec3 w, vec3 l) {
    vec3 tx = sampleDetiled(map, t.zy, t.zyDx, t.zyDy, l.x, true).xyz * 2.0 - 1.0;
    vec3 ty = sampleDetiled(map, t.xz, t.xzDx, t.xzDy, l.y, true).xyz * 2.0 - 1.0;
    vec3 tz = sampleDetiled(map, t.xy, t.xyDx, t.xyDy, l.z, true).xyz * 2.0 - 1.0;
    return triplanarBlendNormal(tx, ty, tz, n, w);
  }

  // Общее чтение тройки (нормаль/AO/tint-diffuse) для ОДНОГО набора крупной
  // шкалы (родного или steep) — тело идентично прежнему коду ветки fade1,
  // параметризовано сэмплерами набора. Гейты AO/diffuse — те же
  // uDetailLayerGates.x/y, общие на оба набора (свойство слоя, не зоны).
  // t/w/l не параметризованы по зоне — зона не меняет домен адресации (см.
  // докстроку чанка, «ЗОНЫ МАТЕРИАЛА»), только сами карты. t — готовый
  // TriplanarUv, посчитанный ДО ветвления по маске (см. applyTerrainDetail) —
  // сама функция dFdx/dFdy не считает.
  void sampleDetailSet(
    sampler2D nor, sampler2D arm, sampler2D diff, vec2 norm, TriplanarUv t, vec3 w, vec3 l, vec3 nLocal,
    out vec3 nOut, out float aoOut, out vec3 tintOut, out float roughnessOut
  ) {
    nOut = triplanarNormalDetiled(nor, t, nLocal, w, l);

    // AO и шероховатость — один сэмпл ARM (R/G каналы): AO относительно
    // СВОЕГО среднего (norm.y), модуляция ±, кламп 2 — гард от битой
    // статистики; канал G — шероховатость, сырое [0,1] (R — AO, B — металл),
    // читает блеск льда хоста.
    aoOut = 1.0;
    roughnessOut = 1.0;
    if (uDetailLayerGates.x > 0.0) {
      vec3 armSample = triplanarArmDetiled(arm, t, w, l);
      aoOut = mix(1.0, clamp(armSample.r * norm.y, 0.0, 2.0), uDetailAoInfluence);
      roughnessOut = clamp(armSample.g, 0.0, 1.0);
    }

    // Диффуз тоже нормирован к своему среднему (norm.x, среднее слоя = 1).
    tintOut = vec3(1.0);
    if (uDetailLayerGates.y > 0.0) {
      vec3 diffuseDetail = clamp(triplanarAlbedoDetiled(diff, t, w, l) * norm.x, 0.0, 2.0);
      float lum = dot(diffuseDetail, vec3(0.2126, 0.7152, 0.0722));
      tintOut = mix(vec3(lum), diffuseDetail, uDetailSaturation) * uDetailBrightness;
    }
    #ifdef USE_ROCK_DETAIL
      // Когда тайл сжимается до нескольких пикселей, отдельные камни
      // сливаются, а крупный рисунок альбедо повторяется рядами. Оценка
      // площади пикселя по трём проекциям учитывает и скользящий ракурс.
      vec3 dx = vec3(t.xyDx, t.zyDx.x);
      vec3 dy = vec3(t.xyDy, t.zyDy.x);
      float small = smoothstep(0.017, 0.079, sqrt(length(cross(dx, dy))));
      tintOut = mix(tintOut, vec3(1.0), 0.84 * small);
      aoOut = mix(aoOut, 1.0, 0.66 * small);
      nOut = normalize(mix(nOut, nLocal, 0.42 * small));
    #endif
  }

  void applyTerrainDetail(inout vec3 nLocal, inout vec3 albedoMul, inout float occlusion, vec3 detailPos, vec3 detailPos2, float viewDistance, float slopeTan, float talusCoverage, inout float roughness) {
    // Пороги фейда — ручки пер-тела в метрах дистанции, сконвертированные
    // в юниты на CPU (см. докстрока чанка и TerrainShader.uDetailFadeRange).
    float fade1 = 1.0 - smoothstep(uDetailFadeRange.x, uDetailFadeRange.y, viewDistance);
    float fade2 = uDetailLayerGates.z * (1.0 - smoothstep(uDetailFadeRange.z, uDetailFadeRange.w, viewDistance));

    if (max(fade1, fade2) > 0.0) {
      // Веса трипланара — от нормали после slope-карты и полосы (до
      // наклона деталью), не от домена адресации карт: на стенах проекция
      // сверху (по dirLocal) растягивала деталь 1.4–2.2× — nLocal
      // мип-фильтрована, веса непрерывны.
      vec3 w = triplanarWeights(nLocal);

      // Непрерывный индекс варианта — один раз на проекционную ось, делится
      // всеми четырьмя картами обеих шкал (см. «Экономика» в докстроке чанка).
      // Домен — detailPos (крупная шкала); ячейка vnoise — 4 тайла (0.25),
      // решётка хеша mod 256 — вместе 1024 = WRAP_TILES, шов k·W не виден.
      vec3 l = vec3(
        8.0 * vnoise(0.25 * (detailPos.zy * uDetailScale)),
        8.0 * vnoise(0.25 * (detailPos.xz * uDetailScale)),
        8.0 * vnoise(0.25 * (detailPos.xy * uDetailScale))
      );

      // Текстурные градиенты — здесь, СРАЗУ после w/l, в однородном потоке:
      // ДО ветки по маске зон (пиксельная частота ветвления — там UB dFdx
      // под дивергентным потоком был ВИДИМ, мип-волоски вдоль изоконтуров
      // m = STEEP_EPS/1-EPS) и ДО fade1/fade2 (там UB почти безвреден, но
      // выносим единообразно — см. докстроку чанка). Обе шкалы — свой домен,
      // считаются здесь безусловно, даже если соответствующий fade окажется
      // < 0 ниже (дешёвая ALU, не текстурная выборка).
      #ifdef USE_ROCK_DETAIL
        if (uDetailScale > 0.0) detailPos += rockDetailBend(detailPos * uDetailScale, l) / uDetailScale;
      #endif
      TriplanarUv uvBig = triplanarUvFor(detailPos, uDetailScale);
      TriplanarUv uvSmall = triplanarUvFor(detailPos2, uDetailScale2);

      if (fade1 > 0.0) {
        // Маска зон: камень на крутом. breakup переиспользует l.z (домен и
        // ось те же — detailPos.xy·uDetailScale, см. l выше) делением на 8
        // (обратное домножению в определении l) — ни второго vnoise, ни
        // новых текстурных выборок. uSteepGate — множитель прямо в маске
        // (рулинг): выключенный/неполный steep-набор даёт m ≡ 0 и код ниже
        // сваливается в единственную ветку m < STEEP_EPS — родной набор,
        // как до этой задачи. Без slope-карты slopeTan = 0 (см. вызывающую
        // сторону, TerrainShaderTemplate) — тот же эффект.
        float m = uSteepGate * smoothstep(uSteepMask.x, uSteepMask.y, slopeTan + uSteepMask.z * (l.z / 8.0 - 0.5));
        #if defined(USE_TERRAIN_ICE) && defined(USE_TERRAIN_BOULDER)
          // Freshly calved ice keeps the native frost grain on its vertical faces.
          m = 0.0;
        #endif
        // Loose deposits cover the lower riser. Fine granular normal remains;
        // the large dune normal is reduced beneath the transported material.
        m *= 1.0 - talusCoverage;

        vec3 nNative, nSteep;
        float aoNative, aoSteep;
        vec3 tintNative, tintSteep;
        float rNative, rSteep;

        if (m < STEEP_EPS) {
          // Вне зоны — читается ровно один (родной) набор.
          sampleDetailSet(uDetailNorMap, uDetailArmMap, uDetailDiffMap, uDetailTintNorm, uvBig, w, l, nLocal, nNative, aoNative, tintNative, rNative);
          nNative = normalize(mix(nNative, nLocal, 0.8 * talusCoverage));
          tintNative = mix(tintNative, vec3(1.0), 0.8 * talusCoverage);
          nLocal = normalize(nLocal + uDetailNormalScale * fade1 * (nNative - nLocal));
          occlusion *= mix(1.0, aoNative, fade1);
          albedoMul *= mix(vec3(1.0), tintNative, fade1);
          roughness = mix(1.0, rNative, fade1);
        } else if (m > 1.0 - STEEP_EPS) {
          // Только steep — симметрично ветке выше.
          sampleDetailSet(uSteepNorMap, uSteepArmMap, uSteepDiffMap, uSteepTintNorm, uvBig, w, l, nLocal, nSteep, aoSteep, tintSteep, rSteep);
          tintSteep *= uSteepTint;
          nLocal = normalize(nLocal + uDetailNormalScale * fade1 * (nSteep - nLocal));
          occlusion *= mix(1.0, aoSteep, fade1);
          albedoMul *= mix(vec3(1.0), tintSteep, fade1);
          roughness = mix(1.0, rSteep, fade1);
        } else {
          // Полоса перехода: оба набора (бюджет — см. докстроку чанка).
          // Обе альтернативы читаются относительно одной базовой нормали;
          // покрытие смешивает материалы, сила/fade накладывают результат.
          // AO/tint/шероховатость — не направления, обычный mix(a, b, m).
          sampleDetailSet(uDetailNorMap, uDetailArmMap, uDetailDiffMap, uDetailTintNorm, uvBig, w, l, nLocal, nNative, aoNative, tintNative, rNative);
          nNative = normalize(mix(nNative, nLocal, 0.8 * talusCoverage));
          tintNative = mix(tintNative, vec3(1.0), 0.8 * talusCoverage);
          sampleDetailSet(uSteepNorMap, uSteepArmMap, uSteepDiffMap, uSteepTintNorm, uvBig, w, l, nLocal, nSteep, aoSteep, tintSteep, rSteep);
          tintSteep *= uSteepTint;
          vec3 nBlended = normalize(mix(nNative, nSteep, m));
          nLocal = normalize(nLocal + uDetailNormalScale * fade1 * (nBlended - nLocal));

          occlusion *= mix(1.0, mix(aoNative, aoSteep, m), fade1);
          albedoMul *= mix(vec3(1.0), mix(tintNative, tintSteep, m), fade1);
          roughness = mix(1.0, mix(rNative, rSteep, m), fade1);
        }
      }

      if (fade2 > 0.0) {
        // Своя точная позиция мелкого слоя (detailPos2, W2 ≠ W1) — не ratio
        // от крупной, свой TriplanarUv (uvSmall, посчитан выше вместе с
        // uvBig). l переиспользован из крупной шкалы (см. докстроку чанка) —
        // своего vnoise для мелкой шкалы нет.
        vec3 nDetail2 = triplanarNormalDetiled(uDetailNor2Map, uvSmall, nLocal, w, l);
        nLocal = normalize(nLocal + uDetailNormalScale * fade2 * (nDetail2 - nLocal));
        // The same fine UVs/variants as the grain normal, with already-computed
        // gradients. No color fetch outside the apron or before its map loads.
        #ifdef USE_TERRAIN_TALUS
        if (uTalusGate * talusCoverage > STEEP_EPS) {
          vec3 gravel = clamp(triplanarAlbedoDetiled(uTalusDiffMap, uvSmall, w, l) * uTalusTintNorm, 0.0, 2.0);
          float lum = dot(gravel, vec3(0.2126, 0.7152, 0.0722));
          gravel = mix(vec3(lum), gravel, uDetailSaturation) * uDetailBrightness;
          albedoMul *= mix(vec3(1.0), gravel, talusCoverage * fade2);
        }
        #endif
      }
    }
  }
`
