import { rgbCloudMapGLSL } from '@/core/clouds/appearance/rgbCloudMap'
import { sceneCloudLightGLSL } from './sceneCloudLight'

/** Camera-relative inputs project water and its seabed onto one datum and one coverage. */
export const sceneCloudMapGLSL = `
uniform bool sceneCloudFarEnabled, sceneCloudHasFrame;
uniform sampler2D sceneCloudMap, sceneCloudColorMap;
uniform bool sceneCloudMappedColor;
uniform float sceneCloudColorStrength;
uniform mat4 sceneCloudViewToLocal, sceneCloudLocalToPlanet;
uniform float sceneCloudUnitsToMeters, sceneCloudDatumRadiusMeters, sceneCloudShadowHeightMeters, sceneCloudLongitudeOffset;
uniform vec3 sceneCloudCameraMeters, sceneCloudSunDirection, sceneCloudLightColor, sceneCloudColor;
uniform float sceneCloudLambert, sceneCloudAmbient, sceneCloudAmbientSunRef;
uniform int sceneCloudEncoding, sceneCloudChannel;
uniform vec2 sceneCloudInputRange;
uniform float sceneCloudExponent;
uniform bool sceneCloudInvert, sceneCloudEncodedScalar;
${rgbCloudMapGLSL}
${sceneCloudLightGLSL}

vec3 sceneCloudPositionMeters(vec3 viewPositionSceneUnits) {
  return (sceneCloudViewToLocal * vec4(viewPositionSceneUnits * sceneCloudUnitsToMeters, 1.0)).xyz;
}
vec3 sceneCloudDatumDirection(vec3 viewPositionSceneUnits, vec3 radialFallback) {
  if (!sceneCloudHasFrame) return normalize(radialFallback);
  vec3 ray = normalize(mat3(sceneCloudViewToLocal) * viewPositionSceneUnits);
  float b = dot(sceneCloudCameraMeters, ray);
  float c = dot(sceneCloudCameraMeters, sceneCloudCameraMeters) - sceneCloudDatumRadiusMeters * sceneCloudDatumRadiusMeters;
  float discriminant = b * b - c;
  if (discriminant < 0.0) return normalize(radialFallback);
  float root = sqrt(discriminant);
  float t = -b - root;
  if (t < 0.0) t = -b + root;
  if (t < 0.0) return normalize(radialFallback);
  return normalize(mat3(sceneCloudLocalToPlanet) * (sceneCloudCameraMeters + ray * t));
}
vec3 sceneCloudLinearToSrgb(vec3 x) {
  return mix(12.92 * x, 1.055 * pow(max(x, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), x));
}
#if !defined(SCENE_CLOUD_NEAR) && defined(SCENE_CLOUD_FAR_MAP)
vec2 sceneCloudMapUv(vec3 direction) {
  float phi = dot(direction.xz, direction.xz) > 1e-12 ? atan(direction.z, -direction.x) : 0.0;
  return vec2(fract((phi + sceneCloudLongitudeOffset) / PI2), 1.0 - acos(clamp(direction.y, -1.0, 1.0)) / PI);
}
RgbCloudSample sceneCloudWeather(vec2 uv, vec2 dx, vec2 dy) {
  vec4 sampleValue = textureGrad(sceneCloudMap, uv, dx, dy);
  if (sceneCloudEncoding == 1) return decodeRgbCloud(sampleValue.rgb);
  vec3 rgb = sceneCloudEncodedScalar ? sceneCloudLinearToSrgb(sampleValue.rgb) : sampleValue.rgb;
  float scalar = sceneCloudChannel == 0 ? rgb.r : sceneCloudChannel == 1 ? rgb.g :
    sceneCloudChannel == 2 ? rgb.b : sceneCloudChannel == 3 ? sampleValue.a : dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  float coverage = clamp((scalar - sceneCloudInputRange.x) / (sceneCloudInputRange.y - sceneCloudInputRange.x), 0.0, 1.0);
  return RgbCloudSample(pow(sceneCloudInvert ? 1.0 - coverage : coverage, sceneCloudExponent), sceneCloudColor);
}
#endif

vec3 sceneCloudFarComposite(vec3 baseColor, vec3 viewPositionSceneUnits, vec3 radialFallback, vec3 sunFallback) {
  #if !defined(SCENE_CLOUD_NEAR) && defined(SCENE_CLOUD_FAR_MAP)
  if (!sceneCloudFarEnabled) return baseColor;
  #ifdef USE_BODY_FIGURE
    vec3 direction = normalize(radialFallback);
  #else
    vec3 direction = sceneCloudDatumDirection(viewPositionSceneUnits, radialFallback);
  #endif
  vec2 uv = sceneCloudMapUv(direction);
  // Longitude is periodic. A quad crossing 0/1 still covers neighboring texels.
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  dx.x -= round(dx.x);
  dy.x -= round(dy.x);
  RgbCloudSample cloud = sceneCloudWeather(uv, dx, dy);
  #ifdef SCENE_CLOUD_FAR_COLOR
    if (sceneCloudMappedColor) cloud.albedo = mix(vec3(1.0), textureGrad(sceneCloudColorMap, uv, dx, dy).rgb, sceneCloudColorStrength);
  #endif
  vec3 sun = sceneCloudHasFrame ? normalize(mat3(sceneCloudLocalToPlanet) * sceneCloudSunDirection) : normalize(sunFallback);
  #ifdef USE_BODY_FIGURE
    sun = normalize(sunFallback / uBodyAxes);
  #endif
  float muS = dot(direction, sun);
  vec3 tint = vec3(1.0);
  #ifdef USE_SUN_TINT
    tint = mix(vec3(1.0), sunTint(muS), uSunTintStrength);
  #endif
  vec3 skyTint = vec3(0.0);
  float skyStrength = 0.0;
  #if defined(USE_SKY_AMBIENT) && defined(USE_SUN_TINT)
    if (uSkyAmbientStrength > 0.0) {
      skyStrength = uSkyAmbientStrength;
      skyTint = skyAmbientTint(muS);
    }
  #endif
  vec3 sky = sceneCloudSkyLight(muS, tint, sceneCloudAmbientSunRef, skyTint, skyStrength);
  vec3 direct, ambient;
  sceneCloudSplitLight(muS, tint, sky, sceneCloudLightColor, sceneCloudLambert, sceneCloudAmbient, direct, ambient);
  #ifdef USE_BODY_FIGURE
    vec3 visibility = eclipseLight(direction * uBodyRadiusUnits * uBodyAxes);
  #else
    vec3 visibility = eclipseLight(direction * uBodyRadiusUnits);
  #endif
  // From the datum, intersect the sun ray with the top of the cloud shell.
  // Use units of planet radii and the rationalised positive root. Reuse
  // the map footprint at the seam, without moving the authored coverage.
  if (sceneCloudShadowHeightMeters > 0.0 && muS > 0.0) {
    float h = sceneCloudShadowHeightMeters / max(1.0, sceneCloudDatumRadiusMeters);
    float gap = h * (2.0 + h);
    float travel = gap / (muS + sqrt(muS * muS + gap));
    vec2 litUv = sceneCloudMapUv(normalize(direction + sun * travel));
    float ahead = sceneCloudWeather(litUv, dx, dy).coverage;
    float slope = (cloud.coverage - ahead) * smoothstep(0.0, 0.20, muS);
    direct *= 1.0 + clamp(1.05 * slope, -0.56, 0.32);
    baseColor *= 1.0 - 0.56 * max(0.0, -slope) * clamp(visibility, 0.0, 1.0);
  }
  vec3 cloudColor = cloud.albedo * (direct + ambient) * visibility;
  return mix(baseColor, cloudColor, cloud.coverage);
  #else
    return baseColor;
  #endif
}
`
