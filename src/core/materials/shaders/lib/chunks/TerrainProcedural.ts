import { LANDFORM_ID } from '@/core/terrain/landformProfiles'
import { proceduralIceFaults } from './ProceduralIceFaults'

export const surfaceWeatheringFunctions = /* glsl */ `
  uint impactHashBits(uint h);

  // Two interlaced lattices of centres, half a cell apart. Only the eight
  // corners around each sample can be closer than .72 after jitter.
  vec4 surfaceBlocks(vec3 p, float pixel, out float tone) {
    vec4 a = vec4(0.,0.,0.,2.);
    vec4 b = a;
    for (int l = 0; l < 2; ++l) {
      vec3 grid = p + float(l) * 0.5;
      vec3 t = fract(grid);
      ivec3 cell = ivec3(floor(grid));
      for (int k = 0; k < 8; ++k) {
        ivec3 v = ivec3(k & 1, (k >> 1) & 1, k >> 2);
        uvec3 u = uvec3(cell + v) & 1023u;
        uint key = u.x + (u.y << 10u) + (u.z << 20u) + (uint(l) << 30u);
        key = impactHashBits(key);
        vec3 jitter = vec3(uvec3(key, key >> 10u, key >> 20u) & 1023u) * (0.56 / 1023.) - 0.28;
        vec3 d = t - vec3(v) - jitter;
        vec4 f = vec4(d, dot(d,d));
        if (f.w < a.w) { b = a; a = f; }
        else if (f.w < b.w) b = f;
      }
    }
    vec3 n = b.xyz - a.xyz;
    float inv = inversesqrt(max(0.001, dot(n,n)));
    float dist = (b.w - a.w) * (0.5 * inv);
    float keep = 1.0 - smoothstep(0.28, 0.49, b.w);
    float w = 0.042 + pixel * 0.66;
    float q = dist / w;
    float cut = 1.0 - smoothstep(0.0, 1.0, q);
    float lip = 1.0 - smoothstep(0.0, 0.8, abs(q - 1.20));
    float ramp = q * cut - 0.58 * (q - 1.20) * lip;
    tone = 0.22 - min(0.49, a.w);
    return vec4(n * (inv * ramp), cut - 0.42 * lip) * (keep * 0.042 / w);
  }

  // Local fractures reuse the same outcrop and scree samples as the host.
  // Axes snapped to a full number of periods over the RTC wrap.
  void surfaceWear(inout vec3 tilt, inout vec3 color, inout float ao,
                   vec3 position, float pixel, float slope, float fade,
                   float region, float seam, vec4 slab, vec4 chip, vec4 grit) {
    float weight = fade * (1.0 - smoothstep(3.0, 15.0, pixel));
    if (weight <= 0.0) return;
    float cliff = smoothstep(0.07, 0.42, slope);
    float material = 0.42 * region - 0.49 * seam + 0.48 * slab.x + 0.27 * chip.x + 0.16 * grit.x;
    float exposed = smoothstep(-0.15, 0.37, material + 0.44 * cliff);
    vec3 tint = vec3(1.0);
    float variation = surfaceVariation();
    if (uSand) {
      vec3 dir = normalize(uFieldOffset.zxy + vec3(17.0, 8.0, 4.0));
      vec3 side = normalize(cross(dir, abs(dir.y) < 0.9 ? vec3(0,1,0) : vec3(1,0,0)));
      vec3 guide = normalize(0.69 * side + 0.45 * dir + 0.38 * cross(dir, side));
      // Long, low banks split into smaller, asymmetric ripples.
      float slopeMask = 1.0 - smoothstep(0.034, 0.23, slope);
      float settled = slopeMask * (1.0 - 0.82 * exposed);
      float breaks = smoothstep(-0.49, 0.48, 0.34 - 0.27 * seam + 0.6 * chip.x + 0.46 * grit.x + 0.52 * slab.x);
      vec3 a = floor(dir * 1624.0 + 0.5) / 1024.0;
      vec3 b = floor((dir + 0.16 * guide) * 6510.0 + 0.5) / 1024.0;
      float p = 6.283185 * (dot(a, position) + 1.12 * seam + 0.42 * slab.x + 0.31 * chip.x + 0.041 * grit.x);
      float q = 6.283185 * (dot(b, position) + 2.04 * slab.x + 0.80 * chip.x + 0.18 * grit.x);
      float bank = settled * (0.32 + 0.68 * breaks) * (1.0 - smoothstep(1.8, 8.0, pixel));
      float ripple = settled * (1.0 - 0.68 * breaks) * (1.0 - smoothstep(0.26, 1.6, pixel));
      vec3 g = dir + 0.16 * slab.yzw + 0.13 * chip.yzw;
      tilt += weight * (0.121 * bank * (cos(p) + 0.36 * cos(2.0 * p - 0.63)) * g
                       + 0.072 * ripple * (cos(q) + 0.31 * cos(2.0 * q - 0.32)) * (dir + 0.16 * guide));
      tint = mix(vec3(0.86, 0.81, 0.75), vec3(1.18, 1.14, 1.04), settled);
      tint *= 1.0 + 0.14 * bank * sin(p) + 0.072 * ripple * sin(q);
    } else {
      vec3 warp = 0.23 * vec3(seam, slab.x, chip.x) + 0.085 * vec3(grit.x, chip.x, slab.x);
      float open = smoothstep(-0.2, 0.42, 0.52 * chip.x + 0.39 * slab.x - 0.22 * seam + 0.25 * region);
      float local = (1.0 - smoothstep(0.65, 3.8, pixel)) * (0.10 + 0.90 * open);
      float tone = 0.0;
      vec4 cracks = vec4(0.0);
      if (local > 0.0) cracks = local * surfaceBlocks(3.0 * position + uFieldOffset + warp, pixel * 0.075, tone);
      float bed = material + 0.085 * grit.x;
      float cut = 1.0 - smoothstep(0.0, 0.24, abs(bed - 0.08));
      float relief = 0.49;
      float shadow = 0.43;
      float ledge = 0.041;
      if (uSurfaceType >= ${LANDFORM_ID['ice-ridges']}) {
        float frozen = 1.0 - smoothstep(-0.20, 0.33, bed + 0.22 * cliff);
        tint = mix(vec3(0.63, 0.84, 0.99), vec3(1.27, 1.22, 1.19), frozen);
        tint *= mix(vec3(1.0), vec3(0.49, 0.66, 0.81), cracks.w);
        relief = 0.44;
        shadow = 0.22;
      } else if (uSurfaceType == ${LANDFORM_ID.volcanic}) {
        tint = mix(vec3(1.19, 1.07, 0.91), vec3(0.61, 0.64, 0.74), exposed);
        relief = 0.70;
        shadow = 0.61;
        ledge = -0.07;
      } else {
        tint = mix(vec3(1.15, 1.11, 1.06), vec3(0.74, 0.77, 0.83), exposed);
        // Loose regolith buries the joints between intact slabs.
        cracks *= 0.10 + 0.56 * exposed;
        tint *= 1.0 + 0.15 * exposed * (chip.x + grit.x);
      }
      tint *= clamp(1.0 + 0.12 * cut - shadow * cracks.w + 0.46 * local * tone, 0.28, 1.54);
      tilt += weight * (relief * cracks.xyz + ledge * cut * (0.30 * slab.yzw + 0.52 * chip.yzw + 0.82 * grit.yzw));
      ao *= 1.0 - weight * clamp(0.19 * cracks.w, 0.0, 0.5);
    }
    color *= mix(vec3(1.0), tint, weight * variation);
  }
`

