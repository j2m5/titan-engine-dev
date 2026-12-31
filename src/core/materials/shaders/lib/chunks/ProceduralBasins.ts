import { BASIN_BAND_COUNT, BASIN_FEATHER, BASIN_HEADROOM, BASIN_SOFT_LIMIT } from '@/core/terrain/proceduralBasins'
import { IMPACT_SHELL } from '@/core/terrain/impactCraters'
import { impactPlacement, impactReliefFunctions } from './TerrainOrbitalImpacts'

const basinUniforms = /* glsl */ `
  uniform highp int uBasinSeeds[${BASIN_BAND_COUNT}];
  uniform highp int uBasinProvince;
  uniform vec3 uBasinBands[${BASIN_BAND_COUNT}];
`

/** Reconstruct unresolved basin walls between the angular stencil of
 * the orbital map and the point at which the mesh supplies the tilt. */
export const basinDetailFunctions = /* glsl */ `
  ${basinUniforms}
  #if !defined(USE_TERRAIN_IMPACTS) && !defined(USE_TERRAIN_ICE)
    ${impactReliefFunctions}
  #endif

  void resolveBasinWalls(inout vec3 local, inout vec3 color, vec3 up, float pixel, float blend) {
    float texel = 6.28318530718 / float(textureSize(diffuseMap, 0).x);
    float strength = blend * (1.0 - smoothstep(0.0007, 0.0024, pixel));
    if (strength <= 0.0) return;
    vec3 tilt = vec3(0.0);
    float tone = 0.0;
    for (int band = 2; band < ${BASIN_BAND_COUNT}; ++band) {
      vec3 b = uBasinBands[band];
      float aperture = pixel * b.x;
      if (aperture > 0.1344) break;
      float unresolved = smoothstep(0.036, 0.18, texel * b.x);
      if (unresolved <= 0.0) continue;
      vec4 f = impactRelief(up, b.x, uint(uBasinSeeds[band]), b.z, aperture,
                            uint(uBasinProvince), ${BASIN_FEATHER}, true);
      tilt += f.xyz * (b.y * unresolved);
      tone += unresolved * (9.0 * f.w + 0.16 * length(f.xyz));
    }
    vec3 tangent = tilt - dot(tilt, up) * up;
    local = normalize(local - 1.15 * strength * tangent);
    color *= 1.0 + strength * surfaceVariation() * clamp(tone, -0.26, 0.26);
  }
`

/** One pass per surface. Matches the collapsed floor, peak and apron
 * in proceduralBasins.ts and leaves the finer geometry to the mesh. */
