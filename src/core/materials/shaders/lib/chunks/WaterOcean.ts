import { glslFloat } from './WaterGlint'
import { WATER_DETAIL_WRAP_METERS } from './waterOctavesMath'
import {
  OCEAN_CREST_SHARPNESS,
  OCEAN_PACKET_BANDS,
  OCEAN_PACKET_CELLS,
  OCEAN_PACKET_COEFFICIENT_SCALE,
  OCEAN_PACKET_HARMONIC_ENERGY,
  OCEAN_PACKET_TURN_VARIANCE,
  OCEAN_WARP_K,
  OCEAN_WARP_STRENGTH
} from './waterOceanMath'

/** На орбите виден цвет взвеси у архипелагов. Берём полную глубину дна,
 * не ограниченную диапазоном пропускания света в слое воды. */
export const waterTropicalFunctions = /* glsl */ `
  #if defined(USE_TROPICAL_WATER) && defined(USE_WATER_HEIGHT) && !defined(SCENE_CLOUD_WATER_DEPTH)
    vec3 tropicalWater(vec3 color, vec3 up, float depth, float distanceM) {
      float pixel = max(length(dFdx(up)), length(dFdy(up)));
      float farWeight = smoothstep(28000.0, 170000.0, distanceM);
      if (farWeight <= 0.0 || depth <= 0.0) return color;
      const float period = ${WATER_DETAIL_WRAP_METERS.toFixed(1)};
      float flow = waterPattern(up * (period * 0.37), 16u);
      vec3 drift = up + flow * vec3(0.028, -0.035, 0.017);
      float eddy = waterPattern(drift * (period * 0.43), 64u) * (1.0 - smoothstep(0.009, 0.029, pixel));
      float plume = clamp(0.58 + 0.36 * flow + 0.41 * eddy, 0.0, 1.0);
      float basin = smoothstep(400.0, 5200.0, depth + 750.0 * flow);
      vec3 deep = color * mix(vec3(0.93, 1.28, 1.06), vec3(0.74, 0.49, 0.81), basin);
      float shelf = exp2(-depth / (210.0 + 635.0 * plume));
      float sediment = (0.018 + 0.169 * plume * plume) * shelf;
      if (pixel < 0.003 && depth < 2300.0) {
        vec3 q = up + eddy * vec3(0.0032, -0.0058, 0.0044);
        float bank = waterPattern(q * (period * 0.31), 512u);
        q += bank * vec3(0.0013, -0.0015, 0.0007);
        float broken = waterPattern(latticeRotation * q * (period * 0.36), 2048u) * (1.0 - smoothstep(0.0002, 0.001, pixel));
        broken += 0.58 * waterPattern(q * (period * 0.42), 8192u) * (1.0 - smoothstep(0.00004, 0.00022, pixel));
        float swirls = smoothstep(-0.2, 0.72, bank + 0.65 * broken + 0.16 * eddy);
        float inshore = (1.0 - smoothstep(0.0002, 0.003, pixel)) * (1.0 - smoothstep(650.0, 2300.0, depth));
        sediment += inshore * (0.031 + 0.21 * swirls) * exp2(-depth / 400.0);
      }
      vec3 offshore = mix(deep, uWaterShallowColor, sediment);
      return mix(color, offshore, farWeight * smoothstep(0.0, 48.0, depth));
    }
  #endif
`

