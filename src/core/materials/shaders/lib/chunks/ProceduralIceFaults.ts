import { LANDFORM_ID } from '@/core/terrain/landformProfiles'

/** Linear shear zones in body coordinates, shared by the orbital colour
 * pass and the relief shader. Local drift and branches interrupt each
 * family of cracks. No parameter depends on a map seam or a patch ID. */
export const proceduralIceFaults = /* glsl */ `
  // xyz is the axis across the rift, w the signed position in the lane.
  vec4 iceLane(vec3 up, vec3 axis, float span, float bend, float chip) {
    float x = dot(axis, up) * span;
    float phase = x + 0.35 * sin(1.63 * x + 0.73 * bend) + 0.18 * bend + 0.023 * chip;
    return vec4(axis - up * dot(axis, up), fract(phase + 0.5) - 0.5);
  }

  // A dark channel, paired banks and a thinner fracture splitting away.
  float iceRift(vec4 lane, float drift, float pixel, inout vec3 tilt) {
    float width = mix(0.009, 0.017, drift);
    float d = abs(lane.w);
    float feather = max(pixel, width * 0.68);
    float cut = 1.0 - smoothstep(0.0, width + pixel, d);
    float bank = 1.0 - smoothstep(0.0, feather, abs(d - width * 1.46));
    float twin = lane.w - (0.05 + 0.14 * drift);
    float split = 1.0 - smoothstep(0.0, feather, abs(twin));
    float resolve = width / (width + pixel);
    float fringe = 1.0 - smoothstep(width, width * 4.0 + pixel, d);
    tilt += lane.xyz * resolve * (lane.w * cut * 0.43 / width -
      sign(lane.w) * (d - 1.46 * width) / feather * bank * 0.29 +
      twin * split * 0.22 / feather);
    return resolve * (0.42 * bank - 0.76 * cut - 0.38 * split) - 0.16 * fringe;
  }

  // Warm older fractures persist under a younger set running across them.
  float iceTectonics(vec3 up, vec3 offset, int style, float pixel, out vec3 tilt) {
    vec3 a = normalize(offset + vec3(7.5, 2.4, 5.3));
    vec3 pole = abs(a.y) > 0.8 ? vec3(1,0,0) : vec3(0,1,0);
    vec3 side = normalize(cross(a, pole));
    vec3 b = normalize(side + 0.54 * a + 0.39 * cross(a, side));
    vec3 c = normalize(cross(b, a) - 0.43 * b);
    float drift = landformNoise(up * 6.7 + offset.yzx, 811u).w;
    float age = landformNoise(up * 8.6 - offset, 515u).w;
    float chip = landformNoise(up * 51.0 + offset, 173u).w;
    float bank = landformNoise(up * 27.0 - offset.yzx, 17u).w;
    float strength = style == ${LANDFORM_ID['ice-craters']} ? 0.17 :
                     (style == ${LANDFORM_ID['ice-pits']} ? 0.42 : 1.0);
    float sheets = style == ${LANDFORM_ID['ice-plains']} ? smoothstep(-0.15, 0.42, age + 0.15 * chip) : 1.0;
    float shear = style == ${LANDFORM_ID['ice-grooves']} ? 7.7 : 4.7;
    vec4 old = iceLane(up, a, shear, drift + 0.12 * bank, chip);
    vec4 young = iceLane(up, b, 7.6, age + 0.16 * chip, -bank);
    vec4 narrow = iceLane(up, c, 11.4, drift - 0.56 * age, bank + 0.28 * chip);
    float keep = smoothstep(-0.28, 0.33, age + 0.23 * chip);
    float cracks = smoothstep(-0.22, 0.28, -age - 0.4 * drift + 0.2 * bank);
    float broken = smoothstep(-0.36, 0.31, drift + 0.23 * bank + 0.11 * chip + 0.05);
    vec3 t0 = vec3(0.0), t1 = vec3(0.0), t2 = vec3(0.0);
    float first = iceRift(old, 0.5 + 0.38 * age, pixel * shear, t0);
    float last = iceRift(young, 0.38 - 0.31 * drift, pixel * 7.6, t1);
    float fault = iceRift(narrow, 0.25 + 0.21 * bank, pixel * 11.4, t2);
    float lanes = first * keep + 0.81 * last * broken + 0.83 * fault * cracks;
    tilt = (t0 * keep + t1 * broken + t2 * cracks) * strength * sheets;
    if (style == ${LANDFORM_ID['ice-grooves']}) {
      // Packs of finer striae in the grooved terrain only.
      float x = 85.0 * old.w + 2.45 * chip;
      float pack = keep * (1.0 - smoothstep(0.07, 0.23, abs(old.w))) * (1.0 - smoothstep(0.001, 0.007, pixel));
      lanes += pack * 0.22 * sin(x);
      tilt += pack * 0.074 * cos(x) * old.xyz;
    }
    return lanes * strength * sheets;
  }
`
