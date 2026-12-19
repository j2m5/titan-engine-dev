// Seamless 3D fields in the wrapped, body-fixed coordinates used by the waves.
// Each octave has an integral number of cells per 40,960 m detail period.
// No longitude seam and no projection switch when the camera crosses a pole.
import { WATER_DETAIL_WRAP_METERS } from './waterOctavesMath'

export const waterPatternFunctions = /* glsl */ `
  vec4 waterRandom4(uvec4 h) {
    h ^= h >> 16u;
    h *= 0x7feb352du;
    h ^= h >> 15u;
    h *= 0x846ca68bu;
    h ^= h >> 16u;
    return vec4(h >> 8u) * (2.0 / 16777216.0) - 1.0;
  }

  float waterPatternGradient(vec3 p, uint cells, out vec3 gradient) {
    vec3 q = p * (float(cells) / ${WATER_DETAIL_WRAP_METERS.toFixed(1)});
    uvec3 lo = uvec3(ivec3(floor(q))) & (cells - 1u);
    uvec3 hi = (lo + 1u) & (cells - 1u);
    uvec4 h = uvec4(lo.x, hi.x, lo.x, hi.x) + 0x9e3779b9u * uvec4(lo.y, lo.y, hi.y, hi.y);
    vec3 f = fract(q);
    vec3 derivative = 6.0 * f * (1.0 - f);
    f = f * f * (3.0 - 2.0 * f);
    vec4 loZ = waterRandom4(h + 0x85ebca6bu * lo.z), hiZ = waterRandom4(h + 0x85ebca6bu * hi.z);
    vec4 r = mix(loZ, hiZ, f.z);
    vec4 dz = hiZ - loZ;
    gradient = derivative * vec3(mix(r.y - r.x, r.w - r.z, f.y), mix(r.z - r.x, r.w - r.y, f.x),
      mix(mix(dz.x, dz.y, f.x), mix(dz.z, dz.w, f.x), f.y));
    return mix(mix(r.x, r.y, f.x), mix(r.z, r.w, f.x), f.y);
  }

  float waterPattern(vec3 p, uint cells) {
    vec3 unused;
    return waterPatternGradient(p, cells, unused);
  }
`

// The last breaker and the foam on it share a body-fixed phase. Sample it
// on the mesh for displacement and per pixel for the smaller patches of lace.
export const waterBreakerFunctions = /* glsl */ `
  float waterBreakerPhase(vec3 p, vec3 drift, float dist, float t, out float bank, out float tongue) {
    bank = waterPattern(p + drift * 1.8, 1024u);
    tongue = waterPattern(p - drift * 1.1 + 19.0, 4096u);
    float phase = dist / uFoamWavelengthMeters + t;
    return phase + 0.39 * bank + 0.18 * tongue + 0.065 * waterPattern(p + drift, 8192u);
  }
`

export const waterRunupFunctions = /* glsl */ `
  // Limit horizontal travel on flats, vertical travel on steep shores.
  // Deep or isolated shallow cells cannot flood a nearby depression.
  float waterRunup(vec3 p, vec3 up, vec3 bed, float minDepth, float pitch) {
    if (minDepth > 0.0 || bed.x > 4.0 || bed.x < -0.5 || uWaterSwell < 0.05) return 0.0;
    vec2 spacing = uSlopeTexelMeters * vec2(length(up.xz), 1.0);
    float grade = length(bed.yz / max(spacing, vec2(1e-5)));
    float dist = bed.x / max(grade, 1e-5);
    float zone = smoothstep(-11.0, -6.0, dist) * (1.0 - smoothstep(0.7, 4.0, bed.x));
    zone *= (1.0 - smoothstep(0.22, 0.65, grade)) * waterOctaveWeight(uFoamWavelengthMeters, pitch);
    if (zone <= 0.0) return 0.0;
    float t = uTime / uFoamPeriod;
    float bank, tongue;
    float phase = waterBreakerPhase(p, vec3(1.7, -0.75, 0.6) * t, dist, t, bank, tongue);
    float crest = cos(2.0 * PI * phase);
    float surge = 0.26 + 0.66 * crest + 0.20 * crest * crest;
    float height = min(grade * 3.8, 0.14 + 0.05 * tongue) * min(uWaterSwell, 1.35);
    return zone * height * surge;
  }
`