/** Shared illumination keeps shoreline foam consistent across the ocean LOD blend. */
export const waterLightingFunctions = /* glsl */ `
  vec3 waterDirectLight(float sunHeight, vec3 sunTint, vec3 eclipse, float cloudShadow) {
    return waterSunColor * sunTint * cloudShadow * eclipse * smoothstep(0.0, 0.015, sunHeight);
  }
  vec3 waterAmbientLight(float sunHeight, vec3 eclipse) {
    float day = smoothstep(-0.08, 0.25, sunHeight);
    vec3 ambient = vec3(uWaterNightFloor) + 0.12 * day * eclipse;
    #ifdef USE_SKY_AMBIENT
      ambient = vec3(uWaterNightFloor) + 0.12 * skyAmbientTint(sunHeight) * eclipse;
    #endif
    return ambient;
  }
  vec3 waterFoamLight(float sunHeight, vec3 sunTint, vec3 eclipse, float cloudShadow) {
    return uFoamColor * (waterAmbientLight(sunHeight, eclipse)
      + waterDirectLight(sunHeight, sunTint, eclipse, cloudShadow) * (0.3 + 0.7 * max(sunHeight, 0.0)));
  }
`

const glslVector = (v: readonly number[]) => `vec${v.length}(${v.map(glslFloat).join(', ')})`
const waves = OCEAN_PACKET_BANDS.map(wave => {
  return `waterOceanBand(p, ${glslFloat(wave.period)}, up, time, pixelDx, pixelDy, gain, warp, warpGradient,
    ${glslVector(wave.k)}, ${glslVector(wave.packetU)}, ${glslVector(wave.packetV)}, ${glslVector(wave.drift)},
    ${wave.seed}u, ${glslFloat(wave.frequency)}, ${glslFloat(wave.amplitude)}, ${glslFloat(wave.phase)}, surface, amplitude);`
}).join('\n')

