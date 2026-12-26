import { Matrix4, Texture, Uniform, Vector2, Vector4 } from 'three'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import {
  BOULDER_SHADOW_DEPTH_METERS,
  BOULDER_SHADOW_FADE_METERS,
  BOULDER_SHADOW_SIZE,
  BOULDER_SHADOW_ZOOM
} from '@/core/terrain/boulderShadowFrame'

export function createBoulderShadowUniforms(sizeScale = 1) {
  return {
    uBoulderShadowMap: new Uniform<Texture | null>(null),
    uBoulderShadowMatrix: new Uniform(new Matrix4()),
    uBoulderShadowStrength: new Uniform(0),
    uSecondaryBoulderMatrix: new Uniform(new Matrix4()),
    uSecondaryBoulderStrength: new Uniform(0),
    uBoulderShadowAtlas: new Uniform(new Vector2()),
    uBoulderShadowSettings: new Uniform(
      new Vector4(
        1 / BOULDER_SHADOW_SIZE,
        0.04 / BOULDER_SHADOW_DEPTH_METERS,
        toThreeJSUnits((BOULDER_SHADOW_FADE_METERS[0] * sizeScale) / 1000),
        toThreeJSUnits((BOULDER_SHADOW_FADE_METERS[1] * sizeScale) / 1000)
      )
    )
  }
}

export const boulderShadowUniforms = `
  uniform sampler2D uBoulderShadowMap;
  uniform mat4 uBoulderShadowMatrix;
  uniform float uBoulderShadowStrength;
  #ifdef USE_BINARY_SUN
    uniform mat4 uSecondaryBoulderMatrix;
    uniform float uSecondaryBoulderStrength;
  #endif
  // inset size relative to the main tile, weight of the inset this frame
  uniform vec2 uBoulderShadowAtlas;
  // inverse map size, normalized metric bias, near/far fade in scene units
  uniform vec4 uBoulderShadowSettings;
`

export const boulderShadowFunctions = `
  // tile: scale, horizontal offset, stellar row (in units of the outer tile).
  float boulderShadowTap(vec2 uv, vec3 receiver, vec2 planeGradient, vec3 tile) {
    float expected = receiver.z + dot(planeGradient, uv - receiver.xy) - uBoulderShadowSettings.y;
    vec2 sampleUv = uv * tile.x;
    sampleUv.x = (sampleUv.x + tile.y) / (1.0 + uBoulderShadowAtlas.x);
    #ifdef USE_BINARY_SUN
      sampleUv.y = (sampleUv.y + tile.z) * 0.5;
    #endif
    return step(expected, textureLod(uBoulderShadowMap, sampleUv, 0.0).r);
  }

  float boulderShadowFilter(vec3 p, vec2 planeGradient, vec3 tile) {
    float stepUv = uBoulderShadowSettings.x / tile.x;
    vec2 grid = clamp(p.xy / stepUv - 0.5, vec2(0.0), vec2(1.0 / stepUv - 1.0));
    vec2 fraction = fract(grid);
    vec2 base = (floor(grid) + 0.5) * stepUv;
    float a = boulderShadowTap(base, p, planeGradient, tile);
    float b = boulderShadowTap(base + vec2(stepUv, 0.0), p, planeGradient, tile);
    float c = boulderShadowTap(base + vec2(0.0, stepUv), p, planeGradient, tile);
    float d = boulderShadowTap(base + vec2(stepUv), p, planeGradient, tile);
    return mix(mix(a, b, fraction.x), mix(c, d, fraction.x), fraction.y);
  }

  float boulderShadowVisibility(vec3 viewPosition, bool companion) {
    float strength = uBoulderShadowStrength;
    mat4 projection = uBoulderShadowMatrix;
    float row = 0.0;
    #ifdef USE_BINARY_SUN
      if (companion) {
        strength = uSecondaryBoulderStrength;
        projection = uSecondaryBoulderMatrix;
        row = 1.0;
      }
    #endif
    if (strength <= 0.0) return 1.0;
    vec3 p = (projection * vec4(viewPosition, 1.0)).xyz;
    // Derivatives precede pixel-dependent gates. Correct the receiver plane at each tap,
    // so a sloping lit surface does not shadow itself through the filter footprint.
    vec3 dx = dFdx(p), dy = dFdy(p);
    float det = dx.x * dy.y - dx.y * dy.x;
    vec2 planeGradient = vec2(0.0);
    if (abs(det) > 1e-12)
      planeGradient = vec2(dx.z * dy.y - dy.z * dx.y, dy.z * dx.x - dx.z * dy.x) / det;
    if (any(lessThan(p, vec3(0.0))) || any(greaterThan(p, vec3(1.0)))) return 1.0;
    float rangeFade = 1.0 - smoothstep(uBoulderShadowSettings.z, uBoulderShadowSettings.w, length(viewPosition));
    float invSize = uBoulderShadowSettings.x;
    float borderDistance = min(min(p.x, p.y), min(1.0 - p.x, 1.0 - p.y));
    float borderFade = smoothstep(0.0, min(4.0 * invSize, 0.1), borderDistance);
    float weight = strength * rangeFade * borderFade;
    if (weight <= 0.0) return 1.0;
    // Both projections share the same origin and linear depth. Only the
    // narrow transition annulus samples both scales.
    const float zoom = ${BOULDER_SHADOW_ZOOM.toFixed(1)};
    vec2 local = (p.xy - 0.5) * zoom;
    float inset = uBoulderShadowAtlas.y * (1.0 - smoothstep(0.31, 0.48, length(local)));
    float visibility = 1.0;
    if (inset < 1.0) visibility = boulderShadowFilter(p, planeGradient, vec3(1.0, 0.0, row));
    if (inset > 0.0) {
      float fine = boulderShadowFilter(vec3(local + 0.5, p.z), planeGradient / zoom, vec3(uBoulderShadowAtlas.x, 1.0, row));
      visibility = mix(visibility, fine, inset);
    }
    return mix(1.0, visibility, weight);
  }

  float boulderShadowVisibility(vec3 viewPosition) {
    return boulderShadowVisibility(viewPosition, false);
  }
`
