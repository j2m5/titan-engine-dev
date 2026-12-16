import { BEDROCK_STEP_RADIANS } from '@/core/terrain/cubeSphere'
import { ICE_CRATER_FEATHER } from '@/core/terrain/impactCraters'
import { LANDFORM_ID } from '@/core/terrain/landformProfiles'
import { terrainImpactSampler } from './TerrainOrbitalImpacts'

/** Geometry in cells, gradient in xyz, height in w. The CPU counterpart is
 * iceRelief.ts. Keep the integer hash and derivatives in sync, see orbitalIce.gpu.ts. */
export const terrainIceBands = /* glsl */ `
  ${terrainImpactSampler(ICE_CRATER_FEATHER)}

  uniform vec4 uIceAxis; // cross-cutting axis, geographic region (+Sputnik, -Conamara)
  uniform vec2 uIcePeriods;
  const float ICE_STEP = ${BEDROCK_STEP_RADIANS};
  const float ICE_RIDGES = ${LANDFORM_ID['ice-ridges']}.0;
  const float ICE_PLAINS = ${LANDFORM_ID['ice-plains']}.0;
  const float ICE_FAULTS = ${LANDFORM_ID['ice-faults']}.0;
  const float ICE_CRATERS = ${LANDFORM_ID['ice-craters']}.0;
  const float ICE_GROOVES = ${LANDFORM_ID['ice-grooves']}.0;
  const float ICE_PITS = ${LANDFORM_ID['ice-pits']}.0;

  float iceDerivative(float x) { return 6.0 * x * (1.0 - x); }

  vec4 iceNoise(vec3 p, uint seed) {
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
    return vec4(12.0 * t * (1.0 - t) * g, 2.0 * mix(h.x, h.y, u.z) - 1.0);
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
    }
    if (profile == ICE_FAULTS) {
      return icePulse(q + 0.092, 0.13, 0.017) + icePulse(q - 0.021, 0.068, -0.026)
           + icePulse(q - 0.124, 0.165, 0.007);
    }
    float w = 6.28318530718 * 11.5;
    vec2 lane = icePulse(q, 0.276, 1.0);
    vec2 shape = lane * (0.0042 + 0.0086 * cos(w * q));
    shape.x -= lane.y * 0.0086 * w * sin(w * q);
    return shape + icePulse(q + 0.206, 0.075, 0.006);
  }

  vec4 iceStripes(vec3 up, float k, vec3 axis, uint seed, float profile) {
    float alignment = dot(up, axis);
    float cap = clamp((abs(alignment) - 0.8) / 0.18, 0.0, 1.0);
    vec4 a = iceNoise(up * k * 0.31, seed);
    vec4 b = iceNoise(up * k * 1.65, seed + 101u);
    vec4 c = iceNoise(up * k * 0.088, seed + 239u);
    bool paired = profile == ICE_RIDGES;
    float arc = paired ? 0.91 : 0.57;
    float shear = paired ? 3.15 : 1.6;
    float phase = k * alignment + arc * a.w + 0.048 * b.w + shear * c.w;
    float line = floor(phase + 0.5);
    uint key = seed ^ (uint(int(line)) * 73856093u);
    float offset = 0.34 * (impactRandom(key) - 0.5);
    float width = 1.0, flank = 0.0;
    vec4 drift = vec4(0.0);
    if (paired) {
      if (impactRandom(key + 5u) < 0.2) return vec4(0.0);
      drift = iceNoise(up * k * 0.53, key + 17u);
      offset = 0.28 * (impactRandom(key) - 0.5) + 0.1 * drift.w;
      width = 0.94 + 0.46 * impactRandom(key + 3u);
      flank = 1.16 * (impactRandom(key + 4u) - 0.5);
    }
    vec2 shape = iceSection((phase - line + offset) / width, profile, flank);
    float age = clamp(0.65 + a.w + 0.23 * b.w + 1.7 * c.w + 0.86 * (impactRandom(key + 2u) - 0.5)
                    + 0.95 * drift.w, 0.0, 1.0);
    float height = 0.55 + 0.45 * impactRandom(key + 1u);
    float strength = height * smoothstep(0.0, 1.0, age);
    float taper = 1.0 - smoothstep(0.0, 1.0, cap);
    float slope = shape.x * strength * taper / width;
    float wear = shape.y * height * iceDerivative(age) * taper;
    vec3 g = axis * (slope - shape.y * strength * sign(alignment) * iceDerivative(cap) / (0.18 * k))
           + a.xyz * (0.31 * (arc * slope + wear)) + b.xyz * (1.65 * (0.048 * slope + 0.23 * wear))
           + c.xyz * (0.088 * (shear * slope + 1.7 * wear))
           + drift.xyz * (0.53 * (0.1 * slope + 0.95 * wear));
    return vec4(g, shape.y * strength * taper);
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
    ivec3 base = ivec3(floor(p + 0.5));
    a = vec4(0.0, 0.0, 0.0, 1.02);
    b = a;
    for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) for (int k = -1; k <= 1; k++) {
      ivec3 cell = base + ivec3(i, j, k);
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
    float lip = clamp((b.w - a.w) / 0.14, 0.0, 1.0);
    float edge = clamp((a.w - 0.62) / 0.21, 0.0, 1.0);
    float keep = 1.0 - smoothstep(0.0, 1.0, edge);
    float top = 0.018 + dot(face, a.xyz);
    float raised = top * smoothstep(0.0, 1.0, lip) - 0.01;
    vec3 g = (b.xyz - a.xyz) * (2.0 * top * keep * iceDerivative(lip) / 0.14)
           + face * (keep * smoothstep(0.0, 1.0, lip)) - a.xyz * (2.0 * raised * iceDerivative(edge) / 0.21);
    return vec4(g, keep * raised);
  }

  vec4 iceCells(vec3 p, uint seed, bool pits, bool slabs) {
    vec4 warp = iceNoise(p * 1.4, seed + 101u);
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
    vec4 b = iceNoise(0.78 * p, seed);
    const vec3 warp = vec3(0.26, -0.19, 0.16);
    vec4 v = iceNoise(p + warp * b.w, seed + 101u);
    vec3 g = v.xyz + b.xyz * (0.78 * dot(warp, v.xyz));
    float t = clamp((v.w + 0.67) / 0.51, 0.0, 1.0);
    return vec4(g * (0.021 * iceDerivative(t) / 0.51) + b.xyz * (0.003 * 0.78),
                0.021 * (smoothstep(0.0, 1.0, t) - 0.76) + 0.003 * b.w);
  }

  vec4 iceConamara(vec3 d) {
    if (d.z < 0.96) return vec4(0.0);
    float y = (d.y - 0.161) / 0.046;
    float x = (d.x + 0.049) / 0.031 + 0.16 * y;
    float t = clamp((x * x + y * y - 0.32) / 0.68, 0.0, 1.0);
    vec3 g = vec3(x / 0.031, (y + 0.16 * x) / 0.046, 0.0) * (-2.0 * iceDerivative(t) / 0.68);
    return vec4(g, 1.0 - smoothstep(0.0, 1.0, t));
  }

  vec4 iceBand(vec3 up, int band, float aperture) {
    float profile = uLandformAxis.w;
    float span = uIcePeriods[band];
    float k = 1.0 / (ICE_STEP * span);
    uint seed = uint(uImpactSeeds[band]);
    if (profile == ICE_CRATERS) {
      return 0.75 * impactBand(up, k, seed, band == 0 ? 0.78 : 0.91, aperture / span);
    }
    vec4 shape, region;
    if (profile == ICE_PLAINS || profile == ICE_PITS) {
      vec4 mask = uIceAxis.w > 0.5 ? iceSputnik(up) : vec4(0.0, 0.0, 0.0, 1.0);
      if (band == 0) {
        if (mask.w <= 0.0) return vec4(0.0);
        vec4 cell = iceCells(up * k, seed, profile == ICE_PITS, false);
        return mask.w * cell + vec4(mask.xyz * (cell.w / k), 0.0);
      }
      shape = iceScallops(up * k, seed);
      region = vec4(mask.xyz * (4.0 * (1.0 - 2.0 * mask.w)), 4.0 * mask.w * (1.0 - mask.w));
    } else {
      shape = iceStripes(up, k, band == 0 ? uLandformAxis.xyz : uIceAxis.xyz, seed, profile);
      if (band == 0 || uIceAxis.w > -0.5) return shape;
      region = iceConamara(up);
    }
    if (region.w <= 0.0) return shape;
    vec4 slabs = iceCells(up * (0.55 * k), seed, false, true);
    slabs.xyz *= 0.55;
    vec3 g = region.xyz * ((slabs.w - shape.w) / k);
    return mix(shape, slabs, region.w) + vec4(g, 0.0);
  }
`
