import { ShaderProps } from '@/core/materials/shaders/AbstractShader'
import { ShaderChunk, Uniform, UniformsUtils } from 'three'
import { AppUniformsChunk } from './chunks'
import { zonalFlowFunctions } from './chunks/GiantZonalFlow'
import { discBandFunctions } from './chunks/DiscBands'
import { rainforestFunctions } from './chunks/Rainforest'
import { waterColorUniforms } from './waterColorUniforms'
import { WATER_FAR_ALPHA2 } from './chunks/waterOctavesMath'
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

const sphereUniforms = {
  specularMap: new Uniform(null),
  ...waterColorUniforms(),
  // Блик воды на сфере — тот же закон, что у водной оболочки (waterGlintFunctions):
  // α² при всех погасших октавах и множитель; значения ставит шейдер по данным тела
  uWaterFarAlpha2: new Uniform(WATER_FAR_ALPHA2),
  uWaterGlintGain: new Uniform(1)
}

/**
 * Поверхность на SphereGeometry: гиганты и твёрдые тела, пока карта высот не
 * загружена. Диффуз по вершинному vUv, деталь облаков гиганта, блик воды.
 */
export const SphereSurfaceShaderTemplate: ShaderProps = {
  uniforms: UniformsUtils.merge([planetSurfaceDefaultUniforms, sphereUniforms, AppUniformsChunk.ringShadowUniforms]),
  vertexShader: `
    ${planetSurfaceVertexPars}

    // Вершинная развёртка — только у сферы: рельеф считает uv из направления
    varying vec2 vUv;

    void main() {
      vec3 morphedPosition = position;

      ${planetSurfaceVertexLight}

      // Радиальное направление вершины в системе тела — готовый атрибут normal сферы
      vec3 vertexDir = normal;
      vUv = uv;
      #ifdef USE_DISC_MATERIAL
        vDiscDistance = length(modelViewMatrix[3].xyz);
      #endif

      ${planetSurfaceVertexOutputs}

      ${ShaderChunk['logdepthbuf_vertex']}
    }
  `,
  fragmentShader: `
    ${planetSurfaceFragmentPars}

    // Маска «океан/суша» блика воды (USE_SPECULAR)
    uniform sampler2D specularMap;

    #ifdef USE_GIANT_DETAIL
      #include <giantDetailUniforms>
    #endif

    ${planetSurfaceVaryings}
    varying vec2 vUv;


    ${planetSurfaceFragmentFunctions}

    ${planetSurfaceRingShadowPars}

    // Деталь облаков гиганта: чанку нужен snoise(vec3) — шум только под этим гейтом
    #if defined(USE_GIANT_DETAIL) || defined(USE_DISC_BANDS)
      #include <noiseFunctions>
    #endif
    ${rainforestFunctions}
    ${discBandFunctions}
    #ifdef USE_ZONAL_FLOW
      ${zonalFlowFunctions}
    #endif
    #ifdef USE_GIANT_DETAIL
      #include <giantDetailFunctions>
    #endif

    #ifdef USE_SPECULAR
      // Блик воды на сфере: тот же лепесток и та же дальняя шероховатость, что у
      // водной оболочки, под облаками гаснет и тонируется солнцем, как у неё;
      // терминаторный гейт чуть иной (smoothstep по N·L против dayFactor воды)
      uniform float uWaterFarAlpha2;
      uniform float uWaterGlintGain;
      #include <waterGlintFunctions>

      float discWaterMask(vec4 texel) {
        #ifdef USE_OCEAN_DEPTH_MASK
          return texel.a;
        #else
          return texel.r;
        #endif
      }
    #endif
    #ifdef USE_DISC_OCEAN
      uniform vec3 uWaterColor;
      uniform vec3 uWaterFresnelTint;
      uniform float uWaterNightFloor;
    #endif

    void main() {
      ${planetSurfaceFragmentPrologue}

      vec2 uv = vUv;
      #ifdef USE_ZONAL_FLOW
        uv = zonalMapUv(uv);
      #endif

      ${planetSurfaceDiffuse}
      #ifdef USE_RAINFOREST
        diffuseSample = rainforestAlbedo(diffuseSample, discDir, discPixel, 0.0);
      #endif
      #ifdef USE_DISC_BANDS
        discBands(diffuseSample, discDir, uv, discPixel, discWeight);
      #endif

      #ifdef USE_BASIN_RELIEF
        vec3 up = normalize(vLocalDir);
        normal = normalize(normalMatrix * (up - basinSlope(up, uv, 1.0)));
      #endif

      #ifdef USE_GIANT_DETAIL
        // Деталь облаков гиганта под текселем — множитель альбедо
        applyGiantDetail(albedoMul, normalize(vPosition), uv, dot(diffuseSample, vec3(0.2126, 0.7152, 0.0722)), length(vViewPosition));
      #endif

      ${planetSurfaceLightBegin}

      ${planetSurfaceDirectGain}

      ${planetSurfaceDirectLight}

      ${planetSurfaceComposite}

      #ifdef USE_SPECULAR
        // Дорожка океана с орбиты: широкий лепесток по шероховатости погасших
        // октав, маска — specular-карта; гаснет у терминатора, в тени кольца и под
        // облаками, тонируется закатным солнцем (как у водной оболочки).
        float specularIntensity = discWaterMask(texture2D(specularMap, uv));
        vec3 glint = specularIntensity * waterGlintGlsl(normal, lightDirection, viewDir, uWaterFarAlpha2) * uWaterGlintGain
                   * sunTintMix
                   * smoothstep(0.0, 0.15, NdotLraw) * ringShadowFactor * terrainShadow * sceneCloudSunVisibility * eclipse;
        #ifdef USE_DISC_OCEAN
          // Предел глубокой воды из WaterShaderTemplate: волны и шельф
          // меньше пикселя. Фильтрация маски даёт долю воды вдоль берега.
          float fresnel = pow(1.0 - clamp(dot(viewDir, normal), 0.0, 1.0), 5.0);
          vec3 ocean = mix(uWaterColor, uWaterFresnelTint, fresnel);
          ocean *= mix(vec3(uWaterNightFloor), sunTintMix * sceneCloudSunVisibility * eclipse, dayFactor);
          ocean *= ringShadowFactor;
          #ifdef USE_PLANETSHINE
            ocean += mix(uWaterColor, uWaterFresnelTint, fresnel) * reflectedLight;
          #endif
          finalColor = mix(finalColor, ocean, specularIntensity);
          #ifdef USE_LIGHT_TINT
            preGlint = finalColor;
          #endif
        #endif
        finalColor += glint;
      #endif

      ${planetSurfaceFragmentOutput}
    }
  `
}
