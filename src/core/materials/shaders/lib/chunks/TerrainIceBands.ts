import { BEDROCK_STEP_RADIANS } from '@/core/terrain/cubeSphere'
import { ICE_CRATER_FEATHER } from '@/core/terrain/impactCraters'
import { ICE_PROVINCES } from '@/core/terrain/iceProvinces'
import { ICE_WORLD, LANDFORM_ID } from '@/core/terrain/landformProfiles'
import { terrainImpactSampler } from './TerrainOrbitalImpacts'

// Bake the sparse map footprints into this variant. All selectors are
// uniform per draw. No texture fetches or per-fragment catalogue search.
const iceWorlds = Object.entries(ICE_WORLD).map(([name, id]) => `const float ICE_${name} = ${id}.0;`).join('\n  ')
const iceBelts = Object.entries(ICE_PROVINCES).map(([id, region]) => {
  if (!region) return ''
  const terms = region.belts.map(b => `iceBelt(up, vec4(${b.map(x => x.toFixed(9)).join(', ')}), outside);`)
  const weight = region.exclude
    ? `vec4(outside.xyz, ${region.floor.toFixed(6)} + outside.w)`
    : 'vec4(-outside.xyz, 1.0 - outside.w)'
  return `if (uIceAxis.w == ${id}.0) {
      vec4 outside = vec4(0.0, 0.0, 0.0, ${(1 - region.floor).toFixed(6)});
      ${terms.join('\n      ')}
      coverage = ${weight};
    }`
}).filter(Boolean).join(' else ')

/** Geometry in cells, gradient in xyz, height in w. The CPU counterpart is
 * iceRelief.ts. Keep the integer hash and derivatives in sync, see orbitalIce.gpu.ts. */