export const proceduralBasinFunctions = /* glsl */ `
  ${basinUniforms}

  ${impactPlacement}

  uniform float uSurfaceAge;

  // x: relief in body radii, y: exposed material, z: discontinuous ejecta rays.
  vec3 surfaceBasins(vec3 dir, float broken, float grit) {
    vec3 surface = vec3(0.0);
    for (int band = 0; band < ${BASIN_BAND_COUNT}; ++band) {
      float extent = uBasinBands[band].x;
      float density = uBasinBands[band].z;
      vec3 p = dir * extent;
      float bowl = 0.0, rim = 0.0;
      // Beyond the geometric apron only young impacts discolour their surroundings.
      float reach = band < 3 ? 0.92 : 0.60;
      ivec3 lo = ivec3(floor(p - reach)), hi = ivec3(floor(p + reach));
      for (int i = lo.x; i <= hi.x; ++i) for (int j = lo.y; j <= hi.y; ++j) for (int k = lo.z; k <= hi.z; ++k) {
        ivec3 cell = ivec3(i, j, k);
        uint key = impactKey(uvec3(cell), uint(uBasinSeeds[band]));
        float chance = impactRandom(key);
        if (chance >= density) continue;
        vec3 center = vec3(cell) + impactTriplet(key + 1u);
        vec3 toCell = p - center;
        if (dot(toCell, toCell) > reach * reach) continue;
        float len = length(center), shell = abs(len - extent);
        if (shell >= ${IMPACT_SHELL}) continue;
        vec3 delta = p - center * (extent / len);
        float size = impactRandom(key + 4u);
        float radius = 0.12 + 0.16 * size * size;
        vec3 d = delta * (1.0 + 0.18 * impactTriplet(key + 5u));
        float distanceToCenter = sqrt(dot(delta, d));
        float q = distanceToCenter / radius;
        float freshness = impactRandom(key + 8u);
        float young = smoothstep(0.60, 0.98, freshness);
        float ejecta = (2.9 + 1.65 * size) * (1.34 - 0.68 * uSurfaceAge);
        float end = min(band < 3 ? 0.78 : 0.435, radius * ejecta);
        if (q >= 1.55 && (young <= 0.0 || distanceToCenter >= end)) continue;
        if (chance > 0.3 * density && chance > density * impactLayer(center * (5.0 / len), uint(uBasinProvince))) continue;

        vec3 profile = basinProfile(size, freshness);
        float cover = smoothstep(0.0, ${BASIN_FEATHER}, ${IMPACT_SHELL} - shell) * profile.z;
        // Feathering at the edge of the impact shell must also remove
        // bright markings when too little of the wall survives.
        float exposed = cover * smoothstep(0.0, 0.41, cover) * (1.20 - 0.40 * uSurfaceAge);
        vec3 axis = 2.0 * impactTriplet(key + 9u) - 1.0;
        if (q < 1.55) {
          float peak = profile.y * (1.0 - smoothstep(0.0, 0.27, q));
          float floorMask = 1.0 - smoothstep(profile.x, 1.0, q);
          float depth = (0.105 + 0.075 * freshness) * cover;
          bowl = max(bowl, radius * depth * (floorMask - peak));
          float apron = smoothstep(0.72, 1.0, q) * (1.0 - smoothstep(1.0, 1.55, q));
          float crest = 0.84 + 0.16 * sin(9.0 * dot(delta, axis) / radius + 6.28 * freshness);
          rim = max(rim, radius * (0.023 + 0.032 * freshness) * cover * apron * crest);

          // Dust settles on the floor, blocks and bright fresh rock break through on the wall.
          float wall = 4.0 * floorMask * (1.0 - floorMask);
          float bed = impactRandom(key + 12u) - 0.72;
          float shatter = clamp(0.65 + 0.58 * broken + 0.42 * grit, 0.0, 1.0);
          float rock = apron * crest * (0.06 + 0.45 * freshness * shatter) + peak * shatter;
          surface.y += exposed * (rock + 0.37 * bed * floorMask + wall * (0.24 * shatter - 0.22));

          // Collapse steps, broken crest and lighter blocks on the floor.
          float large = 1.0 - smoothstep(13.0, 68.0, extent);
          float preserve = large * exposed * (0.25 + 0.75 * smoothstep(0.13, 0.86, freshness));
          float edge = q + 0.023 * broken + 0.016 * grit;
          float rockfall = 1.0 - smoothstep(0.0, 0.115, abs(edge - 1.01));
          float drop = 1.0 - smoothstep(0.0, 0.18, abs(edge - 0.77));
          float uplift = 1.0 - smoothstep(0.012, 0.17, edge + 0.04 * broken);
          float bright = rockfall * crest * (0.34 + 0.51 * shatter) + 0.12 * apron * shatter;
          float ash = -0.09 * floorMask - 0.065 * drop + 0.27 * peak * shatter;
          surface.y += preserve * (bright + ash + 1.30 * profile.y * uplift);
        }
        if (young > 0.0 && q > 0.86 && distanceToCenter < end) {
          vec3 radial = delta / distanceToCenter;
          float phase = dot(radial, axis) + 0.018 * broken + 0.006 * grit;
          float spread = smoothstep(0.86, 1.12, q) * (1.0 - smoothstep(1.05 * radius, end, distanceToCenter));
          float spokes = landformNoise(radial * 11.0 + axis * 26.0 + phase * 6.8, 239u).w;
          float streak = landformNoise(radial * 29.0 - axis * 5.2 + phase * 10.0, 709u).w;
          float dust = 0.65 * spokes + 0.42 * streak + 0.18 * broken + 0.14 * grit;
          surface.z += exposed * young * spread * (0.09 + 1.17 * smoothstep(0.06, 0.68, dust));
        }
      }
      surface.x += (rim - bowl) * uBasinBands[band].y / extent;
    }
    float excess = abs(surface.x) - ${BASIN_SOFT_LIMIT};
    if (excess > 0.0) {
      surface.x = sign(surface.x) * (${BASIN_SOFT_LIMIT} + excess * ${BASIN_HEADROOM} / (${BASIN_HEADROOM} + excess));
    }
    return surface;
  }
`
