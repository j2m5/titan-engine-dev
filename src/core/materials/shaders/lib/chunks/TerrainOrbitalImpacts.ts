import { BEDROCK_STEP_RADIANS } from '@/core/terrain/cubeSphere'
import { IMPACT_BAND_CELLS, IMPACT_DENSITY, IMPACT_SHELL } from '@/core/terrain/impactCraters'

/** Same unsigned 32-bit jitter and province interpolation as impactCraters.ts. */
export const landformNoiseFunctions = /* glsl */ `
  uint impactHashBits(uint h) {
    h = (h ^ (h >> 16u)) * 0x7feb352du;
    h = (h ^ (h >> 15u)) * 0x846ca68bu;
    return h ^ (h >> 16u);
  }

  float impactRandom(uint h) {
    return float(impactHashBits(h)) * (1.0 / 4294967296.0);
  }

  uint impactKey(uvec3 p, uint seed) {
    return seed ^ (p.x * 73856093u) ^ (p.y * 19349663u) ^ (p.z * 83492791u);
  }

  // Unit interval value in w, analytic derivative of the signed noise in xyz.
  vec4 landformLattice(vec3 p, uint seed) {
    uvec3 x = uvec3(ivec3(floor(p)));
    vec3 t = fract(p);
    vec3 u = smoothstep(vec3(0.0), vec3(1.0), t);
    vec4 a = vec4(impactRandom(impactKey(x, seed)), impactRandom(impactKey(x + uvec3(0,1,0), seed)),
                  impactRandom(impactKey(x + uvec3(0,0,1), seed)), impactRandom(impactKey(x + uvec3(0,1,1), seed)));
    vec4 b = vec4(impactRandom(impactKey(x + uvec3(1,0,0), seed)), impactRandom(impactKey(x + uvec3(1,1,0), seed)),
                  impactRandom(impactKey(x + uvec3(1,0,1), seed)), impactRandom(impactKey(x + uvec3(1,1,1), seed)));
    vec4 c = mix(a, b, u.x);
    vec2 h = mix(c.xz, c.yw, u.y);
    vec4 d = b - a;
    vec3 g = vec3(mix(mix(d.x, d.y, u.y), mix(d.z, d.w, u.y), u.z),
                  mix(c.y - c.x, c.w - c.z, u.z), h.y - h.x);
    return vec4(12.0 * t * (1.0 - t) * g, mix(h.x, h.y, u.z));
  }

  vec4 landformNoise(vec3 p, uint seed) {
    vec4 n = landformLattice(p, seed);
    return vec4(n.xyz, 2.0 * n.w - 1.0);
  }
`

export const impactPlacement = /* glsl */ `
  ${landformNoiseFunctions}
  float impactLayer(vec3 p, uint seed) {
    float h = landformLattice(p, seed).w;
    return 0.3 + 0.7 * smoothstep(0.0, 1.0, 2.0 * h - 0.32);
  }

  vec3 impactTriplet(uint s) {
    return vec3(impactRandom(s), impactRandom(s + 1u), impactRandom(s + 2u));
  }

  // End of the floor, rebound peak and surviving relief. Match the CPU
  // profile in proceduralBasins.ts. Older impacts lose their peaks first.
  vec3 basinProfile(float size, float freshness) {
    float preserved = smoothstep(0.1, 0.8, freshness);
    return vec3(0.16 + 0.34 * smoothstep(0.0, 1.0, size) + 0.015 * preserved,
                0.34 * preserved * smoothstep(0.25, 0.84, size), 0.41 + 0.59 * preserved);
  }
`

/** The same placement is used for small simple craters and for the
 * broader depressions with a collapsed floor on procedural terrain. */