/** Fill the interval between a texel of the orbital map and the existing
 * metre-scale materials. The analytic gradient is in body space. Limiting
 * each band by angular pixel size keeps the texture fixed during flight. */
export const terrainProceduralFunctions = /* glsl */ `
  ${proceduralIceFaults}

  void applyProceduralRock(inout vec3 local, inout vec3 color, vec3 up, float slope, float pixel) {
    float weight = smoothstep(0.000002, 0.000012, pixel) * (1.0 - smoothstep(0.0015, 0.006, pixel));
    if (weight <= 0.0) return;
    vec3 seed = uFieldOffset;
    float region = landformNoise(up * 13.0 - seed.yxz, 193u).w;
    vec4 bed = landformNoise(up * 58.0 + seed, 7403u).wxyz;
    float joint = bed.x + 0.4 * region;
    float worn = smoothstep(-0.25, 0.42, joint);
    float mantle = mix(0.48, 1.0, worn);
    float steep = smoothstep(0.036, 0.26, slope);
    float exposure = mix(mantle, 1.22, steep);

    // Low ridges break into a finer, less organised grain on the scarps.
    vec3 tilt = vec3(0.0);
    float tone = 0.0;
    float frequency = 205.0;
    float roughness = 1.0;
    // Rotate the lattice at each octave to suppress aligned cubic faces.
    vec3 dir = up;
    mat3 turn = mat3(0.0, 0.8, 0.6, -0.8, 0.36, -0.48, -0.6, -0.48, 0.64);
    mat3 basis = mat3(1.0);
    for (int i = 0; i < 5; ++i) {
      float width = frequency * pixel;
      if (width >= 0.76) break;
      float w = roughness * (1.0 - smoothstep(0.20, 0.76, width));
      vec4 chip = landformNoise(dir * frequency + seed.zxy, 8191u).wxyz;
      float x = chip.x + 0.18 * bed.x;
      // Rounded cusp so a subpixel ridge cannot flip its normal in a frame.
      float r = sqrt(x * x + 0.011 + 0.35 * width * width);
      float k = mix(0.86, 0.36, worn);
      tilt += w * mix(1.0, -x / r, k) * (chip.yzw * basis);
      tone += w * mix(chip.x, 0.34 - r, k);
      dir = turn * dir;
      basis = turn * basis;
      frequency *= 2.75;
      roughness *= 0.89;
    }
    tilt = 0.083 * tilt + 0.022 * bed.yzw;
    tone *= 0.235;
    vec3 tint = vec3(1.0);
    if (uSurfaceType >= ${LANDFORM_ID['ice-ridges']}) {
      vec3 shear;
      float breakage = iceTectonics(up, seed, uSurfaceType, pixel, shear);
      float hard = uSurfaceType == ${LANDFORM_ID['ice-craters']} ? 0.85 :
                   (uSurfaceType == ${LANDFORM_ID['ice-plains']} ? 0.34 : 0.56);
      tilt = hard * tilt + shear;
      tone = tone * (0.32 + 0.52 * hard) + 0.66 * breakage;
      tint += vec3(-0.24, 0.0, 0.14) * min(0.0, breakage);
      if (uSurfaceType == ${LANDFORM_ID['ice-plains']}) {
        // Frost mantles flat plates. Expose bluer ice at broken margins.
        float frost = smoothstep(-0.18, 0.29, region - 0.54 * joint + tone) * (1.0 - steep);
        tint *= mix(vec3(0.72, 0.94, 1.07), vec3(1.46, 1.16, 1.04), frost);
        tilt *= 1.0 - 0.42 * frost;
      } else if (uSurfaceType == ${LANDFORM_ID['ice-faults']}) {
        float slab = smoothstep(-0.15, 0.04, joint + 0.42 * tone);
        tilt += bed.yzw * (0.45 * slab * (1.0 - slab));
        tone += 0.23 * (slab - 0.56) + 0.27 * breakage;
        tint += vec3(0.53, 0.12, -0.13) * min(0.0, breakage);
      } else if (uSurfaceType == ${LANDFORM_ID['ice-pits']}) {
        // Steep hollow edges soften into the same pitted lower terraces.
        float shelf = smoothstep(-0.26, 0.03, joint + tone * 0.87);
        float rim = 4.0 * shelf * (1.0 - shelf);
        tilt += rim * 0.19 * bed.yzw;
        tone += 0.34 * (shelf - 0.65) + 0.16 * rim;
        tint += vec3(-0.23, -0.07, 0.044) * (1.0 - shelf);
      }
    } else if (uSurfaceType == ${LANDFORM_ID.volcanic}) {
      // Weathered plateau fragments within younger, dark sheets. The
      // coloured front is a broken edge of the flow, never a contour map.
      float x = 0.46 * joint + 0.25 * region + 0.68 * tone;
      float crust = smoothstep(-0.15, 0.036, x);
      float scarp = 4.0 * crust * (1.0 - crust);
      tilt += bed.yzw * scarp * 0.11;
      tint *= mix(vec3(0.77, 0.83, 0.97), vec3(1.16, 1.06, 0.96), crust);
      tone += 0.34 * (crust - 0.60) + 0.12 * scarp;
    } else if (uSand) {
      // Stretched deposits turn around exposed rock and decay on steep faces.
      float dust = (1.0 - steep) * (0.88 - 0.36 * worn);
      vec3 axis = normalize(seed.zxy + vec3(17.0, 8.0, 4.0));
      vec3 p = (up - 0.83 * dot(up, axis) * axis) * 1310.0 + seed + 1.6 * joint;
      vec4 f = landformNoise(p, 7109u);
      float band = dust * (1.0 - smoothstep(0.00013, 0.00054, pixel));
      float lee = smoothstep(-0.23, 0.39, f.w);
      vec3 g = f.xyz - 0.83 * dot(f.xyz, axis) * axis;
      tilt = tilt * (1.0 - 0.78 * dust) + g * band * (0.036 + 0.10 * lee);
      tone = tone * (1.0 - 0.67 * dust) + 0.17 * band * (lee - 0.45) + 0.16 * (dust - 0.4);
    } else if (uSurfaceType == ${LANDFORM_ID.eroded}) {
      float terrace = smoothstep(-0.42, 0.13, joint + 0.95 * tone);
      float cut = 4.0 * terrace * (1.0 - terrace);
      tilt = tilt * (0.72 + cut) + 0.058 * cut * bed.yzw;
      tone += 0.19 * (terrace - 0.71) - 0.12 * cut;
      tint += vec3(-0.12, 0.012, 0.096) * cut;
    }
    vec3 tangent = tilt - dot(tilt, up) * up;
    local = normalize(local - weight * exposure * tangent);
    vec3 albedo = tint * max(0.31, 1.0 + exposure * tone);
    color *= mix(vec3(1.0), albedo, weight * surfaceVariation());
  }
`
