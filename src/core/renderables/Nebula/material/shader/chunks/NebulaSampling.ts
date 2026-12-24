// Two inexpensive probes per interval locate the bright parts of the ray.
// Only use a complete 3D field. Re-evaluating the procedural noise or stellar
// shadow for the probes would cost more than the samples they help place.
export const nebulaSamplingChunk = `
  #if defined(NEB_BAKED_ONLY) && defined(NEB_GUIDED_SAMPLING)
  #define NEB_SAMPLE_FIELD
  const int NEB_BINS = 16;

  float nebSampleWeight(vec3 p) {
    vec2 field = nebulaMedium(p);
    // Favour the much narrower emission peaks, but keep absorbing dust.
    return clamp(6.0 * field.r + 0.42 * field.g, 0.0, 1.0);
  }

  float nebSampleDistribution(vec3 entry, vec3 stride, out float cumulative[NEB_BINS]) {
    float sum = 0.0;
    for (int i = 0; i < NEB_BINS; i++) {
      vec3 p = entry + (float(i) + 0.25) * stride;
      // A nonzero floor keeps room for filaments between the guide probes.
      sum += 1.0 + 16.0 * (nebSampleWeight(p) + nebSampleWeight(p + 0.5 * stride));
      cumulative[i] = sum;
    }
    return sum;
  }
  #endif
`
