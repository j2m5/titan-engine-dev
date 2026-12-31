import { WATER_REFLECTION_VIEW_METERS, WATER_REFLECTION_REACH_METERS } from '@/core/terrain/waterReflectionBounds'
import { waterBankFunctions } from './TerrainCoast'

// Use the shoreline height field across the grid/shell transition. The
// search radius falls off with distance, independent of which mesh is active.
export const waterCoastReflection = /* glsl */ `
  #ifdef USE_WATER_GRID
    uniform sampler2D uWaterTerrainMap;
    uniform float uWaterReflectionCeiling;
    ${waterBankFunctions}

    #ifdef SCENE_CLOUD_NEAR
      uniform mat4 projectionMatrix;
      uniform sampler2D sceneCloudReflection;
      uniform float sceneCloudReflectionRadius;

      // Intersect the reflected ray with the lowest cloud layer. Project into
      // the live premultiplied overlay of this camera, fading to the atmospheric
      // sky near the viewport boundary and for rays below the horizon.
      vec3 waterCloudSky(vec3 sky, vec3 up, vec3 ray, float dist, float roughness) {
        float rise = dot(up, ray);
        float radius = uFoamRadiusMeters;
        float delta = sceneCloudReflectionRadius - radius;
        if (radius <= 0.0 || delta <= 0.0 || rise <= 0.0 || dist > 10000.0) return sky;
        float h = delta * (sceneCloudReflectionRadius + radius);
        float b = radius * rise;
        float t = h / (sqrt(b * b + h) + b);
        vec3 viewPoint = normalMatrix * ray * t - vViewPosition * WATER_METERS_PER_UNIT;
        vec4 clip = projectionMatrix * vec4(viewPoint, 1.0);
        if (clip.w <= 0.0) return sky;
        vec2 uv = 0.5 + 0.5 * clip.xy / clip.w;
        vec2 edge = min(uv, 1.0 - uv);
        float weight = smoothstep(0.0, 0.12, min(edge.x, edge.y)) * smoothstep(0.008, 0.075, rise)
                     * (1.0 - smoothstep(1800.0, 10000.0, dist)) * (1.0 - smoothstep(0.10, 0.33, roughness));
        if (weight <= 0.0) return sky;
        vec4 cloud = textureLod(sceneCloudReflection, uv, 0.0);
        return max(vec3(0.0), sky + weight * (cloud.rgb - sky * cloud.a));
      }
    #endif

    float waterReflectTerrain(inout vec3 sky, vec3 up, vec3 ray, vec3 sun, vec3 direct, vec3 ambient,
                              float depth, float roughness, float viewDistance) {
      float rise = dot(up, ray);
      float reach = (1.0 - smoothstep(0.65, 0.9, rise)) * (1.0 - smoothstep(7500.0, ${WATER_REFLECTION_VIEW_METERS.toFixed(1)}, viewDistance));
      float high = min(uWaterReflectionCeiling, 65535.0 * uWaterHeightDecode.y - uWaterHeightDecode.x);
      #ifdef USE_SHORE_RELIEF
        // Both limits describe the DEM. A shoal can rise above either one.
        high += uShoreRelief.y;
      #endif
      if (high <= 0.0 || uFoamRadiusMeters <= 0.0 || reach <= 0.0) return 0.0;
      // Reflected rays bent below the mean surface see the horizon between swells.
      ray += up * max(0.0, 0.001 - rise);
      rise = max(rise, 0.001);
      float curvature = max(0.0, 1.0 - rise * rise) / (2.0 * uFoamRadiusMeters);
      float blur = clamp(0.55 * roughness, 0.003, 0.09);
      vec3 start = uWaterGrid.w > 0.0 ? vDetailPos * WATER_METERS_PER_UNIT
                                      : (up - uWaterGrid.xyz) * uFoamRadiusMeters;
      float end = min(${WATER_REFLECTION_REACH_METERS.toFixed(1)}, uFoamRadiusMeters * 0.085);
      float t = min(55.0, end * 0.001);
      float lastGap = max(depth, 0.0), lastT = 0.0;
      float occlusion = 0.0, hit = 0.0;
      for (int stepIndex = 0; stepIndex < 13; ++stepIndex) {
        float elevation = t * (rise + curvature * t);
        if (elevation > high || t > end) break;
        float unused;
        float gap = waterGridSample(start + ray * t, false, unused).x + elevation;
        float coverage = smoothstep(0.0, blur, -gap / t);
        if (coverage > occlusion) {
          float crossing = mix(lastT, t, clamp(lastGap / max(0.001, lastGap - gap), 0.0, 1.0));
          hit = mix(hit, crossing, (coverage - occlusion) / coverage);
          occlusion = coverage;
          if (occlusion >= 1.0) break;
        }
        lastT = t;
        lastGap = gap;
        t *= 1.84;
      }
      if (occlusion <= 0.0) return 0.0;
      vec3 point = start + ray * hit;
      vec3 radial = normalize(uWaterGrid.xyz + point / uFoamRadiusMeters);
      vec3 east = vec3(radial.z, 0.0, -radial.x);
      float cosLat = length(east);
      east /= max(cosLat, 1e-6);
      float cell;
      vec2 slope = waterGridSample(point, true, cell).yz / max(vec2(1.0), uSlopeTexelMeters * vec2(cosLat, 1.0));
      vec3 landNormal = normalize(radial - slope.x * east + slope.y * cross(radial, east));
      vec2 uv = vec2(fract(atan(radial.z, -radial.x) / (2.0 * PI)), 0.5 + asin(clamp(radial.y, -1.0, 1.0)) / PI);
      vec3 ground = textureLod(uWaterTerrainMap, uv, 0.0).rgb;
      ground = waterBank(ground, hit * (rise + curvature * hit), length(slope), viewDistance + hit, 0.0);
      vec3 land = ground * (ambient + direct * max(0.0, dot(landNormal, sun)));
      float weight = reach * occlusion * exp(-hit * 0.000034);
      sky = mix(sky, land, weight);
      return weight;
    }
  #endif
`
