// The box includes empty corners and a central cavity. In the two shell
// intervals a unit of physical length gets four units of sampling distance.
// Keep the tails and the core for warped fronts and trilinear filtering.
export const nebulaShellSamplingChunk = `
  #ifdef NEB_SHELL_SAMPLING
  const float NEB_SHELL_WEIGHT = 4.0;

  // Return the two interval starts and their extra lengths in sampling space.
  vec4 nebShellIntervals(vec3 entry, vec3 direction, float pathLength) {
    vec3 origin = (uShapeRotation * entry) * uInvAxis;
    vec3 ray = (uShapeRotation * direction) * uInvAxis;
    float invSpeed = inversesqrt(dot(ray, ray));
    ray *= invSpeed;
    float centre = -dot(origin, ray);
    vec3 nearest = origin + centre * ray;
    float pad = 0.04 + 0.35 * uBoundaryWarp;
    vec2 radii = vec2(1.0 + pad, max(0.0, 1.0 - uShapeThickness - pad));
    vec2 h = sqrt(max(radii * radii - dot(nearest, nearest), vec2(0.0)));
    // A tangent or a miss collapses the corresponding pair of crossings.
    vec4 hit = clamp((centre + vec4(-h.xy, h.yx)) * invSpeed, 0.0, pathLength);
    vec2 extra = (NEB_SHELL_WEIGHT - 1.0) * (hit.yw - hit.xz);
    return vec4(hit.xz + vec2(0.0, extra.x), extra);
  }

  // Invert the piecewise-linear map at segment edges, so optical depth
  // always uses the true length, including segments straddling a boundary.
  float nebShellEdge(float distanceAlongRay, vec4 intervals) {
    vec2 offset = (distanceAlongRay - intervals.xy) * (1.0 - 1.0 / NEB_SHELL_WEIGHT);
    vec2 saved = clamp(offset, vec2(0.0), intervals.zw);
    return distanceAlongRay - saved.x - saved.y;
  }
  #endif
`
