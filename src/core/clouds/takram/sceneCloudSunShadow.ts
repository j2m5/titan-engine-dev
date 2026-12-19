import { replaceExactlyOnce } from '@/core/clouds/appearance/cloudAppearanceShader'

/** Integrate from a lit sample to the start of its shadow-map tail. */
export function adaptSceneCloudSunShadow(shader: string, sceneReference = true): string {
  // A local ray spans a fraction of a cloud cell. Blend physical lengths
  // with the same extinction weights used for overlapping layers' colors.
  const span = shader.includes('// cloud forms begin') ? 'dot(media.weight, cloudThickness) * 0.4' : '1200.0'
  if (!sceneReference) {
    // Giant cloud floors sit tens of kilometres below their broken roof.
    // Jitter the single BSM lookup over the projected penumbra. Temporal
    // reconstruction integrates the edge, with no second shadow fetch.
    const read = 'return readShadowOpticalDepth(uv, distanceToTop, distanceOffset, cascadeIndex);'
    shader = replaceExactlyOnce(
      shader,
      read,
      `float path = distanceToTop - distanceOffset;
    if (path > 30000.0) {
      // The first row of the orthographic cascade maps metres to clip
      // units. Convert a small diffuse cone to UV and bound it at grazing.
      mat4 m = shadowMatrices[cascadeIndex];
      float scale = length(vec3(m[0].x, m[1].x, m[2].x)) * 0.5;
      float spread = smoothstep(30000.,84000.,path) * min(scale * path * .016, 4.5 * shadowTexelSize.x);
      float phase = interleavedGradientNoise(gl_FragCoord.xy + temporalJitter * resolution) * PI2
                  + .0013 * path;
      uv += spread * vec2(cos(phase),sin(phase));
    }
    ${read}`,
      'scene cloud',
      'distant deck penumbra'
    )
  }
  // Match the receiver's last-cascade fade. The upstream selector
  // projects the far slice indefinitely beyond its fitted frustum.
  shader = replaceExactlyOnce(
    shader,
    'return cascadeIndex >= 0\n    ? sampleShadowOpticalDepthPCF(',
    `float viewDistance = -(viewMatrix * vec4(worldPosition, 1.0)).z;
  float fade = 1.0 - smoothstep(0.8 * shadowFar, shadowFar, viewDistance);
  return cascadeIndex >= 0 && fade > 0.0
    ? fade * sampleShadowOpticalDepthPCF(`,
    'scene cloud',
    'last shadow cascade'
  )
  shader = replaceExactlyOnce(
    shader,
    'float opticalDepth = marchOpticalDepth(',
    `float opticalDepth = sceneCloudMarchSunOpticalDepth(${span},`,
    'scene cloud',
    'sun optical-depth call'
  )
  shader = replaceExactlyOnce(
    shader,
    'float sunRayDistance = 0.0;',
    `// Both terms of the reference direct-light mix are exactly zero below this limit.
      // Keep the ambient light and primary density march, but avoid their unused solar shadows.
      bool sceneCloudDirectSun = ${sceneReference ? 'dot(surfaceNormal, sunDirection) > min(sceneCloudSunRampStart, 0.0)' : 'true'};
      float sunRayDistance = 0.0;`,
    'scene cloud',
    'direct sun eligibility'
  )
  shader = replaceExactlyOnce(
    shader,
    '        maxIterationCountToSun,',
    '        sceneCloudDirectSun ? maxIterationCountToSun : 0,',
    'scene cloud',
    'night sun sample budget'
  )
  shader = replaceExactlyOnce(
    shader,
    'if (height < shadowTopHeight) {\n        // Obtain the optical depth from BSM at the ray position.',
    'if (height < shadowTopHeight && sceneCloudDirectSun) {\n        // Obtain the optical depth from BSM at the ray position.',
    'scene cloud',
    'night sun shadow-map tail'
  )
  return replaceExactlyOnce(
    shader,
    'vec4 marchClouds(',
    `
float sceneCloudMarchSunOpticalDepth(
  const float localSpan,
  const vec3 rayOrigin,
  const vec3 rayDirection,
  const int maxIterationCount,
  const float mipLevel,
  const float jitter,
  out float rayDistance
) {
  rayDistance = 0.0;
  // Keep the existing distance LOD, including its zero-sample far field, within the quality budget.
  int iterationCount = min(maxIterationCount, int(max(0.0,
    remap(mipLevel, 0.0, 1.0, float(maxIterationCount + 1), 1.0) - jitter)));
  if (iterationCount <= 0) return 0.0;

  // Clip against the outer shell even when the local region is very thick.
  // maxHeight also covers layers that do not cast a shadow map.
  float distanceToTop = raySphereSecondIntersection(
    rayOrigin, rayDirection, vec3(0.0), bottomRadius + maxHeight);
  float marchLength = min(localSpan, max(0.0, distanceToTop));
  float stepSize = marchLength / (exp2(float(iterationCount)) - 1.0);
  float opticalDepth = 0.0;
  for (int i = 0; i < iterationCount; ++i) {
    // Midpoint quadrature keeps smooth extinction stable as primary-ray jitter changes.
    // Geometric intervals concentrate samples toward the current cloud point.
    vec3 position = (rayDistance + stepSize * 0.5) * rayDirection + rayOrigin;
    vec2 uv = getGlobeUv(position);
    float height = length(position) - bottomRadius;
    WeatherSample weather = sampleWeather(uv, height, mipLevel);
    MediaSample media = sampleMedia(weather, position, uv, mipLevel, jitter);
    opticalDepth += media.extinction * stepSize;
    rayDistance += stepSize;
    stepSize *= 2.0;
  }
  // The BSM tail begins at the end of the integrated intervals, not the last jittered sample.
  rayDistance = marchLength;
  return opticalDepth;
}
vec4 marchClouds(`,
    'scene cloud',
    'sun optical-depth function'
  )
}
