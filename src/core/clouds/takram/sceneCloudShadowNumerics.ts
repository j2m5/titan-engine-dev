import type { CloudsEffect } from '@takram/three-clouds'
import type { CloudLayerConfig } from '@/core/clouds/CloudConfig'
import { replaceExactlyOnce } from '@/core/clouds/appearance/cloudAppearanceShader'

// The scene owns both consumers of this FP16 shadow array. A power
// of two preserves relative precision and gives over 2,000 km of range.
// Extinction, ray offsets and the actual world positions stay in metres.
export const SHADOW_DEPTH_METERS = 32
const unit = SHADOW_DEPTH_METERS.toFixed(1)

export function setSceneCloudShadowRange(clouds: CloudsEffect, layers: readonly CloudLayerConfig[]): void {
  let top = -Infinity,
    base = Infinity
  for (const layer of layers) {
    if (!layer.castsShadow || layer.extinctionPerMeter <= 0) continue
    base = Math.min(base, layer.baseAltitudeMeters)
    top = Math.max(top, layer.baseAltitudeMeters + layer.thicknessMeters)
  }
  // Cover even an oblique path through the stack, using the existing
  // iteration budget. The shader still fits its actual steps to the chord.
  clouds.shadow.maxStepSize = Math.max(1000, (3 * (top - base)) / clouds.shadow.maxIterationCount)
}

export function adaptSceneCloudShadowRead(source: string): string {
  const sample = 'vec4 shadow = texture(shadowBuffer, vec3(uv, float(cascadeIndex)));'
  return replaceExactlyOnce(source, sample, `${sample}\n  shadow.r *= ${unit};`, 'scene cloud shadow', 'decode depth')
}

/** Keep NaN ray intervals out of shadow history. A live isnan check also makes
 * ANGLE/D3D compile this kernel with IEEE strictness. At planetary coordinates its
 * separately linked programs otherwise produced different shadow results
 * from identical inputs. Keep the check in the shared cascade, before packing.
 */
export function adaptSceneCloudShadowNumerics(source: string): string {
  const anchor = 'vec3 rayOrigin = rayNear * rayDirection + sunPosition;'
  source = replaceExactlyOnce(
    source,
    anchor,
    `if (any(isnan(vec2(rayNear, rayFar)))) {
    outputColor = vec4(0.0);
    outputDepthVelocity = vec3(0.0);
    return;
  }
  ${anchor}`,
    'scene cloud shadow numerics',
    'ray interval'
  )
  // Accumulate offsets around the first occupied sample. This preserves
  // signed single-hit depths exactly, including the history marker -1.
  source = replaceExactlyOnce(
    source,
    'float weightedDistanceSum = 0.0;',
    'float weightedDistanceSum = 0.0, firstOccupied = 0.0;',
    'scene cloud shadow numerics',
    'first occupied sample'
  )
  // Match the camera's opacity-weighted depth. Weighting by remaining
  // sunlight places the shadow front at the thinnest high veil. For tiny
  // optical depths 1-exp(-tau) can round to zero even on occupied rays.
  source = replaceExactlyOnce(
    source,
    /transmittanceIntegral \*= exp\(-media\.extinction \* stepSize\);\s*weightedDistanceSum \+= rayDistance \* transmittanceIntegral;\s*transmittanceSum \+= transmittanceIntegral;/g,
    `float tau = media.extinction * stepSize;
        float through = exp(-tau);
        float intercepted = transmittanceIntegral * (tau < 0.0001 ? tau : 1.0 - through);
        if (sampleCount == 0) firstOccupied = rayDistance;
        weightedDistanceSum += (rayDistance - firstOccupied) * intercepted;
        transmittanceSum += intercepted;
        transmittanceIntegral *= through;`,
    'scene cloud shadow numerics',
    'opacity-weighted depth'
  )
  source = replaceExactlyOnce(
    source,
    'min(weightedDistanceSum / transmittanceSum, maxRayDistance)',
    'min(firstOccupied + weightedDistanceSum / transmittanceSum, maxRayDistance)',
    'scene cloud shadow numerics',
    'absolute depth'
  )
  source = replaceExactlyOnce(
    source,
    'return vec4(frontDepth, meanExtinction, maxOpticalDepth, maxOpticalDepthTail);',
    `return vec4(clamp(frontDepth / ${unit}, -65504.0, 65504.0), meanExtinction, maxOpticalDepth, maxOpticalDepthTail);`,
    'scene cloud shadow numerics',
    'encode depth'
  )
  source = replaceExactlyOnce(
    source,
    'vec3 frontPosition = color.x * rayDirection + rayOrigin;',
    `vec3 frontPosition = (color.x * ${unit}) * rayDirection + rayOrigin;`,
    'scene cloud shadow numerics',
    'reprojection depth'
  )
  // Empty rays have no optical depth. Their upstream distance sentinel can be
  // millions of metres and becomes NaN in SwiftShader's half-float conversion.
  // Retain a far, finite front when filtering with occupied texels: a zero front
  // would pull their shadow toward the light. 65504 is the largest finite half.
  source = replaceExactlyOnce(
    source,
    'return vec4(maxRayDistance, 0.0, 0.0, 0.0);',
    `return vec4(clamp(maxRayDistance / ${unit}, 0.0, 65504.0), 0.0, 0.0, 0.0);`,
    'scene cloud shadow numerics',
    'empty march'
  )
  source = replaceExactlyOnce(
    source,
    'outputColor = color;',
    `outputColor = color;
  if (color.g == 0.0) {
    outputDepthVelocity = vec3(-1.0, 0.0, 0.0);
    return;
  }`,
    'scene cloud shadow numerics',
    'empty history'
  )
  // Motion larger than one image already rejects history for every current UV.
  // Preserve that rejection without overflowing either half-float component.
  return replaceExactlyOnce(
    source,
    'outputDepthVelocity = vec3(color.x, velocity);',
    'outputDepthVelocity = vec3(color.x, clamp(velocity, -resolution, resolution));',
    'scene cloud shadow numerics',
    'history motion'
  )
}

/** Jitter can produce occupied negative depths, including the empty marker -1.
 * Resolve that collision from the existing optical layer's extinction. */
export function adaptSceneCloudShadowResolveNumerics(source: string): string {
  // Takram expands this fixed 3x3 loop before exposing the material source.
  const pattern = /neighborOffsets\[(\d)\]\s*\);\s*if \(neighbor\.r < result\.r\) \{/g
  const matches = [...source.matchAll(pattern)]
  if (matches.length !== 9 || matches.some((match, index) => Number(match[1]) !== index))
    throw new Error('Scene cloud shadow history must contain nine ordered neighbor comparisons')
  return source.replace(pattern, (match, index: string) =>
    match.replace(
      'if (neighbor.r < result.r) {',
      `if (neighbor.r < result.r && (neighbor.r != -1.0 ||
      texelFetchOffset(inputBuffer, coord, 0, neighborOffsets[${index}]).g > 0.0)) {`
    )
  )
}