export const terrainIceBands = /* glsl */ `
  ${terrainImpactSampler(ICE_CRATER_FEATHER)}

  uniform vec4 uIceAxis; // cross-cutting axis, map owner or zero
  uniform vec2 uIcePeriods;
  const float ICE_PROFILE = float(TERRAIN_ICE_PROFILE);
  const float ICE_STEP = ${BEDROCK_STEP_RADIANS};
  const float ICE_RIDGES = ${LANDFORM_ID['ice-ridges']}.0;
  const float ICE_PLAINS = ${LANDFORM_ID['ice-plains']}.0;
  const float ICE_FAULTS = ${LANDFORM_ID['ice-faults']}.0;
  const float ICE_CRATERS = ${LANDFORM_ID['ice-craters']}.0;
  const float ICE_GROOVES = ${LANDFORM_ID['ice-grooves']}.0;
  const float ICE_PITS = ${LANDFORM_ID['ice-pits']}.0;

  ${iceWorlds}

  float iceDerivative(float x) { return 6.0 * x * (1.0 - x); }

  void iceBelt(vec3 up, vec4 belt, inout vec4 outside) {
    float q = dot(up, belt.xyz) + belt.w;
    float t = min(1.0, abs(q));
    outside = outside * smoothstep(0.0, 1.0, t)
            + vec4(belt.xyz * (sign(q) * iceDerivative(t) * outside.w), 0.0);
  }

  vec4 iceBeltCoverage(vec3 up) {
    vec4 coverage = vec4(0.0, 0.0, 0.0, 1.0);
    if (ICE_PROFILE == ICE_FAULTS || ICE_PROFILE == ICE_GROOVES) {
      ${iceBelts}
    }
    return coverage;
  }

  vec2 icePulse(float q, float width, float peak) {
    float t = min(1.0, abs(q) / width);
    return peak * vec2(-sign(q) * iceDerivative(t) / width, 1.0 - smoothstep(0.0, 1.0, t));
  }

  vec2 iceSection(float q, float profile, float flank) {
    if (profile == ICE_RIDGES) {
      return icePulse(q - 0.057, 0.066, 0.0157 * (1.0 - max(0.0, flank)))
           + icePulse(q + 0.057, 0.066, 0.0157 * (1.0 + min(0.0, flank)))
           + icePulse(q, 0.174, 0.003) + icePulse(q, 0.033, -0.006);
    } else if (uIceAxis.w == ICE_MIRANDA) {
      return icePulse(q + 0.106, 0.126, 0.012) + icePulse(q + 0.017, 0.057, 0.009)
           + icePulse(q - 0.08, 0.09, -0.013);
    } else if (profile == ICE_FAULTS && uIceAxis.w != 0.0) {
      float halfFloor = uIceAxis.w == ICE_ARIEL ? 0.061 : 0.024;
      float wall = sign(q) * max(0.0, abs(q) - halfFloor);
      return icePulse(wall, 0.072, -0.017) + icePulse(q + halfFloor + 0.084, 0.107, 0.011)
           + icePulse(q - halfFloor - 0.085, 0.067, 0.0065);
    } else if (profile == ICE_FAULTS) {
      return icePulse(q + 0.092, 0.13, 0.017) + icePulse(q - 0.021, 0.068, -0.026)
           + icePulse(q - 0.124, 0.165, 0.007);
    } else {
      vec2 groove = uIceAxis.w == ICE_VESPER ? vec2(8.4, 0.0045) :
                    uIceAxis.w == ICE_PALLID ? vec2(9.2, 0.006) :
                    uIceAxis.w == ICE_OHANN_II ? vec2(10.0, 0.0067) : vec2(11.5, 0.0086);
      float w = 6.28318530718 * groove.x;
      vec2 lane = icePulse(q, 0.276, 1.0);
      vec2 shape = lane * (0.0042 + groove.y * cos(w * q));
      shape.x -= lane.y * groove.y * w * sin(w * q);
      return shape + icePulse(q + 0.206, 0.075, 0.006);
    }
  }

  vec4 iceStripes(vec3 up, float k, vec3 axis, uint seed, float profile, vec4 belt) {
    float alignment = dot(up, axis);
    float cap = clamp((abs(alignment) - 0.8) / 0.18, 0.0, 1.0);
    vec4 a = landformNoise(up * k * 0.31, seed);
    vec4 b = landformNoise(up * k * 1.65, seed + 101u);
    vec4 c = landformNoise(up * k * 0.088, seed + 239u);
    bool paired = profile == ICE_RIDGES;
    bool regional = (profile == ICE_FAULTS && uIceAxis.w != 0.0) || uIceAxis.w == ICE_MIRANDA;
    bool anchored = uIceAxis.w == ICE_ARIEL;
    bool fractured = profile == ICE_FAULTS && uIceAxis.w == 0.0;
    float frequency = fractured ? 0.64 : !regional || anchored ? 1.0 : (uIceAxis.w == ICE_TITANIA ? 0.32 : 0.56);
    float arc = fractured ? 0.79 : paired ? 0.91 : (regional && !anchored ? 0.81 : 0.57);
    float shear = paired ? 3.15 : 1.6;
    float phase = k * alignment * frequency + arc * a.w + 0.048 * b.w + shear * c.w;
    float line = floor(phase + 0.5);
    uint key = seed ^ (uint(int(line)) * 73856093u);
    float gap = fractured ? 0.47 : paired ? 0.2 : (anchored ? 0.54 : (regional ? 0.34 : 0.0));
    if (impactRandom(key + 5u) < gap) return vec4(0.0);
    float offset = 0.34 * (impactRandom(key) - 0.5);
    float width = 1.0, flank = 0.0;
    float wander = fractured ? 0.079 : anchored ? 0.035 : 0.1;
    vec4 drift = vec4(0.0);
    if (paired || regional || fractured) {
      drift = landformNoise(up * k * 0.53, key + 17u);
      if (fractured) {
        offset = 0.16 * (impactRandom(key) - 0.5);
        width = 0.83 + 0.28 * impactRandom(key + 3u);
      } else {
        offset = anchored ? 0.26 * (impactRandom(key) - 0.5) - 0.021 : (paired ? 0.28 : 0.2) * (impactRandom(key) - 0.5);
        width = paired ? 0.94 + 0.46 * impactRandom(key + 3u) : 0.68 + 0.43 * impactRandom(key + 3u);
      }
      offset += wander * drift.w;
      flank = 1.16 * (impactRandom(key + 4u) - 0.5);
    }
    float q = (phase - line + offset) / width;
    vec2 shape = iceSection(q, profile, flank);
    float fork = 0.0;
    if (regional && uIceAxis.w != ICE_MIRANDA && impactRandom(key + 6u) < 0.55) {
      vec2 branch = icePulse(q - sign(flank) * (0.092 + 0.112 * drift.w), 0.059, -0.008);
      shape += branch;
      fork = -sign(flank) * 0.112 * branch.x;
    }
    float age = clamp(0.65 + a.w + 0.23 * b.w + 1.7 * c.w + 0.86 * (impactRandom(key + 2u) - 0.5)
                    + 0.95 * drift.w, 0.0, 1.0);
    float height = 0.55 + 0.45 * impactRandom(key + 1u);
    float strength = height * smoothstep(0.0, 1.0, age);
    float taper = 1.0 - smoothstep(0.0, 1.0, cap);
    float slope = shape.x * strength * taper / width;
    float wear = shape.y * height * iceDerivative(age) * taper;
    vec3 g = axis * (frequency * slope - shape.y * strength * sign(alignment) * iceDerivative(cap) / (0.18 * k))
           + a.xyz * (0.31 * (arc * slope + wear)) + b.xyz * (1.65 * (0.048 * slope + 0.23 * wear))
           + c.xyz * (0.088 * (shear * slope + 1.7 * wear))
           + drift.xyz * (0.53 * (wander * slope + 0.95 * wear + fork * strength * taper));
    vec4 result = vec4(g, shape.y * strength * taper);
    return belt.w * result + vec4(belt.xyz * (result.w / k), 0.0);
  }

  vec4 iceSputnik(vec3 d) {
    float y = (d.y - 0.26) / 0.61;
    float width = 0.366 + 0.134 * y;
    float z = (d.z - 0.055 * y) / width;
    float x = d.x - 1.0;
    float t = clamp((x*x + y*y + z*z - 0.51) / 0.54, 0.0, 1.0);
    float dy = (y - z * (0.055 + 0.134 * z) / width) / 0.61;
    return vec4(vec3(x, dy, z / width) * (-2.0 * iceDerivative(t) / 0.54), 1.0 - smoothstep(0.0, 1.0, t));
  }

  void iceNearest(vec3 p, uint seed, uint mask, out vec4 a, out vec4 b) {
    // A site moves at most .48, and a farther neighbour cannot beat
    // sqrt(1.02). Spatial bounds keep ANGLE from unrolling 27 sites at
    // every call in the terrain and boulder variants.
    ivec3 lo = ivec3(ceil(p - 1.49)), hi = ivec3(floor(p + 1.49));
    a = vec4(0.0, 0.0, 0.0, 1.02);
    b = a;
    for (int i = lo.x; i <= hi.x; ++i) for (int j = lo.y; j <= hi.y; ++j) for (int k = lo.z; k <= hi.z; ++k) {
      ivec3 cell = ivec3(i, j, k);
      uint h = impactHashBits(impactKey(uvec3(cell) & mask, seed));
      vec3 delta = p - vec3(cell) - 0.96 * (vec3(uvec3(h, h >> 10u, h >> 20u) & 1023u) / 1023.0 - 0.5);
      float dist = dot(delta, delta);
      if (dist < a.w) {
        b = a;
        a = vec4(delta, dist);
      } else if (dist < b.w) b = vec4(delta, dist);
    }
  }

  vec4 iceSlab(vec3 p, vec4 a, vec4 b) {
    vec3 face = 0.011 * (fract(p - a.xyz + 0.5) - 0.5);
    float gap = 0.0, width = 0.14;
    float top = 0.018 + dot(face, a.xyz);
    if (uIceAxis.w == ICE_EUROPA) {
      gap = 0.044 + 7.0 * face.y;
      width = 0.092 + 3.0 * face.x;
      float intact = 0.25 + 0.75 * smoothstep(-0.0049, -0.0006, face.z);
      vec2 axis = vec2(3300.0 * face.x + 5.5, 4200.0 * face.y);
      float mark = dot(axis, a.xy) + 620.0 * face.z;
      top = intact * (top - 0.003 + 0.38 * face.z + 0.0025 * sin(mark));
      face = intact * (face + vec3(axis * (0.0025 * cos(mark)), 0.0));
    }
    float lip = clamp((b.w - a.w - gap) / width, 0.0, 1.0);
    float edge = clamp((a.w - 0.62) / 0.21, 0.0, 1.0);
    float keep = 1.0 - smoothstep(0.0, 1.0, edge);
    float raised = top * smoothstep(0.0, 1.0, lip) - 0.01;
    vec3 g = (b.xyz - a.xyz) * (2.0 * top * keep * iceDerivative(lip) / width)
           + face * (keep * smoothstep(0.0, 1.0, lip)) - a.xyz * (2.0 * raised * iceDerivative(edge) / 0.21);
    return vec4(g, keep * raised);
  }

  vec4 iceCells(vec3 p, uint seed, bool pits, bool slabs) {
    vec4 warp = landformNoise(p * 1.4, seed + 101u);
    const vec3 bend = vec3(0.083, -0.051, 0.057);
    vec4 a, b;
    iceNearest(p + bend * warp.w, seed, 0xffffffffu, a, b);
    if (slabs) {
      vec4 f = iceSlab(p + bend * warp.w, a, b);
      return vec4(f.xyz + warp.xyz * (1.4 * dot(bend, f.xyz)), f.w);
    }
    float edge = clamp((b.w - a.w) / 0.117, 0.0, 1.0);
    float width = pits ? 0.38 : 0.77;
    float core = clamp(a.w / width, 0.0, 1.0);
    float joint = pits ? -0.0038 : 0.00225;
    float dome = pits ? -0.016 : 0.00094;
    float cutoff = clamp((a.w - 0.68) / 0.21, 0.0, 1.0);
    float gap = 1.0 - smoothstep(0.0, 1.0, cutoff);
    float jointMask = 1.0 - smoothstep(0.0, 1.0, edge);
    float height = joint * (0.26 - gap * jointMask) + dome * (1.0 - smoothstep(0.0, 1.0, core));
    vec3 g = (b.xyz - a.xyz) * (2.0 * joint * gap * iceDerivative(edge) / 0.117)
           + a.xyz * (2.0 * joint * iceDerivative(cutoff) * jointMask / 0.21)
           - a.xyz * (2.0 * dome * iceDerivative(core) / width);
    return vec4(g + warp.xyz * (1.4 * dot(bend, g)), height);
  }

  vec4 iceScallops(vec3 p, uint seed) {
    vec4 b = landformNoise(0.78 * p, seed);
    const vec3 warp = vec3(0.26, -0.19, 0.16);
    vec4 v = landformNoise(p + warp * b.w, seed + 101u);
    vec3 g = v.xyz + b.xyz * (0.78 * dot(warp, v.xyz));
    float t = clamp((v.w + 0.67) / 0.51, 0.0, 1.0);
    return vec4(g * (0.021 * iceDerivative(t) / 0.51) + b.xyz * (0.003 * 0.78),
                0.021 * (smoothstep(0.0, 1.0, t) - 0.76) + 0.003 * b.w);
  }

  vec4 iceChaos(vec3 p, uint seed, vec4 rafts) {
    vec4 floes = iceCells(0.93 * p, seed + 347u, false, true);
    vec4 rubble = iceScallops(1.46 * p, seed + 659u);
    floes.xyz *= 0.93;
    rubble.xyz *= 1.46;
    vec4 debris = mix(floes, rubble, 0.46);
    vec4 shear = landformNoise(0.39 * p, seed + 59u);
    float t = clamp(0.46 + 1.75 * shear.w, 0.0, 1.0);
    float weather = smoothstep(0.0, 1.0, t);
    float gap = clamp((0.002 - rafts.w) / 0.012, 0.0, 1.0);
    float fill = 0.69 * smoothstep(0.0, 1.0, gap);
    float broken = mix(weather, 1.0, fill);
    vec3 g = shear.xyz * (0.39 * 1.75 * (1.0 - fill) * iceDerivative(t));
    g -= rafts.xyz * ((1.0 - weather) * (0.69 / 0.012) * iceDerivative(gap));
    return mix(rafts, debris, broken) + vec4(g * (debris.w - rafts.w), 0.0);
  }

  vec4 iceErode(vec4 h, vec3 up, float k, uint seed, float f, float base) {
    vec4 field = landformNoise(up * f, seed);
    float t = clamp(0.42 + 1.48 * field.w, 0.0, 1.0);
    float weight = mix(base, 1.0, smoothstep(0.0, 1.0, t));
    vec3 g = field.xyz * ((1.0 - base) * 1.48 * iceDerivative(t) * h.w * (f / k));
    return weight * h + vec4(g, 0.0);
  }

  vec4 iceConamara(vec3 d) {
    if (d.z < 0.96) return vec4(0.0);
    float y = (d.y - 0.161) / 0.046;
    float x = (d.x + 0.049) / 0.031 + 0.16 * y;
    float t = clamp((x * x + y * y - 0.32) / 0.68, 0.0, 1.0);
    vec3 g = vec3(x / 0.031, (y + 0.16 * x) / 0.046, 0.0) * (-2.0 * iceDerivative(t) / 0.68);
    return vec4(g, 1.0 - smoothstep(0.0, 1.0, t));
  }

  vec4 iceBand(vec3 up, int band, float aperture, vec4 belt) {
    float profile = ICE_PROFILE;
    float span = band == 0 ? uIcePeriods.x : uIcePeriods.y;
    float k = 1.0 / (ICE_STEP * span);
    uint seed = uint(band == 0 ? uImpactSeeds.x : uImpactSeeds.y);
    // Outside the mask the band is flat. Only a positive region weight adds slabs.
    vec4 shape = vec4(0.0), region = vec4(0.0);
    bool northern = profile == ICE_FAULTS && uIceAxis.w == ICE_CHARON && up.y > 0.08;
    vec4 pits = vec4(0.0);
    if (profile == ICE_CRATERS || northern) {
      float density = northern ? 0.86 : (band == 0 ? 0.78 : 0.91);
      pits = impactBand(up, k, seed, density, aperture / span);
    }
    if (profile == ICE_CRATERS) {
      shape = 0.75 * pits;
      if (uIceAxis.w == ICE_CALLISTO) shape = iceErode(shape, up, k, seed + 107u, 3.2 * k, 0.47);
      if (uIceAxis.w == ICE_RHEA) shape = iceErode(shape, up, k, seed + 107u, 0.7 * k, 0.24);
    } else if (profile == ICE_PLAINS || profile == ICE_PITS) {
      vec4 mask = profile == ICE_PLAINS && uIceAxis.w == ICE_PLUTO ? iceSputnik(up) : vec4(0.0, 0.0, 0.0, 1.0);
      if (band == 0) {
        if (mask.w > 0.0) {
          vec4 cell = iceCells(up * k, seed, profile == ICE_PITS, false);
          shape = mask.w * cell + vec4(mask.xyz * (cell.w / k), 0.0);
        }
      } else {
        shape = iceScallops(up * k, seed);
        region = vec4(mask.xyz * (4.0 * (1.0 - 2.0 * mask.w)), 4.0 * mask.w * (1.0 - mask.w));
      }
      if (uIceAxis.w == ICE_TRITON) {
        shape = iceErode(shape, up, k, uint(uImpactSeeds.z), 43.0, band == 0 ? 0.07 : 0.32);
      }
      if (uIceAxis.w == ICE_MAKEMAKE && band == 0) {
        shape = iceErode(shape, up, k, uint(uImpactSeeds.z), 17.0, 0.12);
      }
    } else {
      shape = iceStripes(up, k, band == 0 ? uLandformAxis.xyz : uIceAxis.xyz, seed, profile, belt);
      if (northern) {
        float t = clamp((up.y - 0.08) / 0.26, 0.0, 1.0);
        float tilt = (0.48 * pits.w - shape.w) * iceDerivative(t) / (0.26 * k);
        shape = mix(shape, 0.48 * pits, smoothstep(0.0, 1.0, t));
        shape.y += tilt;
      }
      if (profile == ICE_RIDGES && band != 0 && uIceAxis.w == ICE_EUROPA) region = iceConamara(up);
    }
    if (region.w > 0.0) {
      float scale = uIceAxis.w == ICE_EUROPA ? 0.49 : 0.55;
      vec4 slabs = iceCells(up * (scale * k), seed, false, true);
      slabs.xyz *= scale;
      if (profile == ICE_RIDGES) slabs = iceChaos(up * k, seed, slabs);
      vec3 g = region.xyz * ((slabs.w - shape.w) / k);
      shape = mix(shape, slabs, region.w) + vec4(g, 0.0);
    }
    return shape;
  }
`