export const waterSurfFunctions = /* glsl */ `
  // A breaking wave travels towards decreasing distance. The narrow leading lip
  // sheds a wider, porous trail. The local depth controls where it can break.
  float waterSurf(vec3 p, float dist, float depth, float footprint, float width, float t) {
    if (dist >= max(uFoamSurfMeters, 1.5 * uFoamShoreMeters) || depth > 16.0) return 0.0;
    float scale = exp2(clamp(round(log2(uFoamNoiseScale)), -3.0, 3.0));
    vec3 drift = vec3(1.7, -0.75, 0.6) * t;
    float bank, tongue;
    float phase = waterBreakerPhase(p, drift, dist, t, bank, tongue);
    float lag = fract(phase + 0.32) - 0.32;
    float roll = sin(6.2831853 * (phase + 0.08 * tongue));
    float shelf = 1.0 - smoothstep(1.1, 6.0, depth / max(0.35, uWaterSwell));
    float surge = 0.53 + 0.21 * sin(6.2831853 * t + 2.7 * bank) + 0.21 * tongue;
    float swash = 1.0 - smoothstep(surge - 0.28, surge + 0.35, dist / uFoamShoreMeters);
    swash *= 1.0 - smoothstep(0.6, 3.5, depth);
    float zone = smoothstep(0.0, uFoamShoreMeters, dist)
               * (1.0 - smoothstep(0.15 * uFoamSurfMeters, uFoamSurfMeters, dist));
    float breaker = zone * shelf * uFoamSurfStrength;
    if (breaker + swash < 0.0001) return 0.0;

    // Filter the crest at a pixel scale before introducing metre and sub-metre
    // bubbles. Do not rely on screen derivatives inside the sparse foam branch.
    float broadening = clamp(width / uFoamWavelengthMeters, 0.0, 0.15);
    float front = 1.0 - smoothstep(0.012, 0.078 + broadening, abs(lag));
    float trail = smoothstep(-0.02, 0.06, lag) * (1.0 - smoothstep(0.06, 0.41, lag));
    float broken = smoothstep(-0.56, 0.46, 0.78 * tongue - 0.48 * bank + 0.38);
    float peak = breaker * broken * (front * 0.89 + trail * 0.40);
    // Expose wet sand between arrivals and break up the contact line.
    float returning = smoothstep(-0.88, 0.75, cos(6.2831853 * (phase - 0.03)) + 0.60 * tongue);
    float foam = swash * (0.28 + 0.58 * returning) + peak;
    if (foam < 0.001) return 0.0;

    vec3 eddies = p + drift + vec3(0.42, 0.3, -0.27) * (roll + bank);
    float bubbles = waterPattern(eddies, uint(16384.0 / scale)) * waterOctaveWeight(4.5 * scale, footprint);
    float froth = waterPattern(eddies - 0.84 * drift, uint(65536.0 / scale)) * waterOctaveWeight(0.9 * scale, footprint);
    float spray = waterPattern(eddies + 0.27 * drift, uint(262144.0 / scale)) * waterOctaveWeight(0.26 * scale, footprint);
    float turbulence = 0.67 * bubbles + 0.45 * froth + 0.34 * spray;
    float rims = 1.0 - smoothstep(0.03, 0.21, abs(turbulence - 0.18 * tongue));
    float lace = smoothstep(-0.12, 0.47, foam + turbulence + 0.24 * rims - 0.36);
    float detail = waterOctaveWeight(5.5 * scale, footprint);
    return clamp(mix(foam, sqrt(foam) * (0.18 + 0.86 * lace), detail), 0.0, 0.97);
  }
`
