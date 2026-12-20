import { SpaceScale } from '@/core/constants'
import { latticeNoiseFunctions } from './LatticeNoise'

/** У карты Явина IV облака впечены в цвет. Яркость сохраняет детали высот,
 * а пигмент задаёт поверхность. Облачный слой рисуется отдельно поверх неё. */
export const rainforestFunctions = /* glsl */ `
  #ifdef USE_RAINFOREST
    ${latticeNoiseFunctions}

    float forestNoise(vec3 up, float scale, float pixel) {
      float weight = 1.0 - smoothstep(0.18, 0.56, pixel * scale);
      if (weight <= 0.0) return 0.0;
      return weight * latticeNoise(up * scale + vec3(7.5, 65.2, 13.7));
    }

    vec3 rainforestAlbedo(vec3 source, vec3 up, float pixel, float slope) {
      float luma = discLuma(source);
      #ifdef USE_WATER_EDGE
        float elevation = vHeightMeters - uWaterLevelMeters;
        // На малой высоте terrainCoast различает воду и отмель по исходному RGB.
        float bank = (1.0 - smoothstep(1000.0, 1500.0, elevation))
                   * (1.0 - smoothstep(14000.0, 23000.0, length(vViewPosition) * ${1000 / SpaceScale}));
        if (bank >= 1.0) return source;
      #else
        // До загрузки рельефа оценка высоты нужна только для оттенка суши.
        float elevation = max(0.0, luma - 0.22) * 15700.0 + 5000.0 * smoothstep(0.57, 0.90, luma);
      #endif

      // Пояса и пятна в координатах тела непрерывны на полюсах и стыке карты.
      float basin = forestNoise(up, 6.7, pixel);
      vec3 p = up + basin * vec3(0.013, -0.022, 0.031);
      float valley = forestNoise(p, 26.0, pixel);
      float canopy = forestNoise(latticeRotation * p, 82.0, pixel) + 0.56 * forestNoise(p, 253.0, pixel);
      vec3 q = latticeRotation * up + canopy * vec3(0.00116, 0.00072, -0.00095);
      float folds = forestNoise(q, 628.0, pixel);
      q += folds * vec3(-0.00028, 0.00014, 0.00035);
      float groves = forestNoise(latticeRotation * q, 1820.0, pixel) + 0.68 * forestNoise(q, 5170.0, pixel);
      groves += 0.38 * forestNoise(q.yzx * latticeRotation, 11600.0, pixel);
      float weathering = folds + 0.68 * groves;
      float height = elevation + 2100.0 * valley + 1300.0 * canopy + 880.0 * weathering;
      float humid = smoothstep(-0.84, 0.86, basin + 0.51 * valley + 0.28 * canopy + 0.48 * weathering);
      float ridge = smoothstep(0.065, 0.21, slope);
      float high = smoothstep(5500.0, 14800.0, height);
      vec3 forest = mix(vec3(0.091, 0.211, 0.021), vec3(0.014, 0.082, 0.012), humid);
      forest = mix(forest, vec3(0.106, 0.155, 0.036), high * 0.71);
      vec3 cliffs = mix(vec3(0.131, 0.108, 0.068), vec3(0.306, 0.304, 0.254),
                        smoothstep(13000.0, 21100.0, height));
      float exposed = clamp(ridge * (0.32 + high * 0.58) + smoothstep(12700.0, 17900.0, height), 0.0, 1.0);
      vec3 color = mix(forest, cliffs, exposed);
      color *= clamp(0.90 + 0.28 * canopy + 0.18 * valley + 0.29 * luma + 0.30 * groves, 0.43, 1.48);
      #ifdef USE_WATER_EDGE
        // Светлые наносы в низинах прерываются у крутых берегов.
        float deposit = 1.0 - smoothstep(8.0, 150.0, elevation + 95.0 * weathering);
        deposit *= (1.0 - smoothstep(0.025, 0.108, slope)) * smoothstep(-40.0, 0.0, elevation);
        color = mix(color, vec3(0.218, 0.194, 0.077), deposit * 0.57);
        color = mix(color, source, bank);
      #endif
      return color;
    }
  #endif
`
