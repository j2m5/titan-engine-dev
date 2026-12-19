import { glslFloat } from './WaterGlint'

// Integer wavelengths fit a 20 m tile and thus the shared detail wrap. The
// non-parallel 3D carriers are projected into each surface tangent plane.
const carriers = [
  [15, 5, 17], [-31, 16, 20], [28, -52, 16], [68, 34, 93]
]
const axis = (i: number) => `vec4(${carriers.map(c => glslFloat(c[i])).join(', ')})`

export const waterWindFunctions = /* glsl */ `
  #ifdef USE_WATER_GRID
    // Trace the view to the bed and then back to the sunlit surface using
    // Snell's law. Folded wave fronts are an approximation of focusing there.
    // The integer frequencies tile in metres and the ridges fade before aliasing.
    vec3 waterCaustics(vec3 p, vec3 up, vec3 n, vec3 eye, vec3 sun, float depth, float time, float footprint) {
      float light = smoothstep(0.06, 0.62, dot(sun, up));
      float range = smoothstep(0.10, 0.95, depth) * (1.0 - smoothstep(6.0, 16.0, depth));
      float weight = range * light * (1.0 - smoothstep(0.05, 0.28, footprint));
      weight *= min(1.0, 0.67 * uWaterRippleStrength + 0.7 * uWaterSwell);
      if (weight <= 0.0) return vec3(0.0);

      vec3 viewRay = refract(-eye, n, 0.752);
      vec3 lightRay = refract(-sun, up, 0.752);
      vec3 path = viewRay / max(-dot(viewRay, up), 0.4) - lightRay / max(-dot(lightRay, up), 0.4);
      vec3 q = p + depth * path;
      vec3 cycles = mod(q, 20.0) * (2.0 * PI / 20.0);
      vec3 a = mat3(5.0, -2.0, 3.0,  1.0, 4.0, -4.0,  -3.0, 2.0, 5.0) * cycles;
      a += time * vec3(0.75, -1.08, 0.52);
      vec3 b = a + 1.54 * sin(a.zxy - 0.6 * time) - 0.73 * cos(a.yzx * 2.0 + time);
      vec3 focus = abs(sin(b + 0.6 * cos(b.yzx - time)));
      float ridge = min(focus.x, min(focus.y, focus.z));
      float peak = 1.0 - smoothstep(0.01, 0.11 + 0.7 * footprint, ridge);
      return weight * peak * 0.17 * exp(-2.2 * uWaterAbsorption * depth);
    }
  #endif

  vec4 windCycles(vec3 axis) {
    return ${axis(0)} * axis.x + ${axis(1)} * axis.y + ${axis(2)} * axis.z;
  }

  vec3 waterShortSlopes(vec3 p, vec3 up, float time, vec3 dx, vec3 dy, float strength, inout float variance) {
    const vec4 count = vec4(${carriers.map(c => glslFloat(Math.hypot(...c))).join(', ')});
    vec4 projected = max(abs(windCycles(dx)), abs(windCycles(dy))) * 0.05;
    vec4 passBand = 1.0 - smoothstep(vec4(0.20), vec4(0.45), projected);
    vec4 amplitude = strength * vec4(0.047, 0.046, 0.034, 0.024);
    // Filter unresolved normal energy into the specular lobe.
    vec4 along = windCycles(up) / count;
    variance += 0.5 * dot(amplitude * amplitude, (1.0 - along * along) * (1.0 - passBand * passBand));
    // Independent short wind patches disrupt long parallel crests. The
    // derivative is in cell coordinates so each gain is a slope, not a height.
    float pixel = max(length(dx), length(dy));
    vec2 band = 1.0 - smoothstep(vec2(0.095, 0.026), vec2(0.34, 0.085), vec2(pixel));
    vec2 slopes = strength * vec2(0.046, 0.028);
    variance += dot(slopes * slopes, 1.0 - band * band);
    if (dot(passBand, passBand) <= 0.0) return vec3(0.0);
    vec4 speed = sqrt((9.81 * 2.0 * PI / 20.0) * count);
    vec4 phase = windCycles(mod(p, 20.0)) * (2.0 * PI / 20.0) - speed * time;
    // Small groups moving with the wind keep troughs smoother than gusts.
    float turn = waterPattern(p + vec3(0.72, 0.32, -0.43) * time, 16384u);
    vec3 chopSlope, fineSlope;
    vec3 drift = p - time * vec3(0.84, 0.34, -0.5);
    float chop = waterPatternGradient(drift + vec3(0.42, 0.36, -0.24) * turn, 65536u, chopSlope);
    float fine = waterPatternGradient(p + vec3(0.31, -0.23, -0.38) * time, 262144u, fineSlope);
    phase += vec4(3.2, -4.4, 4.7, -6.1) * turn + vec4(-1.9, 2.3, 3.2, -3.6) * chop * band.x;
    phase += vec4(0.15, 0.37, -0.71, 0.96) * fine * band.y;
    vec4 s = (amplitude * passBand / count) * cos(phase);
    vec3 n = vec3(dot(s, ${axis(0)}), dot(s, ${axis(1)}), dot(s, ${axis(2)}));
    n += chopSlope * (slopes.x * band.x) + fineSlope * (slopes.y * band.y);
    return n - dot(up, n) * up;
  }
`
