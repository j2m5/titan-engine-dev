import type { Color, Vector4 } from 'three'

/** Snapshot of the current far receiver's authored lighting policy, not new settings. */
export interface SceneCloudLightSettings {
  /** Body-local source in scene units and its scene-linear, exposure-adjusted light. */
  planetshine?: { source: Vector4; light: Color }
  ambient: number
  ambientSunRef: number
  sunTintEnabled: boolean
  skyAmbientEnabled: boolean
  sunTintStrength: number
  skyAmbientStrength: number
  bottomRadiusKm: number
  topRadiusKm: number
  datumRadiusKm: number
  sunAngularRadius: number
}

/** Shared by the far map and calibrated terrestrial source light. Eclipse is applied by their caller. */
export const sceneCloudLightGLSL = `
const float sceneCloudSunRampStart = -0.08;
// Broad illumination of cloud tops. The solar shadow atlas faces the star,
// so its visibility does not attenuate this independent diffuse source.
vec3 sceneCloudPlanetLight(vec3 up, float muS, float radius, vec4 source, vec3 light) {
  if (source.w <= 0.0 || muS >= 0.32) return vec3(0.0);
  vec3 offset = source.xyz - radius * up;
  float dist = max(length(offset), source.w);
  float width = source.w / dist;
  float incidence = dot(up, offset) / dist;
  float rim = max(width - abs(incidence), 0.0);
  float diffuse = max(incidence, 0.0) + rim * rim / (4.0 * width);
  return light * (0.38 * diffuse * (1.0 - smoothstep(0.0, 0.32, muS)));
}
vec3 sceneCloudSkyLight(float muS, vec3 tint, float ambientSunRef, vec3 skyTint, float skyStrength) {
  vec3 sky = clamp(muS / max(ambientSunRef, 1e-3), 0.0, 1.0) * tint;
  return mix(sky, skyTint, skyStrength);
}
void sceneCloudSplitLight(float muS, vec3 tint, vec3 sky, vec3 lightColor,
  float lambert, float ambientSetting, out vec3 direct, out vec3 ambient) {
  float sun = max(muS, 0.0);
  direct = tint * lightColor * mix(smoothstep(sceneCloudSunRampStart, 0.25, muS), sun, lambert);
  ambient = lambert * ambientSetting * sky * (1.0 - sun);
}
`
