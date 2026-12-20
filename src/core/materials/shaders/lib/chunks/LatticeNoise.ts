/** Periodic 3D value noise. The input is in cells and the period must be a power of two.
 * Both the value and the derivative are continuous across a wrapped cell boundary. */
export const latticeNoiseFunctions = /* glsl */ `
#ifndef TITAN_LATTICE_NOISE
#define TITAN_LATTICE_NOISE
  vec4 latticeRandom4(uvec4 h) {
    h ^= h >> 16u;
    h *= 0x7feb352du;
    h ^= h >> 15u;
    h *= 0x846ca68bu;
    h ^= h >> 16u;
    return vec4(h >> 8u) * (2.0 / 16777216.0) - 1.0;
  }

  float latticeGradient(vec3 q, uint cells, out vec3 gradient) {
    uvec3 lo = uvec3(ivec3(floor(q))) & (cells - 1u);
    uvec3 hi = (lo + 1u) & (cells - 1u);
    uvec4 h = uvec4(lo.x, hi.x, lo.x, hi.x) + 0x9e3779b9u * uvec4(lo.y, lo.y, hi.y, hi.y);
    vec3 f = fract(q);
    vec3 derivative = 6.0 * f * (1.0 - f);
    f = f * f * (3.0 - 2.0 * f);
    vec4 loZ = latticeRandom4(h + 0x85ebca6bu * lo.z), hiZ = latticeRandom4(h + 0x85ebca6bu * hi.z);
    vec4 r = mix(loZ, hiZ, f.z);
    vec4 dz = hiZ - loZ;
    gradient = derivative * vec3(mix(r.y - r.x, r.w - r.z, f.y), mix(r.z - r.x, r.w - r.y, f.x),
      mix(mix(dz.x, dz.y, f.x), mix(dz.z, dz.w, f.x), f.y));
    return mix(mix(r.x, r.y, f.x), mix(r.z, r.w, f.x), f.y);
  }

  // Switch axes between octaves to break up rows of cells above the poles.
  const mat3 latticeRotation = mat3(0.0, 0.8, 0.6, -0.8, 0.36, -0.48, -0.6, -0.48, 0.64);

  // Normalise the contrast and feature diameter to the simplex fields used
  // by the terrain. The 2^16 period exceeds all body-space domains here.
  float latticeNoise(vec3 q) {
    vec3 unused;
    return 1.14 * latticeGradient(q * 1.69, 65536u, unused);
  }
#endif
`
