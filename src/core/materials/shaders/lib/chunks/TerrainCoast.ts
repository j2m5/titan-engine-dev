import { Color, Vector4 } from 'three'
import { SpaceScale } from '@/core/constants'

/** xyz is linear colour. The flag distinguishes a black tint from no tint. */
export function coastTint(value: number | string | null | undefined): Vector4 {
  if (value == null) return new Vector4(0, 0, 0, 0)
  const { r, g, b } = new Color(value)
  return new Vector4(r, g, b, 1)
}

// The same lowland palette feeds the visible shore and its reflected image.
// Only enabled explicitly for maps with clouds baked into their albedo.
export const waterBankFunctions = /* glsl */ `
  uniform vec4 uWaterBankColor;

  vec3 waterBank(vec3 source, float height, float slope, float distanceM, float variation) {
    if (uWaterBankColor.w <= 0.0) return source;
    float heightFade = 1.0 - smoothstep(1500.0, 4200.0, height);
    float near = 1.0 - smoothstep(23000.0, 78000.0, distanceM);
    float luma = dot(source, vec3(0.2126, 0.7152, 0.0722));
    float sea = smoothstep(-0.02, 0.02, source.b - source.g);
    float clouds = smoothstep(0.09, 0.29, luma);
    float tint = max(sea, clouds) * heightFade * near;
    float slopeRock = smoothstep(0.19, 0.48, slope + 0.13 * variation);
    vec3 surface = mix(uWaterBankColor.rgb, vec3(0.123, 0.108, 0.089), slopeRock);
    surface *= clamp(0.87 + 0.76 * min(luma, 0.55) + 0.67 * variation, 0.3, 1.65);
    return mix(source, surface, tint);
  }
`

// Orbital albedo can include water or bright clouds on the land side of a
// coarse DEM cell. Keep its relief and replace only the local sediment colour.
// Two body-fixed scales vary the beach width along a contour, also at the poles.
export const terrainCoastFunctions = /* glsl */ `
  ${waterBankFunctions}
  uniform vec4 uWaterSediment;
  uniform vec3 uWaterAbsorption;

  // Surface blending already removes the mean transmittance. Recover the
  // relative RGB on the bed without applying the extinction a second time.
  vec3 waterBedTint(float depth, float mu) {
    float transmitted = sqrt(1.0 - 0.565 * (1.0 - mu * mu));
    vec3 tr = exp(-uWaterAbsorption * depth * (1.0 + 1.0 / transmitted));
    float grey = dot(tr, vec3(0.2126, 0.7152, 0.0722));
    return min(tr / max(grey, 0.03), vec3(2.4));
  }

  vec3 terrainCoast(vec3 albedo, vec3 up, float height, float slope, float distanceUnits, float mu) {
    const float metres = ${1000 / SpaceScale};
    float distanceM = distanceUnits * metres;
    float fade = uWaterSediment.w * (1.0 - smoothstep(4500.0, 33000.0, distanceM));
    bool lowland = uWaterBankColor.w > 0.0 && height < 4200.0 && distanceM < 78000.0;
    if (height < -27.0 || (!lowland && (fade <= 0.0 || height > 170.0))) return albedo;

    vec3 surface = up * (uBodyRadiusUnits * metres);
    float bank = snoise(surface / 380.0);
    float seams = snoise(surface / 47.0);
    if (lowland) {
      float clusters = snoise(surface / 11.0) * (1.0 - smoothstep(1200.0, 4800.0, distanceM));
      float variation = 0.61 * bank + 0.52 * seams + 0.33 * clusters;
      albedo = waterBank(albedo, height, slope, distanceM, variation);
      #ifdef USE_RAINFOREST
        // At low altitude the large-scale forest palette hands over to
        // the bank. Follow the local drainage and break up the tree line.
        float land = smoothstep(0.5, 6.0, height) * (1.0 - smoothstep(0.21, 0.43, slope));
        land *= (1.0 - smoothstep(520.0, 1500.0, height)) * (1.0 - smoothstep(4700.0, 17000.0, distanceM));
        if (land > 0.0) {
          float dry = smoothstep(-0.2, 0.56, 0.68 * bank - 0.42 * seams + 1.65 * slope);
          float crown = snoise(surface / 4.3) * (1.0 - smoothstep(450.0, 1700.0, distanceM));
          float glade = smoothstep(-0.38, 0.47, 0.37 * bank + 0.46 * seams + 0.29 * clusters + 0.16 * crown);
          vec3 shaded = vec3(0.021, 0.075, 0.024);
          vec3 sunlit = mix(vec3(0.052, 0.149, 0.035), vec3(0.138, 0.160, 0.051), dry);
          vec3 growth = mix(shaded, sunlit, glade) * (1.0 + 0.22 * clusters + 0.21 * crown);
          albedo = mix(albedo, growth, land * 0.53);
        }
      #endif
    }
    if (fade <= 0.0 || height > 170.0) return albedo;
    float wash = 0.72 * bank + 0.28 * seams;
    float width = 5.0 + 3.2 * wash;
    #ifdef USE_RAINFOREST
      // Wider deposits behind sheltered coves and rocky gaps on the spurs.
      width *= 0.84 + 0.54 * smoothstep(-0.52, 0.54, seams - 0.45 * bank);
    #endif
    float bed = smoothstep(-27.0, -6.0, height);
    float sand = (1.0 - smoothstep(0.18 + wash * 0.05, 0.42, slope))
               * (1.0 - smoothstep(0.22 * width, 1.65 * width, height));
    float luma = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
    float blue = smoothstep(0.01, 0.09, albedo.b - albedo.r);
    float bright = smoothstep(0.39, 0.78, luma);
    float fringe = max(blue, bright) * (1.0 - smoothstep(20.0, 170.0, height));
    vec3 pebble = vec3(0.102, 0.094, 0.079) * (0.62 + 0.84 * min(luma, 0.8) + 0.35 * wash);
    vec3 bankAlbedo = mix(albedo, pebble, fringe * 0.96);
    vec3 grains = uWaterSediment.rgb * (0.91 + 0.19 * wash + 0.13 * seams);
    vec3 coast = mix(bankAlbedo, grains, sand * 0.92);
    if (height < 0.0) coast *= waterBedTint(-height, mu);
    return mix(albedo, coast, fade * bed);
  }
`