export const waterPacketFunctions = /* glsl */ `
  struct WaterOceanSurface {
    float height;
    vec3 gradient;
    float crest;
    float variance;
  };

  // Each corner carries two independent signed coefficients for sine and cosine.
  // Unit-length interpolation weights keep the expected wave energy constant
  // through the cell. Hermite endpoints match both the value and its derivative.
  void waterPacketEnvelope(vec2 uv, uint seed, out vec2 coefficients, out vec2 du, out vec2 dv) {
    uvec2 cell = uvec2(ivec2(floor(uv)) & ivec2(${OCEAN_PACKET_CELLS - 1}));
    uvec2 next = (cell + 1u) & ${OCEAN_PACKET_CELLS - 1}u;
    uvec4 hash = seed + uvec4(cell.x, next.x, cell.x, next.x) + ${OCEAN_PACKET_CELLS}u * uvec4(cell.y, cell.y, next.y, next.y);
    hash ^= hash >> 16u;
    hash *= 0x7feb352du;
    hash ^= hash >> 15u;
    hash *= 0x846ca68bu;
    hash ^= hash >> 16u;
    vec4 real = (vec4(hash & 65535u) * (2.0 / 65535.0) - 1.0) * ${glslFloat(OCEAN_PACKET_COEFFICIENT_SCALE)};
    vec4 imag = (vec4(hash >> 16u) * (2.0 / 65535.0) - 1.0) * ${glslFloat(OCEAN_PACKET_COEFFICIENT_SCALE)};

    vec2 t = fract(uv);
    vec2 s = t * t * (3.0 - 2.0 * t);
    vec2 wx = normalize(vec2(1.0 - s.x, s.x)), wy = normalize(vec2(1.0 - s.y, s.y));
    vec2 turn = 6.0 * t * (1.0 - t) / (s * s + (1.0 - s) * (1.0 - s));
    vec4 w = wx.xyxy * wy.xxyy;
    vec4 wu = vec2(-wx.y, wx.x).xyxy * turn.x * wy.xxyy;
    vec4 wv = wx.xyxy * vec2(-wy.y, wy.x).xxyy * turn.y;
    coefficients = vec2(dot(real, w), dot(imag, w));
    du = vec2(dot(real, wu), dot(imag, wu));
    dv = vec2(dot(real, wv), dot(imag, wv));
  }

  float waterPacketFootprint(vec3 pixelAxis, vec3 carrier, vec3 packetU, vec3 packetV) {
    return abs(dot(carrier, pixelAxis)) + 2.0 * length(vec2(dot(packetU, pixelAxis), dot(packetV, pixelAxis)));
  }

  void waterOceanBand(vec3 p, float period, vec3 up, float time, vec3 pixelDx, vec3 pixelDy, float gain,
      float warp, vec3 warpGradient, vec3 k, vec3 packetU, vec3 packetV, vec2 drift, uint seed,
      float frequency, float waveAmplitude, float initialPhase, inout WaterOceanSurface surface, inout float amplitude) {
    vec3 carrier = k + warpGradient;
    float phaseFootprint = max(waterPacketFootprint(pixelDx, carrier, packetU, packetV),
                               waterPacketFootprint(pixelDy, carrier, packetU, packetV));
    float fundamental = waterOctaveWeight(2.0 * PI, phaseFootprint);
    float harmonic = waterOctaveWeight(PI, phaseFootprint);
    float a = waveAmplitude * gain;

    vec3 tangentK = carrier - up * dot(carrier, up);
    vec3 tangentU = packetU - up * dot(packetU, up), tangentV = packetV - up * dot(packetV, up);
    float slopePower = dot(tangentK, tangentK) + ${glslFloat(OCEAN_PACKET_TURN_VARIANCE)} * (dot(tangentU, tangentU) + dot(tangentV, tangentV));
    surface.variance += a * a * slopePower * (0.5 * (1.0 - fundamental * fundamental)
      + ${glslFloat(2 * OCEAN_CREST_SHARPNESS ** 2 * OCEAN_PACKET_HARMONIC_ENERGY)} * (1.0 - harmonic * harmonic));
    if (fundamental <= 0.0) return;

    vec2 uv = vec2(dot(p, packetU), dot(p, packetV)) - time * drift;
    vec2 c, du, dv;
    waterPacketEnvelope(uv, seed, c, du, dv);
    float phase = dot(mod(p, period), k) - frequency * time + initialPhase + warp;
    vec2 carrierWave = vec2(sin(phase), cos(phase));
    float height = dot(c, carrierWave);
    vec3 gradient = dot(c, vec2(carrierWave.y, -carrierWave.x)) * carrier
                  + dot(du, carrierWave) * packetU + dot(dv, carrierWave) * packetV;
    // Second harmonic of the same local wave, differentiated with its envelope.
    float sharp = ${glslFloat(OCEAN_CREST_SHARPNESS)} * harmonic;
    surface.height += a * (fundamental * height + sharp * (2.0 * height * height - dot(c, c)));
    surface.gradient += a * ((fundamental + 4.0 * sharp * height) * gradient
                      - 2.0 * sharp * (dot(c, du) * packetU + dot(c, dv) * packetV));
    amplitude += a * fundamental;
  }

  WaterOceanSurface waterOceanSurface(vec3 p, vec3 up, float time, vec3 pixelDx, vec3 pixelDy, float strength) {
    WaterOceanSurface surface = WaterOceanSurface(0.0, vec3(0.0), 0.0, 0.0);
    float gain = clamp(strength, 0.0, 3.0);
    if (gain == 0.0) return surface;
    float amplitude = 0.0;
    vec3 warpK = vec3(${OCEAN_WARP_K.map(glslFloat).join(', ')});
    float warpPhase = dot(mod(p, 640.0), warpK) - time * 0.19;
    float warp = sin(warpPhase) * ${glslFloat(OCEAN_WARP_STRENGTH)};
    vec3 warpGradient = cos(warpPhase) * ${glslFloat(OCEAN_WARP_STRENGTH)} * warpK;
    ${waves}
    surface.gradient -= up * dot(surface.gradient, up);
    // Fully filtered waves have zero amplitude. Keep the divisor valid even if ANGLE flattens the branch.
    float crestScale = amplitude > 0.0 ? amplitude : 1.0;
    surface.crest = amplitude > 0.0 ? smoothstep(0.55, 1.05, surface.height / crestScale) * min(gain, 1.0) : 0.0;
    return surface;
  }

`

