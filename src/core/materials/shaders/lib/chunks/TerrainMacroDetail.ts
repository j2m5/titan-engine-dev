/**
 * Средняя полоса детали рельефа (терраформный путь, USE_TERRAIN_MACRO_DETAIL):
 * километровый рельеф под текселем диффуза между текселем (~1–5 км) и
 * 40-метровой шкалой TerrainDetail. fbm из snoiseGrad — нормаль из
 * аналитического градиента; домен dirLocal·R/period бесшовен на сфере.
 * Подчинение данным: амплитуда по |slope| и cavity — оба приходят параметрами
 * от хоста (чанк slope-карту не читает; cavity = 0 без USE_CAVITY), варп домена по
 * производной яркости диффуза вдоль меридиана. Октавы гаснут по экранному
 * следу. Требует #include <noiseFunctions> и объявления diffuseMap и
 * uBodyRadiusUnits хостом до include. Varying vMidShade (геометрия полосы B в
 * вершине) объявляет хост — как vHeightMeters. CPU-зеркало: terrainMacroDetailMath.ts.
 */
export const terrainMacroDetailUniforms = /* glsl */ `
  uniform float uMacroStrength;
  uniform float uMacroNormalScale;
  uniform float uMacroPeriodUnits;
  uniform float uMacroSlopeInfluence;
  uniform float uMacroSlopeRef;
  uniform float uMacroCavityInfluence;
  uniform float uMacroTextureWarp;
  uniform vec2 uMacroFadeRange;
  uniform vec2 uDiffuseTexelSize;
  // uBodyRadiusUnits объявлен ХОСТОМ безусловно (PlanetSurfaceCommon): его же
  // читает тень облаков, живущая вне гейта USE_TERRAIN_MACRO_DETAIL
  uniform float uMacroStreakStrength;
  uniform float uMacroStreakPeriodUnits;
  uniform float uMacroTerraceStrength;
  uniform float uMacroTerraceStepMeters;
  // Гейт форм по АБСОЛЮТНОМУ уклону (tan): x — начало, y — полная сила
  uniform vec2 uMacroStructureSlope;
  // Чарт струй: 1 — фиксированные ориентации (струи не вращаются с током), 0 — прежний, повёрнутый по току
  uniform float uMacroStreakChart;
  // Альбедо полосы B от её геометрии (vMidShade.x); 0 — прежний вид
  uniform float uMidbandShade;
`

