/** Тень одного и того же эллипсоида на листе кольца, пыли и астероидах. */
export const planetShadowFunctions = /* glsl */ `
  float planetShadowAt(vec3 point, vec3 sun, float radius, vec3 axes) {
    if (radius <= 0.0) return 1.0;
    vec3 p = point / axes;
    vec3 ray = normalize(sun / axes);
    float along = dot(p, ray);
    if (along >= 0.0) return 1.0;
    float perp = length(cross(p, ray));
    // Прежняя мягкость полутени — 8% местного радиуса.
    return mix(0.04, 1.0, smoothstep(radius, radius * 1.08, perp));
  }
`