export const waterOceanFunctions = /* glsl */ `
  ${waterPacketFunctions}
  // The near grid displaces the mesh. Its remote LOD is already too far
  // to resolve parallax. Only the flat fallback needs height queries.
  WaterOceanSurface waterOceanRelief(vec3 p, vec3 up, vec3 toEye, float time, vec3 pixelDx, vec3 pixelDy, float strength) {
    #ifdef USE_WATER_GRID
      return waterOceanSurface(p, up, time, pixelDx, pixelDy, strength);
    #else
      float mu = max(dot(up, toEye), 0.0);
      vec3 tangentView = toEye - up * dot(up, toEye);
      float relief = smoothstep(0.08, 0.35, mu);
      if (relief == 0.0 || strength <= 0.0) {
        return waterOceanSurface(p, up, time, pixelDx, pixelDy, strength);
      } else {
        // Only the last query needs the packet gradients and unresolved slope energy.
        float height = waterOceanSurface(p, up, time, pixelDx, pixelDy, strength).height;
        float distanceAlongRay = clamp(height / max(mu, 0.15), -8.0, 8.0) * relief;
        height = waterOceanSurface(p + tangentView * distanceAlongRay, up, time, pixelDx, pixelDy, strength).height;
        distanceAlongRay = clamp(height / max(mu, 0.15), -8.0, 8.0) * relief;
        return waterOceanSurface(p + tangentView * distanceAlongRay, up, time, pixelDx, pixelDy, strength);
      }
    #endif
  }

  float waterOceanFresnel(float mu) {
    return 0.02 + 0.98 * pow(1.0 - clamp(mu, 0.0, 1.0), 5.0);
  }

  vec3 waterOceanReflectionNormal(vec3 up, vec3 view, vec3 slope, float alpha2) {
    // Neighbouring crests hide back-facing facets at grazing angles. Smoothly
    // limit the slope along the sight line, keeping the transverse slope intact.
    float upView = dot(up, view);
    float mu = max(upView, 0.0);
    vec3 tangentView = view - up * upView;
    float tangent2 = dot(tangentView, tangentView);
    float alongView = dot(slope, tangentView);
    float visibility = mu * inversesqrt(max(mu * mu + alongView * alongView + alpha2 * tangent2, 1e-8));
    slope -= tangentView * ((1.0 - visibility) * alongView / max(tangent2, 1e-6));
    return normalize(up + slope);
  }

  float waterOceanGlint(vec3 n, vec3 l, vec3 v, float alpha2) {
    float noL = dot(n, l);
    float noV = dot(n, v);
    if (noL <= 0.0 || noV <= 0.0) return 0.0;
    vec3 h = normalize(l + v);
    float noH = max(dot(n, h), 0.0);
    float voH = max(dot(v, h), 0.0);
    float a2 = clamp(alpha2, 0.0001, 1.0);
    float d = noH * noH * (a2 - 1.0) + 1.0;
    float distribution = a2 / (PI * d * d);
    float visibility = 0.5 / max(noL * sqrt(noV * noV * (1.0 - a2) + a2)
      + noV * sqrt(noL * noL * (1.0 - a2) + a2), 1e-8);
    return min(distribution * visibility * waterOceanFresnel(voH) * noL, 4.0);
  }
`