export const terrainMacroDetailFunctions = /* glsl */ `
  // Отношение амплитуды рельефа к периоду (см. MACRO_RELIEF_ASPECT в зеркале):
  // 0.03 ≈ 90 м рельефа на 3-км период — стартовое число, приёмка владельца.
  #define MACRO_RELIEF_ASPECT 0.03

  // Направленные формы склона (арка A). Зеркало: terrainMacroDetailMath.ts —
  // менять строго синхронно.
  #define STREAK_STRETCH 6.0
  #define MACRO_RELIEF_ASPECT_STREAK 0.08
  #define STREAK_PLANE_POW 8.0
  #define STREAK_PLANE_MIN_WEIGHT 0.02
  #define TERRACE_WOBBLE 0.7
  #define TERRACE_RISER 0.5
  // Потолок множителя уклона на уступе (1 + k·tp.y ≤ 2.5)
  #define TERRACE_SLOPE_MUL_MAX 2.5
  // Доля профиля в наклоне нормали: ступенчатость при низком солнце держат
  // тени уступов, полный наклон чередовал полосы у линии тени склона
  #define TERRACE_NORMAL_SCALE 0.5
  #define TERRACE_SHADE 0.07
  // Покрытие террас маской fbm: полки пятнами на стене, не сплошной изогипсой
  #define TERRACE_COVER_LO 0.1
  #define TERRACE_COVER_HI 0.4
  // Кромка уступа — максимум профиля: dRise = 1 при r(1 − r) = RISER/6
  #define TERRACE_EDGE_R (0.5 + 0.5 * sqrt(1.0 - 2.0 * TERRACE_RISER / 3.0))
  #define TERRACE_EDGE_PHASE (TERRACE_RISER * TERRACE_EDGE_R)
  #define TERRACE_EDGE_PROFILE (TERRACE_EDGE_R * TERRACE_EDGE_R * (3.0 - 2.0 * TERRACE_EDGE_R) - TERRACE_EDGE_PHASE)
  // Ступень слабее этого k гасит свою тень плавно: без ступени тени нет
  #define TERRACE_SHADOW_K_FADE 0.05

  // Профиль террасы, период 1: уступ — подъём на [0, RISER], площадка —
  // линейный спад. x — значение (0 на концах периода), y — производная по фазе
  vec2 terraceProfile(float phase) {
    float t = fract(phase);
    float r = clamp(t / TERRACE_RISER, 0.0, 1.0);
    float rise = r * r * (3.0 - 2.0 * r);
    float dRise = t < TERRACE_RISER ? 6.0 * r * (1.0 - r) / TERRACE_RISER : 0.0;
    return vec2(rise - t, dRise - 1.0);
  }

  // Угол до ближайшей кромки. В её максимуме dh убывает квадратично,
  // поэтому секущая стремится к 0 по обе стороны смены периода.
  float terraceHorizon(float phase, float profile) {
    float u = fract(TERRACE_EDGE_PHASE - fract(phase));
    return max(TERRACE_EDGE_PROFILE - profile, 0.0) / max(u, 1e-3);
  }

  // Доля отрезка, где линейно интерполированный угловой запас положителен.
  float terraceShadowCoverage(float a, float b) {
    return clamp(max(a, b) / max(abs(a - b), 1e-6), 0.0, 1.0);
  }

  // Тень уступов на площадках ниже (солнце со стороны верха склона): кромка
  // ближайшего уступа выше по склону закрывает луч, если
  // k·(кромка − профиль) > u·max(tgE/s − 1, 0); u — фаза до кромки, tgE —
  // высота солнца в плоскости линии падения, s — уклон. Сюда же попадает
  // самозатенение уступа круче солнца. Доля прямого света: 1 — свет
  float terraceCastShadow(float phase, float profile, float k, float sunUp, float sunUphill, float slopeTan, float phaseFootprint) {
    if (k <= 0.0 || sunUp <= 0.0 || sunUphill <= 1e-4) return 1.0;
    float g = max(sunUp / (sunUphill * max(slopeTan, 1e-4)) - 1.0, 0.0);
    // Максимальная производная профиля: солнце выше неё не закрывает
    // ни одна точка уступа, независимо от ширины фильтра.
    if (g >= k * (1.5 / TERRACE_RISER - 1.0)) return 1.0;
    // Сравниваем углы, а не высоты: прежнее f = k·dh - g·u обращалось
    // в 0 на освещённой кромке (u = dh = 0), рисуя 50 % ложной полутени.
    float f = k * terraceHorizon(phase, profile) - g;
    // Покрытие двух половин следа пикселя: фильтр пересекает смену
    // окклюдера непрерывно. Локальная производная там разрывна и вновь
    // давала тёмную линию. Два дополнительных профиля — только ALU.
    float halfWidth = 0.5 * max(phaseFootprint, 1e-4);
    float left = k * terraceHorizon(phase - halfWidth, terraceProfile(phase - halfWidth).x) - g;
    float right = k * terraceHorizon(phase + halfWidth, terraceProfile(phase + halfWidth).x) - g;
    float shadow = 0.5 * (terraceShadowCoverage(left, f) + terraceShadowCoverage(f, right));
    return 1.0 - shadow * smoothstep(0.0, TERRACE_SHADOW_K_FADE, k);
  }

  // Струи одной плоскости трипланара: uv — координаты плоскости в периодах,
  // d2 — единичная проекция «вниз по склону». x — значение, yz — градиент по uv.
  // Цепное правило при замороженном d2
  vec3 streakPlane(vec2 uv, vec2 d2, float seed) {
    vec2 p2 = vec2(-d2.y, d2.x);
    vec4 n = snoiseGrad(vec3(dot(uv, d2) / STREAK_STRETCH, dot(uv, p2), seed));
    return vec3(n.x, (n.y / STREAK_STRETCH) * d2 + n.z * p2);
  }

  vec2 streakChartDir(int k) {
    return k == 0 ? vec2(1.0, 0.0) : k == 1 ? vec2(0.70710678, 0.70710678) : k == 2 ? vec2(0.0, 1.0) : vec2(-0.70710678, 0.70710678);
  }

  // Чарт с фиксированными ориентациями: базис шума не вращается вместе с током —
  // при |uv| ≈ R/P поворот базиса на δθ сдвигал аргумент на |uv|·δθ, и на стене
  // кратера радиуса r частота вдоль контура росла в R/r раз. Вес — компактный
  // носитель smoothstep(cos45°, 1, |dot|): у границы сектора вес соседней пары
  // точно 0, смена активной пары направлений бесшовна
  vec3 streakChart(vec2 uv, vec2 d2, float seed) {
    float a = atan(d2.y, d2.x);
    if (a < 0.0) a += 3.14159265;
    // ULP-дрожание atan2 у границы сектора: d2 и −d2 обязаны дать один k0
    int k0 = int(min(floor((a + 1e-6) / 0.78539816), 3.0));
    int k1 = k0 < 3 ? k0 + 1 : 0;
    vec2 e0 = streakChartDir(k0);
    vec2 e1 = streakChartDir(k1);
    float w0 = smoothstep(0.70710678, 1.0, abs(dot(d2, e0)));
    float w1 = smoothstep(0.70710678, 1.0, abs(dot(d2, e1)));
    float norm = max(w0 + w1, 1e-6);
    return (w0 * streakPlane(uv, e0, seed + 7.0 * float(k0)) + w1 * streakPlane(uv, e1, seed + 7.0 * float(k1))) / norm;
  }

  // Струи (трипланар, повёрнутый по потоку) + террасы (фаза по высоте).
  // Анизотропия в 3D-домене dir·R/P невозможна (dot(q, d) ≡ 0 на сфере) —
  // отсюда 2D-чарты по осям тела. Внутри нет экранных производных: ветвление
  // по весам плоскостей безопасно. qs — домен струй (след посчитан хостом),
  // contrast/distFade — множители полосы. Гейт — по абсолютному уклону (tan),
  // НЕ по uMacroSlopeRef: тот калибрует амплитуду fbm (p90 уклонов на текселе,
  // ~4.6°) и включал бы формы на любой холмистости; стены кратеров — от ~11°.
  // gateSlopeLen — уклон ТОЛЬКО карты: наклон полосы B (до ~0.13 tan на холмах)
  // в сумме открывал бы гейт на пологих равнинах, и террасы читались бы
  // горизонталями топокарты; slope (с полосой) задаёт лишь направление стока
  void applyMacroSlopeStructures(inout vec3 nLocal, inout vec3 albedoMul, inout float occlusion, inout float terraceShadow, vec3 dirLocal, vec3 eastLocal, vec3 sunLocal, vec2 slope, float gateSlopeLen, float contrast, float distFade, vec3 qs, float streakWeight, float terraceWeight, float terracePhaseFootprint, float fbmValue) {
    float gate = smoothstep(uMacroStructureSlope.x, uMacroStructureSlope.y, gateSlopeLen);
    if (gate <= 0.0) return;
    float slopeLen = length(slope);
    if (slopeLen < 1e-5) return;

    vec3 T = normalize(eastLocal);
    vec3 B = cross(dirLocal, T);
    vec3 slopeVec = slope.x * T + slope.y * B;
    vec3 d = -slopeVec / slopeLen;

    if (uMacroStreakStrength > 0.0 && streakWeight > 0.0) {
      vec3 w3 = pow(abs(dirLocal), vec3(STREAK_PLANE_POW));
      w3 /= max(w3.x + w3.y + w3.z, 1e-6);
      float value = 0.0;
      vec3 g = vec3(0.0);
      // плоскость YZ (нормаль X)
      if (w3.x >= STREAK_PLANE_MIN_WEIGHT) {
        vec2 d2 = d.yz;
        float l = length(d2);
        if (l > 1e-3) {
          vec3 r = uMacroStreakChart > 0.5 ? streakChart(qs.yz, d2 / l, 0.0) : streakPlane(qs.yz, d2 / l, 0.0);
          value += w3.x * r.x;
          g += w3.x * vec3(0.0, r.y, r.z);
        }
      }
      // плоскость ZX (нормаль Y)
      if (w3.y >= STREAK_PLANE_MIN_WEIGHT) {
        vec2 d2 = d.zx;
        float l = length(d2);
        if (l > 1e-3) {
          vec3 r = uMacroStreakChart > 0.5 ? streakChart(qs.zx, d2 / l, 101.0) : streakPlane(qs.zx, d2 / l, 17.0);
          value += w3.y * r.x;
          g += w3.y * vec3(r.z, 0.0, r.y);
        }
      }
      // плоскость XY (нормаль Z)
      if (w3.z >= STREAK_PLANE_MIN_WEIGHT) {
        vec2 d2 = d.xy;
        float l = length(d2);
        if (l > 1e-3) {
          vec3 r = uMacroStreakChart > 0.5 ? streakChart(qs.xy, d2 / l, 211.0) : streakPlane(qs.xy, d2 / l, 31.0);
          value += w3.z * r.x;
          g += w3.z * vec3(r.y, r.z, 0.0);
        }
      }
      vec3 gT = g - dirLocal * dot(g, dirLocal);
      float k = uMacroStreakStrength * gate * contrast * streakWeight;
      nLocal = normalize(nLocal - MACRO_RELIEF_ASPECT_STREAK * k * gT);
      albedoMul *= clamp(1.0 + uMacroStrength * k * value, 0.0, 2.0);
    }

    if (uMacroTerraceStrength > 0.0) {
      // Производная берётся по h; член вобла TERRACE_WOBBLE·∇fbm (~6 % при
      // дефолтах) намеренно опущен
      float terracePhase = vHeightMeters / max(uMacroTerraceStepMeters, 1e-3) + TERRACE_WOBBLE * fbmValue;
      vec2 tp = terraceProfile(terracePhase);
      float cover = smoothstep(TERRACE_COVER_LO, TERRACE_COVER_HI, fbmValue);
      float k = uMacroTerraceStrength * gate * distFade * terraceWeight * cover;
      // площадка (tp.y = −1) положе, уступ круче — модуляция собственного уклона;
      // множитель 1 + m в [0, TERRACE_SLOPE_MUL_MAX]
      float m = clamp(TERRACE_NORMAL_SCALE * k * tp.y, -1.0, TERRACE_SLOPE_MUL_MAX - 1.0);
      nLocal = normalize(nLocal - m * slopeVec);
      // тень уступа — окклюзия формы, не цвет
      occlusion *= max(1.0 - TERRACE_SHADE * k * max(tp.x, 0.0), 0.0);
      // тень кромки на площадке ниже — только прямой свет (хост: directGain)
      terraceShadow = terraceCastShadow(terracePhase, tp.x, k, dot(sunLocal, dirLocal), -dot(sunLocal, d), slopeLen, terracePhaseFootprint);
      #ifdef USE_BINARY_SUN
        if (uSecondaryStarRadius > 0.0) {
          vec3 other = normalize(uSecondaryStar - dirLocal * uBodyRadiusUnits);
          secondaryTerraceShadow = terraceCastShadow(terracePhase, tp.x, k, dot(other, dirLocal), -dot(other, d), slopeLen, terracePhaseFootprint);
          #ifdef USE_ROCK_DETAIL
            secondaryTerraceShadow = mix(1.0, secondaryTerraceShadow, smoothstep(0.0, 0.67, k));
          #endif
        }
      #endif
      #ifdef USE_ROCK_DETAIL
        // Мелкая ступень покрывает лишь часть обнажения. При скользящем
        // свете убывать должна и площадь тени, иначе видны изогипсы.
        terraceShadow = mix(1.0, terraceShadow, smoothstep(0.0, 0.67, k));
      #endif
    }
  }

  // fbm с гашением октав по следу; w — значение, xyz — градиент по домену
  // (snoiseGrad возвращает x = значение, yzw = градиент — см. AsteroidShape.ts)
  vec4 macroFbm(vec3 q, float footprint) {
    vec4 sum = vec4(0.0);
    float norm = 0.0;
    float amplitude = 1.0;
    float frequency = 1.0;
    for (int i = 0; i < 3; i++) {
      float w = 1.0 - smoothstep(0.5, 1.0, footprint * frequency);
      vec4 n = snoiseGrad(q * frequency);
      sum += w * amplitude * vec4(n.yzw * frequency, n.x);
      norm += w * amplitude;
      amplitude *= 0.5;
      frequency *= 2.0;
    }
    // хвост гаснет по норме, а не обрывается
    return (sum / max(norm, 1e-4)) * smoothstep(0.0, 0.25, norm);
  }

  // slope — уклон карты + наклон полосы B (усиление fbm и направление форм);
  // gateSlopeLen — |уклон карты| для гейта форм склона (см. applyMacroSlopeStructures)
  // sunLocal — единичное на солнце в системе тела; terraceShadow — доля прямого
  // света за тенью уступов (1 — свет), хост умножает на неё directGain
  void applyTerrainMacroDetail(inout vec3 nLocal, inout vec3 albedoMul, inout float occlusion, inout float terraceShadow, vec3 dirLocal, vec3 eastLocal, vec3 sunLocal, vec2 slope, float gateSlopeLen, float cavity, vec2 uv, float viewDistance) {
    // След — от гладкого домена ДО варпа и ДО раннего выхода (однородный поток в кваде)
    vec3 q = dirLocal * (uBodyRadiusUnits / max(uMacroPeriodUnits, 1e-6));
    float footprint = length(fwidth(q));

    // Домен и след струй — тоже до всех ранних выходов (однородный поток в кваде).
    // Домен через единичный dir: квант float32 ≈ 0.2 м при периоде 0.5 км;
    // период ниже ~0.2 км вернёт артефакт класса tile-jitter (см. vDetailPos и
    // detailOrigin: TerrainDetail.ts, terrainPatchGeometry.ts)
    vec3 qs = dirLocal * (uBodyRadiusUnits / max(uMacroStreakPeriodUnits, 1e-9));
    float streakWeight = 1.0 - smoothstep(0.5, 1.0, length(fwidth(qs)));

    // След террас по УСТУПУ: шаг фазы на пиксель / RISER; уступ уже ~2 px гасит
    // ступенчатость (модуляцию нормали и тень) — остаётся средний уклон
    float terraceWeight = 1.0 - smoothstep(0.5, 1.0, fwidth(vHeightMeters) / (max(uMacroTerraceStepMeters, 1e-3) * TERRACE_RISER));
    // След фазы на пиксель — ширина сглаживания края тени уступа
    float terracePhaseFootprint = fwidth(vHeightMeters) / max(uMacroTerraceStepMeters, 1e-3);

    float fbmWeight = 1.0 - vMidShade.y;
    #ifdef USE_ROCK_DETAIL
      // Протяжённые борозды и кромки полок становятся параллельными
      // штрихами, когда шаг пикселя близок к ширине самой борозды.
      // Гасим и профиль, и его тень до потери поперечной детализации.
      float resolved = 1.0 - smoothstep(0.019, 0.065, footprint);
      streakWeight *= resolved;
      terraceWeight *= resolved;
      // Часть перепада уже передаёт сама сетка. Оставшийся уступ
      // должен растворяться по вертикальному следу на крутой стене.
      terraceWeight *= (1.0 - 0.55 * vMidShade.y) * (1.0 - smoothstep(0.032, 0.19, terracePhaseFootprint));

      // SlopeNormal отфильтровал часть наклона сетки. Возвращаем эту
      // долю в отфильтрованные октавы fbm, пока видны сами крупные гряды.
      float missing = (1.0 - terrainTiltWeight(dirLocal)) * (1.0 - smoothstep(0.075, 0.40, footprint));
      fbmWeight += 0.78 * vMidShade.y * missing;
    #endif

    float eastLen = length(eastLocal);
    if (eastLen < 1e-4) return; // полюс: тангенс вырожден

    // Ранние выходы до выборок текстур: за концом fade полоса не читается
    float distFade = 1.0 - smoothstep(uMacroFadeRange.x, uMacroFadeRange.y, viewDistance);
    if (distFade <= 0.0) return;

    // uMacroSlopeRef — уклон полной амплитуды: у километровых текселей |slope|
    // на порядок ниже потолка кодировки, нормировка по нему обнуляла бы полосу.
    float s = clamp(length(slope) / uMacroSlopeRef, 0.0, 1.0);
    float gain = (1.0 - uMacroSlopeInfluence + uMacroSlopeInfluence * s) * max(0.0, 1.0 + uMacroCavityInfluence * cavity);
    float contrast = gain * distFade;
    if (contrast <= 0.0) return;

    // Варп по производной яркости диффуза вдоль меридиана: деталь прилипает к пятнам текстуры
    vec3 north = cross(dirLocal, eastLocal);
    float lumUp = dot(texture2D(diffuseMap, uv + vec2(0.0, uDiffuseTexelSize.y)).rgb, vec3(0.2126, 0.7152, 0.0722));
    float lumDown = dot(texture2D(diffuseMap, uv - vec2(0.0, uDiffuseTexelSize.y)).rgb, vec3(0.2126, 0.7152, 0.0722));
    float dLum = lumUp - lumDown;
    q += uMacroTextureWarp * dLum * north;

    vec4 f = macroFbm(q, footprint);
    float h = f.w;

    // Касательная часть градиента (домен ∝ dirLocal, радиальная компонента не наклоняет нормаль)
    vec3 g = f.xyz;
    vec3 gradTangent = g - dirLocal * dot(g, dirLocal);
    // Наклон = (амплитуда/период)·grad: домен в периодах, ∂/∂s = (1/P)·∂/∂q.
    // У наклона и яркости одна доля неразрешённой сеткой детали.
    nLocal = normalize(nLocal - fbmWeight * uMacroNormalScale * MACRO_RELIEF_ASPECT * contrast * gradTangent);

    albedoMul *= clamp(1.0 + uMacroStrength * contrast * h * fbmWeight, 0.0, 2.0);
    // геометрия полосы: гребни светлее, лощины темнее — там же, где бугры
    albedoMul *= clamp(1.0 + uMidbandShade * distFade * vMidShade.x, 0.0, 2.0);

    applyMacroSlopeStructures(nLocal, albedoMul, occlusion, terraceShadow, dirLocal, eastLocal, sunLocal, slope, gateSlopeLen, contrast, distFade, qs, streakWeight, terraceWeight, terracePhaseFootprint, h);
  }
`
