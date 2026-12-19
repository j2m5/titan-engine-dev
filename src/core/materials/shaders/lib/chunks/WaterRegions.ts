/** Same dot test as waterRegion() in terrain/waterRegions.ts, including both poles. */
export const waterRegionFunctions = `
  #ifdef WATER_REGION_COUNT
    uniform vec4 uWaterCaps[WATER_REGION_COUNT];
    bool inWaterRegion(vec3 direction) {
      for (int i = 0; i < WATER_REGION_COUNT; ++i) {
        vec4 cap = uWaterCaps[i];
        if (dot(cap.xyz, direction) >= cap.w) return true;
      }
      return false;
    }
  #endif
`
