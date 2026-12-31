import { terrainCoastFunctions } from './chunks/TerrainCoast'
import { planetshineHorizon } from './chunks/Planetshine'
import { rainforestFunctions } from './chunks/Rainforest'
import { waterRegionFunctions } from './chunks/WaterRegions'
import { ShaderProps } from '@/core/materials/shaders/AbstractShader'
import { TERRAIN_PATCH_SEGMENTS } from '@/core/terrain/cubeSphere'
import { ShaderChunk, Uniform, UniformsUtils, Vector2, Vector3 } from 'three'
import { AppUniformsChunk } from './chunks'
import { boulderShadowFunctions, boulderShadowUniforms } from './chunks/BoulderShadow'
import { terrainIceFunctions } from './chunks/TerrainIce'
import { terrainLandformFunctions, terrainLandformShared } from './chunks/TerrainLandforms'
import { terrainOrbitalImpactFunctions } from './chunks/TerrainOrbitalImpacts'
import { proceduralStyleChunk } from './chunks/ProceduralSurface'
import { surfaceWeatheringFunctions, terrainProceduralFunctions } from './chunks/TerrainProcedural'
import { basinDetailFunctions } from './chunks/ProceduralBasins'
import {
  planetSurfaceComposite,
  planetSurfaceDefaultUniforms,
  planetSurfaceDirectGain,
  planetSurfaceDirectLight,
  planetSurfaceFragmentFunctions,
  planetSurfaceFragmentOutput,
  planetSurfaceFragmentPars,
  planetSurfaceFragmentPrologue,
  planetSurfaceDiffuse,
  planetSurfaceLightBegin,
  planetSurfaceRingShadowPars,
  planetSurfaceVaryings,
  planetSurfaceVertexLight,
  planetSurfaceVertexOutputs,
  planetSurfaceVertexPars
} from './chunks/PlanetSurfaceCommon'

const terrainUniforms = {
  // slope-карта: R/G — уклон, B — полость
  bumpMap: new Uniform(null),
  // Множитель декода slope-карты (чанк SlopeNormal)
  bumpScale: new Uniform(0),
  uDetailDiffMap: new Uniform(null),
  uDetailNorMap: new Uniform(null),
  uDetailArmMap: new Uniform(null),
  uDetailNor2Map: new Uniform(null),
  uDetailScale: new Uniform(0),
  uDetailScale2: new Uniform(0),
  uDetailNormalScale: new Uniform(1),
  uDetailSaturation: new Uniform(0.15),
  uDetailBrightness: new Uniform(1),
  uDetailAoInfluence: new Uniform(0.5),
  uDetailLayerGates: new Uniform(new Vector3(0, 0, 0)),
  uCavityStrength: new Uniform(0),
  // Ближний слой тени рельефа (USE_TERRAIN_SHADOW): вес 0 — плитки нет
  uNearTile: new Uniform(null),
  uNearTileManualFilter: new Uniform(true),
  uNearTileCenter: new Uniform(new Vector3(1, 0, 0)),
  uNearTileEast: new Uniform(new Vector3(0, 0, -1)),
  uNearTileNorth: new Uniform(new Vector3(0, 1, 0)),
  uNearTileTexelMeters: new Uniform(64),
  uNearTileTexels: new Uniform(512),
  uNearTileWeight: new Uniform(0),
  uNearShadowMaxDistMeters: new Uniform(8000),
  uNearCameraXY: new Uniform(new Vector2(0, 0)),
  uNearCameraFadeMeters: new Uniform(new Vector2(6500, 9000)),
  uBodyRadiusMeters: new Uniform(0)
}

/**
 * Поверхность на патчах кубосферы (TerrainSphere): UV попиксельно из
 * направления, slope-карта, деталь, средняя полоса, тени, иней, мокрая кромка.
 * Стриминговые слои по-прежнему гейтятся своими дефайнами.
 */