/** Runs after the distant material/glint and before the shared cloud overlay. */
export const waterOceanShading = /* glsl */ `
  #ifdef USE_WATER_GRID
    // Keep a single optical model all the way to orbit. Resolution only
    // controls how much wave slope goes into normals versus roughness.
    const float oceanBlend = 1.0;
  #else
    float oceanBlend = 1.0 - smoothstep(8.0, 32.0, waveFootprint);
  #endif
  if (oceanBlend > 0.0) {
    vec3 oceanUp = waveDirLocal;
    vec3 oceanView = -normalize(vLocalViewDir);
    vec3 oceanSun = -normalize(vLocalLightDirection);
    float time = uTime * uWaterWaveSpeed;
    float swell = uWaterSwell;
    #ifdef USE_WATER_HEIGHT
      swell *= mix(0.35, 1.0, smoothstep(0.0, 8.0, depthMeters));
    #endif
    WaterOceanSurface ocean = WaterOceanSurface(0.0, vec3(0.0), 0.0, 0.0);
    float resolved = 1.0 - smoothstep(7.0, 30.0, waveFootprint);
    if (resolved > 0.0) {
      ocean = waterOceanRelief(posM, oceanUp, oceanView, time, oceanPixelDx, oceanPixelDy, swell);
      ocean.gradient *= resolved;
      ocean.crest *= resolved;
    }
    float chop = 1.0;
    if (waveFootprint < 14.0) {
      float gust = waterPattern(posM + time * vec3(2.2, 0.83, -1.7), 512u);
      chop += 0.35 * gust * waterOctaveWeight(32.0, waveFootprint);
      fineRipple += waterShortSlopes(posM, oceanUp, time, oceanPixelDx, oceanPixelDy,
        uWaterRippleStrength * chop, ocean.variance);
    }
    const float sunRippleGain = 0.88;
    float oceanAlpha2 = clamp(uWaterRoughness * uWaterRoughness + ocean.variance
      + WATER_TRIPLANAR_SLOPE_GAIN2 * rippleVariance * (sunRippleGain * sunRippleGain), WATER_MIN_ALPHA2, 1.0);
    oceanAlpha2 = mix(uWaterFarAlpha2, oceanAlpha2, resolved);
    vec3 screenSlope = -ocean.gradient;
    #ifdef USE_WATER_GRID
      // Only a broad wind pattern survives at high altitude. Its slope fades
      // with the same pixel footprint as the large triplanar wave bands.
      vec3 broadSlope = waveLocalNormal - oceanUp * dot(oceanUp, waveLocalNormal);
      screenSlope += broadSlope * (1.0 - resolved) * 0.26 * min(1.0, swell);
    #endif
    vec3 oceanNormal = waterOceanReflectionNormal(oceanUp, oceanView, screenSlope + fineRipple * (0.90 * resolved), oceanAlpha2);
    vec3 oceanSpecNormal = normalize(oceanUp + screenSlope + fineRipple * (sunRippleGain * resolved));
    float oceanMu = max(dot(oceanNormal, oceanView), 0.0);
    float oceanF = waterOceanFresnel(oceanMu);
    vec3 oceanRay = reflect(-oceanView, oceanNormal);
    float oceanSunHeight = dot(oceanUp, oceanSun);
    float oceanDay = smoothstep(-0.08, 0.25, oceanSunHeight);
    vec3 oceanSunTint = vec3(1.0);
    #ifdef USE_SUN_TINT
      oceanSunTint = sunTintFactor;
    #endif
    vec3 oceanDirect = waterDirectLight(oceanSunHeight, oceanSunTint, eclipse, cloudShadow);
    vec3 oceanAmbient = waterAmbientLight(oceanSunHeight, eclipse);
    vec3 oceanSky;
    #if defined(USE_WATER_SKY) && defined(USE_SUN_TINT)
      // The LUT includes sunlight colour and dusk, but no dynamic occluders.
      oceanSky = waterSkyRadiance(oceanUp, oceanRay, oceanSun, eclipse);
    #else
      float skyZenith = clamp(dot(oceanUp, oceanRay), 0.0, 1.0);
      oceanSky = mix(uWaterFresnelTint, uWaterFresnelTint * ZENITH_DARKEN, sqrt(skyZenith));
      oceanSky *= mix(vec3(uWaterNightFloor), oceanSunTint, oceanDay * eclipse);
    #endif
    float coastOcclusion = 0.0;
    #ifdef USE_WATER_GRID
      #ifdef SCENE_CLOUD_NEAR
        oceanSky = waterCloudSky(oceanSky, oceanUp, oceanRay, distMeters, sqrt(oceanAlpha2));
      #endif
      coastOcclusion = waterReflectTerrain(oceanSky, oceanUp, oceanRay, oceanSun, oceanDirect, oceanAmbient,
        depthMeters, sqrt(oceanAlpha2), distMeters);
    #endif
    float oceanDiffuse = max(dot(oceanNormal, oceanSun), 0.0);
    vec3 oceanScatter = baseColor * (oceanAmbient + oceanDirect * (0.25 + 0.65 * oceanDiffuse));
    // Sunlight crosses a shorter column through the upwind lip. Folded
    // troughs receive less direct light, without attenuating ambient sky.
    float litFace = max(0.0, dot(ocean.gradient, oceanSun));
    float crestLight = smoothstep(0.24, 1.0, ocean.crest) * (0.2 + 0.8 * smoothstep(0.03, 0.22, litFace));
    float backlight = pow(max(dot(oceanView, -oceanSun), 0.0), 4.0);
    oceanScatter += uWaterShallowColor * oceanDirect * crestLight * (0.075 + 0.49 * backlight);

    vec3 oceanHighlight = oceanDirect * waterOceanGlint(oceanSpecNormal, oceanSun, oceanView, oceanAlpha2)
      * uWaterGlintGain * (1.0 - coastOcclusion);
    // Compose reflection plus the absorbing layer in premultiplied space.
    // At depth zero reflection remains present (F0=0.02), without opaque water.
    float oceanAlpha = oceanF + (1.0 - oceanF) * depthAlpha;
    vec3 oceanPremul = (1.0 - oceanF) * oceanScatter * depthAlpha + oceanF * oceanSky + oceanHighlight;

    #ifdef USE_WATER_GRID
      vec3 causticLight = waterCaustics(posM, oceanUp, oceanNormal, oceanView, oceanSun, depthMeters, time, waveFootprint);
      oceanPremul += causticLight * oceanDirect * (1.0 - oceanF) * (1.0 - coastOcclusion);
    #endif

    float crestFoam = 0.0;
    // A spilling crest persists across its top where the slope itself
    // passes through zero. Retain the strongest froth on its steep lips.
    float breakage = smoothstep(0.055, 0.50, ocean.crest) * smoothstep(0.31, 0.99, swell)
                   * (0.48 + 0.52 * smoothstep(0.042, 0.145, length(ocean.gradient)));
    if (breakage > 0.0 && uFoamStrength > 0.0) {
      vec3 drift = posM + vec3(0.35, -0.5, 0.27) * time;
      float spume = 0.72 * waterPattern(drift, 4096u) + waterPattern(drift, 16384u)
                  + 0.72 * waterPattern(drift, 65536u) * waterOctaveWeight(1.4, waveFootprint);
      float bubbles = smoothstep(-0.24, 0.75, spume + 0.19 * chop);
      crestFoam = breakage * bubbles * 0.79 * uFoamStrength * waterOctaveWeight(7.5, waveFootprint);
    }
    float oceanFoam = clamp(foam + crestFoam * (1.0 - foam), 0.0, 1.0);
    vec3 oceanFoamLit = waterFoamLight(oceanSunHeight, oceanSunTint, eclipse, cloudShadow);
    oceanPremul = mix(oceanPremul, oceanFoamLit, oceanFoam);
    oceanAlpha = mix(oceanAlpha, 1.0, oceanFoam);
    #ifdef USE_WATER_GRID
      alpha = oceanAlpha;
      color = oceanPremul / max(alpha, 1e-4);
    #else
      vec3 blendedPremul = mix(color * alpha, oceanPremul, oceanBlend);
      alpha = mix(alpha, oceanAlpha, oceanBlend);
      color = blendedPremul / max(alpha, 1e-4);
    #endif
  }
`
