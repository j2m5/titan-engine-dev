import { waterHeightFunctions } from './WaterBathymetry'
import { waterPacketFunctions } from './WaterOcean'
import { waterOctaveFilter } from './WaterOctaves'
import { waterBreakerFunctions, waterPatternFunctions, waterRunupFunctions } from './WaterSurf'

export const waterGridUniforms = /* glsl */ `
  uniform vec4 uWaterGrid; // body-local up, radius in metres (0 for remote patches)
  uniform vec3 uWaterGridEast;
  uniform vec3 uWaterGridOrigin;
  uniform vec4 uWaterGridCell; // integer cell and fractional offset below the camera
  varying float vWaterRunup;
`

// Work in texture cells relative to the camera. Forming a normalized UV first
// loses metres on a large globe. The meridian correction is rho - along, written
// without cancellation, so it remains accurate even looking down from 5 m.
export const waterGridColumn = /* glsl */ `
  float gridAngle(float a, float b) {
    if (b <= 0.0 || abs(a) > b * 0.05) return a == 0.0 && b == 0.0 ? 0.0 : atan(a, b);
    float t = a / b, t2 = t * t;
    return t * (1.0 - t2 * (1.0 / 3.0 - t2 * 0.2));
  }

  vec3 waterGridSample(vec3 base, bool withSlope, out float minCellDepth) {
    vec3 pole = uWaterGrid.xyz;
    vec3 east = uWaterGridEast;
    float x = dot(base, east), y = dot(base, cross(pole, east));
    float r = uFoamRadiusMeters + dot(base, pole);
    float c = length(pole.xz);
    float along = r * c - y * pole.y;
    float rho = length(vec2(along, x));
    float extra = along > 0.0 ? x * x / (rho + along) : rho - along;
    float dLon = gridAngle(x, along);
    float dLat = gridAngle(y - pole.y * extra, r + c * extra);
    vec2 offset = vec2(dLon * 0.5, -dLat) * (uWaterHeightSize / PI);
    vec3 column = waterCellAndSlope(uWaterGridCell.zw + offset, ivec2(uWaterGridCell.xy), withSlope, true, minCellDepth);
    #ifdef USE_SHORE_RELIEF
      // Shared by vertices, foam and the reflected land search.
      waterShoreRelief(normalize(pole + base / uFoamRadiusMeters), column, minCellDepth);
    #endif
    return column;
  }
`

export const waterGridVertex = /* glsl */ `
  ${waterGridUniforms}
  uniform float uTime;
  uniform float uWaterWaveSpeed;
  uniform float uWaterSwell;
  uniform float uWaterPixelAngle;
  uniform vec2 uSlopeTexelMeters;
  uniform float uFoamWavelengthMeters;
  uniform float uFoamPeriod;
  uniform float uFoamRadiusMeters;
  ${waterOctaveFilter}
  ${waterPacketFunctions}
  ${waterHeightFunctions}
  ${waterGridColumn}
  ${waterPatternFunctions}
  ${waterBreakerFunctions}
  ${waterRunupFunctions}

  vec3 waterGridPosition(vec3 samplePoint, out vec3 up, out vec3 detail) {
    vec3 pole = uWaterGrid.xyz;
    vec3 east = uWaterGridEast;
    vec3 north = cross(pole, east);
    float radius = uWaterGrid.w;
    float r2 = dot(samplePoint.xz, samplePoint.xz);
    // Rationalized sag preserves millimetres on a globe thousands of km across.
    float sag = r2 / (radius + sqrt(max(0.0, radius * radius - r2)));
    vec3 base = samplePoint.x * east + samplePoint.z * north - sag * pole;
    up = normalize(pole + base / radius);
    detail = base;
    float height = 0.0;
    float distanceMeters = length((modelViewMatrix * vec4(base / WATER_METERS_PER_UNIT, 1.0)).xyz) * WATER_METERS_PER_UNIT;
    if (distanceMeters < 650.0 && uWaterSwell > 0.0) {
      // Only displace resolved frequencies. Flatten waves at the waterline.
      float minDepth;
      vec3 bed = waterGridSample(base, true, minDepth);
      float shoal = smoothstep(0.0, 9.0, bed.x);
      float fade = 1.0 - smoothstep(250.0, 650.0, distanceMeters);
      float pitch = 1.35 * samplePoint.y;
      vec3 p = uWaterGridOrigin + base;
      vWaterRunup = waterRunup(p, up, bed, minDepth, pitch) * fade;
      height = vWaterRunup + waterOceanSurface(p, up, uTime * uWaterWaveSpeed,
        pitch * east, pitch * north, uWaterSwell).height * fade * shoal;
    }
    // The atmosphere is resolved at pixel centres after the MSAA pass.
    // Back the last partially covered row with water instead of the dark
    // seafloor. Keep the unmodified position for waves, masks and shading.
    vec3 viewUp = mat3(modelViewMatrix) * pole;
    float altitude = -dot(viewUp, modelViewMatrix[3].xyz) * WATER_METERS_PER_UNIT;
    float horizon = sqrt(max(1.0, altitude * (2.0 * radius + altitude)));
    float rim = smoothstep(0.54, 0.96, distanceMeters / horizon);
    height += rim * min(0.003, 1.18 * uWaterPixelAngle) * distanceMeters;
    return base + up * height;
  }
`
