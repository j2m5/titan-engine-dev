// A short-range modulation of gas radiance. Interpolate two rows of four
// lattice values in object space without a second 3D texture or a shadow march.
export const nebulaDetailChunk = `
  vec4 nebDetailCorners(ivec3 cell) {
    const uvec3 stride = uvec3(1597334677u, 3812015801u, 2798796415u);
    uvec3 key = uvec3(cell) * stride;
    uvec4 h = uvec4(key.x + key.y + key.z);
    h += uvec4(0u, stride.x, 0u, stride.x) + uvec4(0u, 0u, stride.y, stride.y);
    h = (h ^ (h >> 16u)) * 2246822519u;
    return vec4(h) * (1.0 / 4294967296.0);
  }

  float nebDetailNoise(vec3 p) {
    ivec3 cell = ivec3(floor(p));
    vec3 f = fract(p);
    vec4 layer = mix(nebDetailCorners(cell), nebDetailCorners(cell + ivec3(0, 0, 1)), f.z);
    vec2 row = mix(layer.xy, layer.zw, f.y);
    return mix(row.x, row.y, f.x) - 0.5;
  }

  float nebFineEmission(vec3 p, vec2 medium, float distanceToEye) {
    if (distanceToEye >= 1.65 || uFilamentStrength <= 0.0 ||
        (uMorphology != NEB_IONIZED && uMorphology != NEB_FILAMENTARY)) return 1.0;
    vec3 q = nebStructurePoint(p);
    if (uMorphology == NEB_IONIZED) q = mix(q, q / max(0.48, length(q)), 0.5);
    // Bend fine folds with the local gas and dust so they stay attached to
    // the same banks through a turn. Fade out before the distant image.
    vec3 warp = vec3(medium.rg, medium.r - medium.g);
    float n = nebDetailNoise(q * (2.0 * uFilamentFrequency) + 0.63 * warp + uFilamentOffset);
    float fold = n + 0.51 * (medium.r - 0.46) + 0.19 * (medium.g - 0.3);
    float ridge = 1.0 - smoothstep(0.0, 0.145, abs(fold));
    float weight = min(1.0, 6.0 * uFilamentStrength) * (1.0 - smoothstep(0.7, 1.65, distanceToEye));
    return max(0.15, 1.0 + weight * (1.85 * (ridge - 0.27) + 1.52 * n));
  }
`
