// Reconstruct premultiplied HDR from neighbours with matching scene depths.
// Without a matching sample, the caller raymarches this full-resolution pixel.
export const nebulaUpsamplingChunk = `
  uniform sampler2D uLowResolutionMap;
  uniform vec2 uLowResolutionSize;
  uniform float uLowResolutionEnabled;

  bool nebulaMatchingDepth(float a, float b) {
    bool skyA = a >= 1.0 - 1e-6;
    bool skyB = b >= 1.0 - 1e-6;
    if (skyA != skyB) return false;
    // z * logFar is log2(1 + view depth): 0.014 is approximately a 1% change
    // in distance, independent of the camera's far plane and world scale.
    return skyA || abs(a - b) * uLogFarFactor <= 0.014;
  }

  #ifdef NEB_SAMPLE_FIELD
  uniform mat4 projectionMatrix;

  // Catmull-Rom retains distant strand contrast. Up close, the field is
  // smooth over several pixels, so blend toward a cubic B-spline instead.
  vec4 nebCubicWeights(float t, float softness) {
    float r = 1.0 - t;
    vec4 sharp = vec4(-0.5 * t * r * r, 1.0 - t*t * (2.5 - 1.5*t),
                       1.0 - r*r * (2.5 - 1.5*r), -0.5 * r * t * t);
    vec4 soft = vec4(r*r*r, 4.0 - t*t * (6.0 - 3.0*t), 4.0 - r*r * (6.0 - 3.0*r), t*t*t) / 6.0;
    return mix(sharp, soft, softness);
  }

  bool nebulaSkyCubic(ivec2 base, vec2 f, out vec4 result) {
    float voxelPixels = uLowResolutionSize.y * abs(projectionMatrix[1][1]) /
      (max(length(uCameraLocal), 0.7) * float(textureSize(uDensityTex, 0).x));
    float softness = mix(0.12, 1.0, smoothstep(3.0, 7.0, voxelPixels));
    vec4 wx = nebCubicWeights(f.x, softness);
    vec4 wy = nebCubicWeights(f.y, softness);
    vec4 lo = vec4(1e30), hi = vec4(-1e30);
    vec4 sum = vec4(0.0);
    for (int y = 0; y < 4; y++) {
      for (int x = 0; x < 4; x++) {
        ivec2 p = clamp(base + ivec2(x, y) - 1, ivec2(0), ivec2(uLowResolutionSize) - 1);
        vec2 sourceUV = (vec2(p) + 0.5) / uLowResolutionSize;
        // Keep the existing depth-aware path for silhouettes and foregrounds.
        if (texture(uSceneDepth, sourceUV).r < 1.0 - 1e-6) return false;
        vec4 sampleColor = texelFetch(uLowResolutionMap, p, 0);
        sum += sampleColor * (wx[x] * wy[y]);
        if (x >= 1 && x <= 2 && y >= 1 && y <= 2) {
          lo = min(lo, sampleColor);
          hi = max(hi, sampleColor);
        }
      }
    }
    // Suppress negative lobes and overshoot without clipping HDR highlights.
    result = clamp(sum, lo, hi);
    return true;
  }
  #endif

  bool nebulaLowResolution(out vec4 result) {
    if (uLowResolutionEnabled < 0.5 || uSceneDepthEnabled < 0.5) return false;
    vec2 uv = gl_FragCoord.xy / uResolution;
    // At 2:1, scale by exactly 0.5. Normalizing first can perturb the
    // bilinear weights differently in the combined and stencil shaders.
    vec2 pixel = gl_FragCoord.xy * (uLowResolutionSize / uResolution) - 0.5;
    ivec2 base = ivec2(floor(pixel));
    vec2 f = fract(pixel);
    vec4 weights = vec4((1.0-f.x)*(1.0-f.y), f.x*(1.0-f.y), (1.0-f.x)*f.y, f.x*f.y);
    float depth = texture(uSceneDepth, uv).r;
    #ifdef NEB_SAMPLE_FIELD
    if (depth >= 1.0 - 1e-6 && uLowResolutionSize.x < uResolution.x && nebulaSkyCubic(base, f, result)) return true;
    #endif
    result = vec4(0.0);
    float weightSum = 0.0;
    for (int i = 0; i < 4; i++) {
      if (weights[i] <= 0.0) continue;
      ivec2 p = clamp(base + ivec2(i % 2, i / 2), ivec2(0), ivec2(uLowResolutionSize) - 1);
      // The shared target may be larger than this volume's viewport. Fetch by
      // texel, while scene depth uses that viewport's normalized coordinates.
      vec2 sourceUV = (vec2(p) + 0.5) / uLowResolutionSize;
      if (!nebulaMatchingDepth(depth, texture(uSceneDepth, sourceUV).r)) continue;
      result += texelFetch(uLowResolutionMap, p, 0) * weights[i];
      weightSum += weights[i];
    }
    // A silhouette can reject some neighbours without invalidating the others.
    // Normalize RGB and alpha together to retain premultiplied HDR and opacity.
    if (weightSum <= 0.0) return false;
    result /= weightSum;
    return true;
  }
`