export const TerrainShaderTemplate: ShaderProps = {
  uniforms: UniformsUtils.merge([planetSurfaceDefaultUniforms, terrainUniforms, AppUniformsChunk.ringShadowUniforms]),
  vertexShader: `
    ${planetSurfaceVertexPars}

    // Атрибуты normal и uv сняты из геометрии патча: направление вершины —
    // из RTC-позиции и центра патча, uv фрагментник считает сам.
    // Инстансный атрибут: один элемент на патч (см. TerrainPatchPool).
    attribute vec3 patchCenter;
    // Геоморф (TerrainPatchGroup): смещение вершины к форме родителя (RTC) и
    // инстансная доля 0..1; без морф-пула их значения — defaultAttributeValues
    // материала (нули), иначе three читает общий generic-слот GL
    attribute vec3 morphDelta;
    attribute float patchMorph;
    #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
      varying float vPatchSkirt;
    #endif

    #ifdef USE_TERRAIN_DETAIL
      // Домен детальных текстур: тело-локальная позиция минус k·W
      // (detailWrap.ts) = position + смещение патча center − k·W — без
      // квантования float32 единичного направления.
      attribute vec3 detailOrigin;
      attribute vec3 detailOrigin2;
      varying vec3 vDetailPos;
      varying vec3 vDetailPos2;
    #endif

    #if defined(USE_TERRAIN_MACRO_DETAIL) || defined(USE_WATER_EDGE) || defined(USE_TERRAIN_FROST) || defined(USE_TERRAIN_DETAIL)
      // Высота КАРТЫ в вершине (метры над референсом, без полосы B) — фаза
      // террас, мокрая кромка берега и линия инея
      attribute float height;
      varying float vHeightMeters;
    #endif

    #ifdef USE_TERRAIN_MACRO_DETAIL
      // Геометрия полосы B в вершине: x — высота полосы / maxAmplitude,
      // y — доля октав уровня, взвешенная огибающей (1 — полоса здесь есть вся)
      attribute vec2 midShade;
      varying vec2 vMidShade;
      attribute vec2 midShadeParent;
    #endif

    #ifdef USE_SLOPE
      // Наклон геометрии средней полосы B (tan в базисе T/B SlopeNormal) —
      // домешивается в декод slope-карты во фрагменте
      attribute vec3 midTilt;
      varying vec3 vMidTilt;
      attribute vec3 midTiltParent;
    #endif

    void main() {
      // геоморф: 0 — своя форма, 1 — форма родителя (TerrainPatchGroup)
      float morphT = smoothstep(0.0, 1.0, patchMorph);
      vec3 morphedPosition = position + morphDelta * morphT;
      #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
        // buildPatchIndex располагает юбку после сетки. У обоих треугольников
        // стенки хотя бы одна вершина ниже кромки, у поверхности таких нет.
        vPatchSkirt = gl_VertexID >= ${(TERRAIN_PATCH_SEGMENTS + 1) ** 2} ? 1.0 : 0.0;
      #endif

      ${planetSurfaceVertexLight}

      // Радиальное направление вершины в системе тела — из RTC-позиции и центра патча
      vec3 vertexDir = normalize(morphedPosition + patchCenter);
      #ifdef USE_DISC_MATERIAL
        // Начало координат патча смещено относительно центра тела.
        vDiscDistance = length((modelViewMatrix * vec4(-patchCenter, 1.0)).xyz);
      #endif

      ${planetSurfaceVertexOutputs}

      #ifdef USE_TERRAIN_DETAIL
        vDetailPos = position + detailOrigin;
        vDetailPos2 = position + detailOrigin2;
      #endif

      #if defined(USE_TERRAIN_MACRO_DETAIL) || defined(USE_WATER_EDGE) || defined(USE_TERRAIN_FROST) || defined(USE_TERRAIN_DETAIL)
        vHeightMeters = height;
      #endif

      #ifdef USE_TERRAIN_MACRO_DETAIL
        vMidShade = mix(midShade, midShadeParent, morphT);
      #endif

      #ifdef USE_SLOPE
        vMidTilt = mix(midTilt, midTiltParent, morphT);
      #endif

      ${ShaderChunk['logdepthbuf_vertex']}
    }
  `,
  fragmentShader: `
    ${planetSurfaceFragmentPars}
    uniform float uTerrainCoverage;
    #if defined(USE_LOGARITHMIC_DEPTH_BUFFER) && !defined(USE_TERRAIN_BOULDER)
      varying float vPatchSkirt;
    #endif

    #ifdef USE_TERRAIN_BOULDER
      varying vec3 vBoulderNormal;
      varying vec4 vBoulderState;
      #if defined(USE_ROCK_DETAIL) && !defined(USE_TERRAIN_MACRO_DETAIL)
        ${terrainLandformShared}
      #endif
    #endif

    // slope-карта (R/G — уклон, B — полость), множитель декода (чанк SlopeNormal), сила полости
    uniform sampler2D bumpMap;
    uniform float bumpScale;
    uniform float uCavityStrength;

    ${planetSurfaceVaryings}

    #ifdef USE_SLOPE
      // Наклон геометрии средней полосы B — домешивается в декод slope-карты
      varying vec3 vMidTilt;
      #include <slopeNormalUniforms>
      #include <slopeNormalFunctions>
    #endif

    // Развёртка из направления: рельеф и облачный слой
    #include <terrainUvFunctions>
    ${waterRegionFunctions}
    #ifdef WATER_REGION_COUNT
      bool terrainInsideBasin;
    #endif

    // Тень рельефа: та же карта высот, читает uBodyRadiusUnits выше
    #ifdef USE_TERRAIN_SHADOW
      #include <terrainShadowMarchUniforms>
      #include <terrainShadowMarchFunctions>
      #include <terrainNearShadowFunctions>
      ${planetshineHorizon}
    #endif

    ${planetSurfaceFragmentFunctions}
    #ifdef USE_BOULDER_SHADOW
      ${boulderShadowUniforms}
      ${boulderShadowFunctions}
    #endif

    #ifdef USE_TERRAIN_DETAIL
      varying vec3 vDetailPos;
      varying vec3 vDetailPos2;
      #include <terrainDetailUniforms>
      #include <triplanarDetailFunctions>
      #include <terrainDetailFunctions>
    #endif

    #if defined(USE_TERRAIN_MACRO_DETAIL) || defined(USE_WATER_EDGE) || defined(USE_TERRAIN_FROST) || defined(USE_TERRAIN_DETAIL)
      varying float vHeightMeters;
    #endif

    #ifdef USE_WATER_EDGE
      // Мокрая кромка берега: уровень воды тела и ширина/потемнение полосы
      uniform float uWaterLevelMeters;
      uniform float uWetBandMeters;
      uniform float uWetDarken;
      #define WET_GLOSS 0.6
    #endif

    #ifdef USE_TERRAIN_FROST
      // Иней: сила, линия (x — высота, y — ширина, z — понижение к полюсу, w — к полюсу на склоне), предел уклона, цвет
      uniform float uFrostStrength;
      uniform vec4 uFrostLine;
      uniform float uFrostSlopeMax;
      uniform vec3 uFrostColor;
    #endif

    // Средняя полоса детали рельефа: километровый fbm под текселем диффуза
    #ifdef USE_TERRAIN_MACRO_DETAIL
      // Геометрия полосы B в вершине (см. вершинник): x — высота полосы в долях
      // максимальной амплитуды, y — доля октав уровня, взвешенная огибающей
      varying vec2 vMidShade;
      #include <noiseFunctions>
      #include <terrainMacroDetailUniforms>
      #include <terrainMacroDetailFunctions>
      #if defined(USE_BASIN_RELIEF) && !defined(USE_TERRAIN_BOULDER)
        uniform vec3 uFieldOffset;
        ${proceduralStyleChunk}
        #ifdef USE_TERRAIN_DETAIL
          ${surfaceWeatheringFunctions}
        #endif
      #endif
      #ifdef USE_WATER_EDGE
        ${terrainCoastFunctions}
      #endif
      #ifdef USE_TERRAIN_ICE
        ${terrainLandformShared}
        #ifdef USE_TERRAIN_MACRO_DETAIL
          ${terrainIceFunctions}
        #endif
      #else
        ${terrainLandformFunctions}
      #endif
      #ifdef USE_TERRAIN_IMPACTS
        ${terrainOrbitalImpactFunctions}
      #endif
      #if defined(USE_BASIN_RELIEF) && !defined(USE_TERRAIN_BOULDER)
        ${basinDetailFunctions}
        ${terrainProceduralFunctions}
      #endif
    #endif

    ${rainforestFunctions}
    ${planetSurfaceRingShadowPars}

    // Блинн-Фонг + френель Шлика (F0 воды 0.02): блеск мокрой кромки берега
    float blinnPhongGlint(vec3 normal, vec3 lightDirection, vec3 viewDir) {
      vec3 halfVec = normalize(lightDirection + viewDir);
      float specComp = pow(max(dot(normal, halfVec), 0.0), 64.0);
      float fresnel = 0.02 + 0.98 * pow(1.0 - clamp(dot(normal, viewDir), 0.0, 1.0), 5.0);
      return specComp * fresnel;
    }

    #ifdef USE_TERRAIN_GLINT
      // Блеск льда: нормированный Блинн–Фонг по шероховатости слоя детали, Френель льда
      uniform float uIceGlintStrength;
      #define ICE_GLINT_F0 0.018
      float terrainIceGlint(vec3 normal, vec3 lightDirection, vec3 viewDir, float roughness) {
        float gloss = 1.0 - clamp(roughness, 0.0, 1.0);
        float power = mix(8.0, 512.0, gloss * gloss);
        vec3 halfVec = normalize(lightDirection + viewDir);
        // dot(V, halfVec) может округлиться выше 1 (V≈L, float32) — без верхнего
        // клампа степень 5 получает отрицательное основание, pow даёт NaN (ANGLE/D3D)
        float fresnel = ICE_GLINT_F0 + (1.0 - ICE_GLINT_F0) * pow(1.0 - clamp(dot(viewDir, halfVec), 0.0, 1.0), 5.0);
        // нормировка (p+8)/8π рассчитана на домножение на N·L
        return (power + 8.0) / 25.1327412 * pow(max(dot(normal, halfVec), 0.0), power) * fresnel * gloss * gloss * max(dot(normal, lightDirection), 0.0);
      }
    #endif

    void main() {
      ${planetSurfaceFragmentPrologue}
      #if defined(USE_LOGARITHMIC_DEPTH_BUFFER) && !defined(USE_TERRAIN_BOULDER)
        // Вблизи поверхности глубина стенки и грунта округляется в один
        // разряд. Сдвиг юбки чуть больше шага D24 оставляет грунт сверху
        // при любом порядке отрисовки, а в зазоре по-прежнему видна стенка.
        if (vPatchSkirt > 0.0 && vIsPerspective > 0.0) gl_FragDepth += 1.25 / 16777215.0;
      #endif
      float wetEdge = 0.0;
      float glintEdge = 0.0;
      float terrainRoughness = 1.0; // шероховатость слоя детали; дальше слоя — матово
      #ifdef USE_TERRAIN_ICE
        float icePolish = 0.0;
      #endif

      // UV из направления, попиксельно: вершинная развёртка равнопромежуточной
      // текстуры на кубосфере вырождается у полюсов. Чанк общий с водой —
      // береговая линия совпадает тексель-в-тексель (см. докблок terrainUvFunctions).
      vec3 dirLocal = normalize(vLocalDir);
      #ifdef WATER_REGION_COUNT
        terrainInsideBasin = inWaterRegion(dirLocal);
      #endif
      vec2 uv = terrainUv(dirLocal);
      ${planetSurfaceDiffuse}
      // Пертурбация нормали — в системе тела; normalMatrix применяется ровно
      // один раз, после всех слоёв (с поворотом коммутирует: она ортогональна
      // с точностью до масштаба, normalize его снимает).
      vec3 nLocal = dirLocal;
      #ifdef USE_TERRAIN_BOULDER
        // Opaque coverage avoids transparent sorting and keeps depth correct during the fade.
        float coverageThreshold = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
        if (vBoulderState.w < 0.0 || vBoulderState.x <= coverageThreshold) discard;
        nLocal = normalize(vBoulderNormal);
        #ifdef USE_ROCK_DETAIL
          #ifdef USE_TERRAIN_ICE
            float cap = smoothstep(0.0, 0.86, dot(nLocal, dirLocal)) * vBoulderState.z;
            float luminance = dot(diffuseSample, vec3(0.2126, 0.7152, 0.0722));
            vec3 fresh = mix(vec3(0.58, 1.04, 1.62), vec3(1.25, 1.38, 1.48), cap);
            diffuseSample = mix(diffuseSample, vec3(luminance), 0.65) * fresh;
          #else
            if (uLandformAxis.w == 1.0) diffuseSample *= mix(vec3(1.0), vec3(0.70, 0.65, 0.63), uImpactMinerals.y);
            if (uLandformAxis.w == 2.0) diffuseSample = sandRockColor(diffuseSample, 0.08);
            if (uLandformAxis.w == 3.0) diffuseSample *= vec3(0.67, 0.63, 0.72);
          #endif
          // Отражённого света и светлой пыли меньше у основания камня.
          // Уступы с открытой нижней гранью передают единицу в .w.
          float buried = 1.0 - smoothstep(0.0, 0.32, vBoulderState.w);
          occlusion *= 1.0 - 0.38 * buried;
          albedoMul *= 1.0 - 0.23 * buried;
        #endif
        albedoMul *= vBoulderState.y;
        occlusion *= mix(0.72, 1.0, vBoulderState.z);
      #endif
      // Восток попиксельно, из точного dirLocal (интерполяция varying'ом
      // закручивала TBN у полюса); длина ∝ cos(широты) — от неё полюсный гард чанков.
      vec3 eastLocal = cross(vec3(0.0, 1.0, 0.0), dirLocal);

      // tan уклона карты для маски зон детали и инея; без slope-карты 0 — steep-зона закрыта
      float terrainSlopeTan = 0.0;
      #ifdef USE_TERRAIN_BOULDER
        terrainSlopeTan = 2.0;
      #endif
      #ifdef USE_SLOPE
        // perturbNormalFromSlope отдаёт декодированный вектор уклона КАРТЫ
        // (наклон полосы B открывал бы камень вдоль её гребней)
        vec2 terrainMapSlopeVec;
        nLocal = perturbNormalFromSlope(nLocal, eastLocal, uv, vMidTilt, terrainMapSlopeVec);
        terrainSlopeTan = length(terrainMapSlopeVec);
      #endif

      #if defined(USE_BASIN_RELIEF) && !defined(USE_TERRAIN_BOULDER)
        // As the vertex tilt becomes resolvable it already includes the
        // broad walls. Only reconstruct the part removed by the mesh filter.
        float basinWeight = 1.0;
        #if defined(USE_ROCK_DETAIL) && defined(USE_SLOPE)
          basinWeight -= terrainTiltWeight(dirLocal);
        #endif
        nLocal = normalize(nLocal - basinSlope(dirLocal, uv, basinWeight));
      #endif

      #ifdef USE_CAVITY
        // Полость — канал B slope-карты (scripts/lib/cavityMap.ts): плюс — гребень,
        // минус — яма. Декод без SLOPE_RANGE (контракт канала, slopeMapEncode.ts).
        // Пишется в occlusion (затенение), не в альбедо.
        float cavity = (texture2D(bumpMap, uv).z * 255.0 - 128.0) / 127.0;
        occlusion *= clamp(1.0 + uCavityStrength * cavity, 0.0, 2.0);
      #endif

      // Единичное НА солнце в системе тела — общий вход тени облаков, марша тени
      // рельефа и тени уступов террас
      vec3 sunLocal = -normalize(vLocalLightDirection);
      // Доля прямого света за тенью уступов террас (средняя полоса); 1 — свет
      float terraceShadow = 1.0;
      float outcropSlope = 0.0;

      #ifdef USE_TERRAIN_MACRO_DETAIL
        // Данные рельефа читает хост: чанк не сэмплит slope-карту. Канал B —
        // только под USE_CAVITY (без гейта карта может быть без полости).
        vec4 macroSlopeSample = texture2D(bumpMap, uv);
        // Гейт форм склона — по уклону КАРТЫ: с наклоном полосы B он
        // открывался бы на холмистых равнинах (террасы как горизонтали)
        vec2 macroMapSlope = (macroSlopeSample.xy * 255.0 - 128.0) * (uSlopeRange / 127.0);
        vec2 macroSlope = macroMapSlope * (1.0 + vMidTilt.z) + vMidTilt.xy;
        #ifdef USE_ROCK_DETAIL
          macroSlope = mix(macroMapSlope, macroSlope, terrainTiltWeight(dirLocal));
        #endif
        float macroCavity = 0.0;
        #ifdef USE_CAVITY
          macroCavity = (macroSlopeSample.z * 255.0 - 128.0) / 127.0;
        #endif
        applyTerrainMacroDetail(nLocal, albedoMul, occlusion, terraceShadow, dirLocal, eastLocal, sunLocal, macroSlope, length(macroMapSlope), macroCavity, diffuseUv, length(vViewPosition));
        #ifdef USE_TERRAIN_IMPACTS
          applyOrbitalImpacts(nLocal, diffuseSample, dirLocal, length(macroMapSlope), length(vViewPosition));
        #endif
        #ifdef USE_TERRAIN_ICE
          applyIceRelief(nLocal, diffuseSample, occlusion, outcropSlope, icePolish, dirLocal,
                         length(macroSlope), length(macroMapSlope), length(vViewPosition));
        #else
          vec3 acrossSlope = (macroMapSlope.x * cross(dirLocal, eastLocal) - macroMapSlope.y * eastLocal)
                           / max(length(eastLocal), 1e-4);
          applyTerrainLandforms(nLocal, diffuseSample, occlusion, outcropSlope, dirLocal,
                                length(macroSlope), length(vViewPosition), acrossSlope);
        #endif
        #if defined(USE_BASIN_RELIEF) && !defined(USE_TERRAIN_BOULDER)
          vec3 dx = dFdx(dirLocal), dy = dFdy(dirLocal);
          float pixel = max(sqrt(length(cross(dx, dy))), 0.45 * max(length(dx), length(dy)));
          applyProceduralRock(nLocal, diffuseSample, dirLocal, length(macroMapSlope), pixel);
          resolveBasinWalls(nLocal, diffuseSample, dirLocal, pixel, basinWeight);
        #endif
      #endif

      #ifdef USE_RAINFOREST
        diffuseSample = rainforestAlbedo(diffuseSample, dirLocal, discPixel, terrainSlopeTan);
      #endif
      #ifdef USE_WATER_EDGE
        // Мокрая кромка: полоса над уровнем воды темнеет (ниже уреза — дно под
        // мелкой водой, тоже мокрое); гейт по дистанции — тот же fade полосы
        float hAbove = vHeightMeters - uWaterLevelMeters;
        #ifdef WATER_REGION_COUNT
          if (!terrainInsideBasin) hAbove = uWetBandMeters;
        #endif
        #ifdef USE_TERRAIN_MACRO_DETAIL
          #ifdef WATER_REGION_COUNT
            if (terrainInsideBasin)
          #endif
          diffuseSample = terrainCoast(diffuseSample, dirLocal, hAbove, terrainSlopeTan,
                                       length(vViewPosition), clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.1, 1.0));
        #endif
        wetEdge = (1.0 - smoothstep(0.0, uWetBandMeters, hAbove)) * (1.0 - smoothstep(uMacroFadeRange.x, uMacroFadeRange.y, length(vViewPosition)));
        albedoMul *= 1.0 - uWetDarken * wetEdge;
        // глинт только в полосе ±W у уреза: глубже блик суши под водой давал бы второй белый блик
        glintEdge = wetEdge * smoothstep(-uWetBandMeters, 0.0, hAbove);
      #endif

      #ifdef USE_TERRAIN_DETAIL
        #ifdef USE_TERRAIN_BOULDER
        float talusCoverage = 0.0;
        #else
        float talusCoverage = terrainBedrockTalus(dirLocal, vHeightMeters, terrainSlopeTan, length(vViewPosition));
        #endif
        // Выходы породы открывают камень только у текстур. Иней и осыпь привязаны к уклону карты.
        float mapSlopeTan = terrainSlopeTan;
        terrainSlopeTan = max(terrainSlopeTan, outcropSlope);
        #if defined(USE_ROCK_DETAIL) && !defined(USE_TERRAIN_BOULDER)
          vec3 reliefNormal = nLocal;
          vec3 reliefColor = albedoMul;
        #endif
        applyTerrainDetail(nLocal, albedoMul, occlusion, vDetailPos, vDetailPos2, length(vViewPosition), terrainSlopeTan, talusCoverage, terrainRoughness);
        #if defined(USE_TERRAIN_ICE) && defined(USE_TERRAIN_BOULDER) && defined(USE_ROCK_DETAIL)
          terrainRoughness = mix(0.27, 0.74, cap);
        #endif
        #if defined(USE_ROCK_DETAIL) && !defined(USE_TERRAIN_BOULDER)
          // Карты зёрен и крупной породы дополняют склон. На косом свету
          // полный наклон обеих шкал давал чёрную рябь в законе реголита.
          float exposure = smoothstep(0.26, 0.65, terrainSlopeTan);
          #ifdef USE_TERRAIN_ICE
            float detailWeight = mix(0.27, 0.49, exposure);
            terrainRoughness = mix(terrainRoughness, 0.23, icePolish);
          #elif defined(USE_REGOLITH)
            float detailWeight = mix(0.33, 0.31, exposure);
          #else
            float detailWeight = mix(0.82, 0.74, exposure);
            #ifdef USE_TERRAIN_MACRO_DETAIL
              // Пылевой покров сглаживает зерно. Обнажённые породы сохраняют
              // собственную шероховатость и трещины из детальных карт.
              if (uLandformAxis.w == 2.0) detailWeight = mix(0.34, 0.72, exposure);
            #endif
          #endif
          nLocal = normalize(mix(reliefNormal, nLocal, detailWeight));
          #ifdef USE_TERRAIN_ICE
            albedoMul = mix(reliefColor, albedoMul, 0.41 + 0.13 * exposure);
          #else
            albedoMul = mix(reliefColor, albedoMul, 0.82 - 0.12 * exposure);
          #endif
        #endif
        terrainSlopeTan = mapSlopeTan;
      #endif

      occlusion = clamp(occlusion, 0.0, 2.0); // гребни cavity × AO детали уходят выше 2 — единый потолок перед светом

      // Единственный переход тело-локальной нормали в view-пространство
      normal = normalize(normalMatrix * nLocal);

      #if defined(USE_BOULDER_SHADOW) && defined(USE_BINARY_SUN)
        // В цикле по звёздам ANGLE/D3D11 обнуляет производные для поправки на наклон поверхности.
        float primaryBoulderVisibility = boulderShadowVisibility(-vViewPosition);
        float secondaryBoulderVisibility = 1.0;
        if (uSecondaryStarRadius > 0.0) secondaryBoulderVisibility = boulderShadowVisibility(-vViewPosition, true);
      #endif

      ${planetSurfaceLightBegin}

      #ifdef USE_BINARY_SUN
        sunLocal = localSun;
        if (companion) terraceShadow = secondaryTerraceShadow;
      #endif

      #if defined(USE_REGOLITH) && defined(USE_ROCK_DETAIL) && (defined(USE_TERRAIN_MACRO_DETAIL) || defined(USE_TERRAIN_BOULDER))
        NdotLraw = filterRegolithIncidence(NdotLraw, sunElevation, length(vViewPosition) * uLandformMeters);
        #if defined(USE_BASIN_RELIEF) && !defined(USE_TERRAIN_BOULDER)
          // A distant pixel covers many faces around the shadow boundary.
          float twilight = smoothstep(0.00006, 0.00060, pixel);
          float spread = max(0.0, 0.22 - abs(NdotLraw));
          if (spread > 0.0) NdotLraw = mix(NdotLraw, max(0.0, NdotLraw) + spread * spread / 0.88, twilight);
        #endif
      #endif

      ${planetSurfaceDirectGain}
      // тень уступов террас — как тень рельефа, только прямой свет
      directGain *= terraceShadow;

      #ifdef USE_TERRAIN_SHADOW
        // только прямой свет; при N·L ≤ 0 mix ниже даёт directGain нулевой вес — марш не платится
        if (NdotLraw > 0.0) terrainShadow = mix(1.0, terrainShadowMarch(dirLocal, sunLocal), uTerrainShadowStrength);
        // ближний слой (плитка у камеры): ветка по юниформу однородна, при весе 0 terrainShadow прежний
        if (NdotLraw > 0.0 && uNearTileWeight > 0.0) {
          float nearWeight = terrainNearShadowWeight(dirLocal);
          if (nearWeight > 0.0) terrainShadow = min(terrainShadow, mix(1.0, terrainNearShadowMarch(dirLocal, sunLocal), nearWeight));
        }
        directGain *= terrainShadow;
      #endif

      #ifdef USE_BOULDER_SHADOW
        #ifdef USE_BINARY_SUN
          float boulderVisibility = companion ? secondaryBoulderVisibility : primaryBoulderVisibility;
        #else
          float boulderVisibility = boulderShadowVisibility(-vViewPosition);
        #endif
        directGain *= boulderVisibility;
        terrainShadow *= boulderVisibility;
      #endif
      ${planetSurfaceDirectLight}

      #if defined(USE_ROCK_DETAIL) && (defined(USE_TERRAIN_MACRO_DETAIL) || defined(USE_TERRAIN_BOULDER))
        // Участок в тени уступа всё ещё освещён небом и соседними стенами.
        // Сохраняем часть уже рассчитанного рассеянного света, когда только
        // прямой свет перекрыт, даже у нормали, направленной точно на солнце.
        #ifdef USE_TERRAIN_BOULDER
          // У выступов затенение у основания уже учтено в рассеянном свете.
          float bounce = 1.0;
        #elif defined(USE_BASIN_RELIEF)
          float bounce = 0.56;
        #else
          float bounce = 0.56 * (1.0 - smoothstep(14000.0, 55000.0, length(vViewPosition) * uLandformMeters));
        #endif
        lit += ambient * (bounce * min(directWeight, 1.0) * (1.0 - terrainShadow));
      #endif

      #ifdef USE_TERRAIN_FROST
        // Иней — цвет, не затенение: линия опускается к полюсу и на склонах, обращённых к полюсу
        float frostSinLat = dirLocal.y;
        float frostPole = frostSinLat >= 0.0 ? 1.0 : -1.0;
        float frostFacing = terrainSlopeTan > 1e-6 ? dot(-terrainMapSlopeVec / terrainSlopeTan, vec2(0.0, frostPole)) * smoothstep(0.0, 0.1, terrainSlopeTan) : 0.0;
        float frostLineH = uFrostLine.x - uFrostLine.z * abs(frostSinLat) - uFrostLine.w * max(frostFacing, 0.0);
        float frostMask = uFrostStrength * smoothstep(frostLineH - 0.5 * uFrostLine.y, frostLineH + 0.5 * uFrostLine.y, vHeightMeters)
                        * (1.0 - smoothstep(0.7 * uFrostSlopeMax, uFrostSlopeMax, terrainSlopeTan));
        surfaceAlbedo = mix(surfaceAlbedo, uFrostColor, frostMask);
      #endif

      ${planetSurfaceComposite}

      #ifdef USE_WATER_EDGE
        // Блеск мокрой кромки — тот же глинт без карты, силой WET_GLOSS
        finalColor += glintEdge * blinnPhongGlint(normal, lightDirection, viewDir) * WET_GLOSS
                    * smoothstep(0.0, 0.15, NdotLraw) * ringShadowFactor * terrainShadow * sceneCloudSunVisibility * eclipse;
      #endif

      #ifdef USE_TERRAIN_GLINT
        // лёд блестит, снег (шероховатость ≈ 1) и дальний план — нет
        finalColor += terrainIceGlint(normal, lightDirection, viewDir, terrainRoughness) * uIceGlintStrength
                    * smoothstep(0.0, 0.15, NdotLraw) * ringShadowFactor * terrainShadow * sceneCloudSunVisibility * eclipse;
      #endif

      ${planetSurfaceFragmentOutput}
      #ifndef USE_TERRAIN_BOULDER
        // Если касательный луч теряет большую часть света, яркость границы
        // задаёт следующий проход атмосферы. Поправка до него дала бы тёмный ободок.
        #ifdef USE_SUN_TINT
          gl_FragColor.a += uTerrainCoverage * step(0.5, atmoTransmittanceToTop(uAtmoDatumRadius, 0.0).g);
        #else
          gl_FragColor.a += uTerrainCoverage;
        #endif
      #endif
    }
  `
}