export const impactReliefFunctions = /* glsl */ `
  ${impactPlacement}
  vec4 impactRelief(vec3 dir, float extent, uint seed, float density, float pixel,
                    uint province, float feather, bool basin) {
    // ANGLE can inline the zero-feather variant before removing the unused smoothstep.
    float shellWidth = feather > 0.0 ? feather : 1.0;
    vec3 p = dir * extent;
    ivec3 lo = ivec3(floor(p - 0.60)), hi = ivec3(floor(p + 0.60));
    vec4 bowl = vec4(0.0), rim = vec4(0.0);
    for (int i = lo.x; i <= hi.x; ++i) for (int j = lo.y; j <= hi.y; ++j) for (int k = lo.z; k <= hi.z; ++k) {
      ivec3 cell = ivec3(i, j, k);
      uint key = impactKey(uvec3(cell), seed);
      float chance = impactRandom(key);
      if (chance >= density) continue;
      vec3 center = vec3(cell) + impactTriplet(key + 1u);
      if (dot(p - center, p - center) > 0.36) continue;
      float len = length(center);
      float shell = abs(len - extent);
      if (shell > ${IMPACT_SHELL}) continue;
      vec3 delta = p - center * (extent / len);
      float size = impactRandom(key + 4u);
      float radius = 0.12 + 0.16 * size * size;
      vec3 d = delta * (1.0 + 0.18 * impactTriplet(key + 5u));
      float dist = sqrt(dot(delta, d));
      float q = dist / radius;
      if (q >= 1.55) continue;
      if (chance > 0.3 * density && chance > density * impactLayer(center * ((basin ? 5.0 : 340.0) / len), province)) continue;
      float freshness = impactRandom(key + 8u);
      float width = pixel / radius;
      float cover = 1.0 - smoothstep(0.125, 0.48, width);
      if (feather > 0.0) cover *= smoothstep(0.0, shellWidth, ${IMPACT_SHELL} - shell);
      vec3 profile = basin ? basinProfile(size, freshness) : vec3(0.08, 0.0, 1.0);
      cover *= profile.z;
      vec3 radial = d / max(dist, 1e-8);
      if (q < 1.0) {
        float floorEnd = profile.x;
        float t = clamp((q - floorEnd) / (1.0 - floorEnd), 0.0, 1.0);
        float depth = (0.105 + 0.075 * freshness) * cover;
        float peak = profile.y * (1.0 - smoothstep(0.075, 0.27, width));
        float u = min(q / 0.27, 1.0);
        float depression = depth * radius * (1.0 - smoothstep(0.0, 1.0, t) - peak * (1.0 - smoothstep(0.0, 1.0, u)));
        if (depression > bowl.w) {
          float wall = t * (1.0 - t) / (1.0 - floorEnd) - peak * u * (1.0 - u) / 0.27;
          bowl = vec4(radial * (6.0 * depth * wall), depression);
        }
      }
      if (q > 0.72) {
        float spread = q < 1.0 ? 0.28 : -0.55;
        float t = 1.0 + (q - 1.0) / spread;
        float height = (0.023 + 0.032 * freshness) * cover;
        vec3 axis = 2.0 * impactTriplet(key + 9u) - 1.0;
        float phase = 9.0 * dot(delta, axis) / radius + 6.28 * freshness;
        float variation = 1.0 - smoothstep(0.065, 0.25, width);
        float crest = 0.84 + 0.16 * variation * sin(phase);
        float h = height * smoothstep(0.0, 1.0, t);
        float raised = radius * h * crest;
        if (raised > rim.w) {
          float slope = 6.0 * t * (1.0 - t) * height * crest / spread;
          rim = vec4(radial * slope + axis * (h * 1.44 * variation * cos(phase)), raised);
        }
      }
    }
    return vec4(bowl.xyz + rim.xyz, rim.w - bowl.w);
  }
`

/** Reconstruct the two coarsest local crater bands as the mesh is filtered. */
export const terrainImpactSampler = (shellFeather = 0) => /* glsl */ `
  uniform highp ivec3 uImpactSeeds;
  uniform float uImpactGain;
  const float IMPACT_COARSE = ${IMPACT_BAND_CELLS[0]}.0;
  const float IMPACT_MEDIUM = ${IMPACT_BAND_CELLS[1]}.0;
  const float IMPACT_MAX_PIXEL = 0.28 * 0.48;
  ${impactReliefFunctions}

  vec4 impactBand(vec3 dir, float extent, uint seed, float density, float pixel) {
    return impactRelief(dir, extent, seed, density, pixel, uint(uImpactSeeds.z), ${shellFeather.toFixed(7)}, false);
  }

`

export const terrainOrbitalImpactFunctions = /* glsl */ `
  ${terrainImpactSampler()}

  void applyOrbitalImpacts(inout vec3 local, inout vec3 color, vec3 up, float mapSlope, float viewDistance) {
    // Limit this reconstruction to the band of the descent where tilts from
    // the mesh are being filtered, and to pixels capable of resolving a rim.
    float falloff = 1.0 - terrainTiltWeight(up);
    float cells = length(fwidth(up)) * ${(1 / BEDROCK_STEP_RADIANS).toFixed(7)};
    float aperture = cells * 0.53;
    float amp = uImpactGain * falloff * (1.0 - smoothstep(0.14, 0.52, mapSlope));
    amp *= smoothstep(0.014, 0.035, viewDistance / uBodyRadiusUnits);
    #ifdef USE_WATER_EDGE
    #ifdef WATER_REGION_COUNT
      if (terrainInsideBasin)
    #endif
      amp *= smoothstep(0.0, 65.0, vHeightMeters - uWaterLevelMeters);
    #endif
    if (amp <= 0.0 || aperture >= IMPACT_COARSE * IMPACT_MAX_PIXEL) return;

    int count = aperture < IMPACT_MEDIUM * IMPACT_MAX_PIXEL ? 2 : 1;
    vec4 impact = vec4(0.0);
    for (int band = 0; band < count; ++band) {
      float span = band == 0 ? IMPACT_COARSE : IMPACT_MEDIUM;
      float density = band == 0 ? ${IMPACT_DENSITY[0]} : ${IMPACT_DENSITY[1]};
      impact += impactBand(up, ${(1 / BEDROCK_STEP_RADIANS).toFixed(7)} / span,
                           uint(uImpactSeeds[band]), density, aperture / span);
    }
    vec3 tilt = impact.xyz - dot(impact.xyz, up) * up;
    local = normalize(local - amp * tilt);
    color *= 1.0 + amp * clamp(8.6 * impact.w, -0.172, 0.20);
  }
`
