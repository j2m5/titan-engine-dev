import { terrainIceBands } from './TerrainIceBands'

export const terrainIceFunctions = /* glsl */ `
  ${terrainIceBands}
  // Width is in field units. The dark slit, uplift and broken lip use
  // a common signed distance so the highlights stay attached while flying.
  vec4 iceJoint(vec4 field, float width, float focus, float pixel) {
    // Pre-filter an unresolved split before it turns into a dotted line.
    float resolved = width / (width + 0.87 * pixel);
    width += 0.87 * pixel;
    focus *= resolved;
    float q = abs(field.x) / width;
    float core = 1.0 - smoothstep(0.0, 0.55, q);
    float wall = 1.0 - smoothstep(0.06, 1.0, q);
    float lip = smoothstep(0.3, 0.96, q) * (1.0 - smoothstep(0.96, 1.96, q));
    vec3 g = field.yzw * inversesqrt(0.8 + dot(field.yzw, field.yzw));
    return focus * vec4(resolved * g * sign(field.x) * (0.62 * wall * smoothstep(0.0, 0.22, q) - 0.18 * lip),
                        0.72 * core + 0.46 * wall - 0.28 * lip);
  }

  // Sub-mesh relief. Different ice histories remain recognisable even on
  // a level patch between the large features, with the same base textures.
  // xyz perturbs the tangent slope, w modulates the reflectance.
  vec4 iceWeathering(vec3 up, vec3 axis, float radius, float pixel, float slope, vec4 mass,
                     vec4 shear, vec4 block, vec4 chip, vec4 grit) {
    float profile = ICE_PROFILE;
    float focus = 1.0 - smoothstep(6.0, 29.0, pixel);
    if (focus <= 0.0) return vec4(0.0);
    float crisp = 1.0 - smoothstep(0.9, 5.5, pixel);
    float plain = 1.0 - smoothstep(0.15, 0.72, slope);
    vec3 p = up * radius;
    vec4 result = vec4(0.0);
    if (profile == ICE_CRATERS) {
      // Preserve circular rims on the old, dark crust. The smallest
      // surviving bowls are much shallower than impacts on dry regolith.
      float scale = clamp(radius / 1800000.0, 0.12, 1.0);
      float span = 352.0 * scale;
      vec4 f = impactBand(up, radius / span, uint(uImpactSeeds.x) ^ 9157u, 0.78, pixel / span);
      if (crisp > 0.0) {
        span = 108.0 * scale;
        f += crisp * impactBand(up, radius / span, uint(uImpactSeeds.y) ^ 1953u, 0.86, pixel / span);
      }
      result = plain * vec4(0.83 * f.xyz, clamp(12.0 * f.w, -0.29, 0.36));
      result += vec4(0.018 * block.yzw + 0.024 * chip.yzw, 0.15 * chip.x + 0.11 * block.x);
    } else if (profile == ICE_PLAINS || profile == ICE_PITS) {
      // Scalloped depressions with frosted edges. A stretched domain gives
      // the smaller pits in the plains a preferred direction of growth.
      bool pits = profile == ICE_PITS;
      float lengthScale = pits ? 132.0 : 79.0;
      vec3 q = p / lengthScale;
      float stretch = pits ? 0.09 : 0.53;
      q -= axis * (stretch * dot(axis, q));
      vec4 f = snoiseGrad(q + 0.38 * mass.x * axis.yzx + 0.082 * chip.x * axis);
      vec3 gradient = f.yzw - axis * (stretch * dot(f.yzw, axis));
      float seed = clamp((f.x + 0.67 + 0.18 * chip.x) / 0.46, 0.0, 1.0);
      float hollow = 1.0 - smoothstep(0.0, 1.0, seed);
      float lip = iceDerivative(seed);
      float province = smoothstep(-0.49, 0.38, 0.74 * shear.x + 0.66 * block.x - 0.26 * chip.x);
      float strength = plain * (0.32 + 0.68 * province) * (pits ? 1.0 : 0.82);
      result = strength * vec4((0.058 * lip + 0.019) * gradient, 0.13 * lip - 0.42 * hollow);
      result += crisp * vec4(0.017 * grit.yzw, 0.16 * grit.x);
    } else {
      float lane = smoothstep(-0.24, 0.35, 0.69 * shear.x + 0.48 * block.x + 0.28 * mass.x);
      if (profile == ICE_GROOVES) {
        float phase = dot(p, axis) / 98.0 + 1.6 * mass.x + 0.46 * shear.x + 0.18 * block.x + 0.027 * chip.x;
        vec3 g = axis + 0.11 * mass.yzw + 0.11 * shear.yzw + 0.17 * block.yzw + 0.056 * chip.yzw;
        float w = phase * 6.28318530718;
        float tilt = 0.087 * cos(w) + crisp * 0.061 * cos(2.84 * w + chip.x);
        result = (0.22 + 0.78 * lane) * vec4(tilt * g, 0.17 * sin(w) + 0.09 * crisp * sin(2.84 * w + chip.x));
      } else {
        vec3 crossAxis = profile == ICE_RIDGES ? axis : uIceAxis.xyz;
        float w = dot(p, crossAxis) / 134.0 + 0.54 * mass.x + 0.29 * shear.x + 0.085 * block.x + 0.017 * chip.x;
        vec3 g = crossAxis + 0.047 * mass.yzw + 0.092 * shear.yzw + 0.11 * block.yzw + 0.048 * chip.yzw;
        float q = fract(w + 0.5) - 0.5;
        float age = 0.18 + 0.82 * lane;
        if (profile == ICE_RIDGES) {
          vec2 shape = icePulse(q - 0.092, 0.095, 0.013) + icePulse(q + 0.092, 0.095, 0.013);
          result = vec4(g * shape.x, 12.0 * shape.y) * age;
          result += vec4(0.019 * shear.yzw, 0.09 * shear.x);
        } else {
          vec4 split = iceJoint(vec4(q, g), 0.083, age, pixel / 134.0);
          result = vec4(split.xyz, -0.45 * split.w) + vec4(0.027 * block.yzw, -0.12 * abs(block.x));
        }
      }
    }
    return result * focus;
  }

  void applyIceRelief(inout vec3 local, inout vec3 color, inout float ao, inout float materialSlope,
                      inout float polish, vec3 up, float slope, float mapSlope, float viewDistance) {
    float profile = ICE_PROFILE;
    vec3 axis = uLandformAxis.xyz;
    vec3 dx = dFdx(vViewPosition) * uLandformMeters, dy = dFdy(vViewPosition) * uLandformMeters;
    float footprint = max(sqrt(length(cross(dx, dy))), 0.32 * max(length(dx), length(dy)));
    float meters = viewDistance * uLandformMeters;
    float radius = uBodyRadiusUnits * uLandformMeters;
    float pixel = footprint / (radius * ICE_STEP);
    float widthH = fwidth(vHeightMeters);
    float linePixel = max(footprint, 0.56 * max(length(dx), length(dy)));
    float missing = 1.0 - terrainTiltWeight(up);
    float fade = uImpactGain * (1.0 - smoothstep(0.11, 0.44, viewDistance / uBodyRadiusUnits));
    #ifdef USE_WATER_EDGE
    #ifdef WATER_REGION_COUNT
      if (terrainInsideBasin)
    #endif
      fade *= smoothstep(0.0, 65.0, vHeightMeters - uWaterLevelMeters);
    #endif
    if (fade <= 0.0) return;

    // The source slope map carries short-wavelength bumps over
    // Sputnik. Soften their reflected light on the gently sloping floor.
    if (uIceAxis.w == ICE_PLUTO) {
      float levelGround = 1.0 - smoothstep(0.13, 0.43, mapSlope);
      float soft = fade * iceSputnik(up).w * levelGround * smoothstep(2500.0, 32000.0, meters);
      local = normalize(mix(local, up, 0.72 * soft));
    }

    // The full height gradient is already present at low altitude. Rebuild
    // only its filtered portion and keep the colour on the same centreline.
    float steep = smoothstep(0.035, 0.245, mapSlope);
    float loss = uIceAxis.w == ICE_GANYMEDE ? 0.98 : (profile == ICE_CRATERS ? 0.82 : 0.54);
    float strength = fade * (1.0 - steep * loss);
    // The footprint and its gradient are identical in both bands and in the material.
    vec4 belt = iceBeltCoverage(up);
    float chaos = uIceAxis.w == ICE_EUROPA ? iceConamara(up).w : 0.0;
    vec4 shape = vec4(0.0);
    // Keep the large ice field in one loop on ANGLE. Skip the finer
    // octave once its footprint would give it zero weight.
    float broadLimit = profile == ICE_CRATERS ? 0.135 : (profile == ICE_PITS ? 0.16 : 0.068);
    float fineLimit = profile == ICE_PLAINS ? 0.16 : broadLimit;
    int bands = pixel < uIcePeriods.y * fineLimit ? 2 : 1;
    for (int band = 0; band < bands; ++band) {
      float cutoff = band == 0 ? uIcePeriods.x * broadLimit : uIcePeriods.y * fineLimit;
      float focus = 1.0 - smoothstep(0.28, 1.0, pixel / cutoff);
      if (focus > 0.0) {
        vec4 f = iceBand(up, band, pixel, belt);
        float contrast = profile == ICE_PLAINS && band == 0 ? 650.0 : 48.0;
        if (profile == ICE_PITS || profile == ICE_CRATERS) contrast = 25.0;
        if (uIceAxis.w == ICE_MAKEMAKE && band == 0) contrast = 220.0;
        if (band == 1) contrast *= 1.0 + 0.74 * chaos;
        shape += focus * vec4(f.xyz, f.w * contrast);
      }
    }
    vec3 restored = shape.xyz - up * dot(up, shape.xyz);
    local = normalize(local - restored * (strength * missing));
    // The shared field already limits slopes to the younger crust.
    // Fine albedo variation affects pigment and weathering only.
    float young = 1.0;
    if (uIceAxis.w == ICE_GANYMEDE) {
      young = smoothstep(0.31, 0.49, dot(color, vec3(0.2126, 0.7152, 0.0722)));
      strength *= young;
    }
    float high = strength * clamp(shape.w, 0.0, 1.0);
    float deep = strength * clamp(-shape.w, 0.0, 1.0);
    float rim = strength * smoothstep(0.02, 0.3, length(restored));
    vec3 seams = profile == ICE_RIDGES ? vec3(0.78, 0.32, 0.17) : vec3(0.39, 0.59, 0.68);
    if (profile == ICE_PLAINS || profile == ICE_PITS) seams = vec3(0.76, 0.64, 0.54);
    if (profile == ICE_FAULTS && uIceAxis.w != 0.0) seams = vec3(0.63, 0.69, 0.72);
    if (uIceAxis.w == ICE_ARIEL || uIceAxis.w == ICE_ENCELADUS) seams = vec3(0.38, 0.59, 0.68);
    if (uIceAxis.w == ICE_OBERON) seams = vec3(0.32, 0.27, 0.25);
    seams = mix(seams, vec3(0.55, 0.47, 0.39), chaos);
    color *= (1.0 + high * vec3(0.24, 0.32, 0.39)) * mix(vec3(1.0), seams, deep);
    ao *= 1.0 - 0.23 * deep;
    if (profile == ICE_RIDGES) {
      // Darker, salt-stained flanks frame the bright paired crests.
      float stain = clamp(0.66 * rim + 0.46 * deep - 0.32 * high, 0.0, 0.84);
      color *= mix(vec3(1.0), vec3(1.16, 0.54, 0.32), stain * (1.0 - 0.59 * chaos));
    }
    if (profile == ICE_FAULTS) {
      vec3 frost = uIceAxis.w == 0.0 ? vec3(0.43, 0.82, 1.06) : vec3(0.85, 0.94, 1.05);
      if (uIceAxis.w == ICE_DIONE) frost = vec3(1.24, 1.29, 1.32);
      color *= mix(vec3(1.0), frost, 0.58 * rim);
    }
    if (uIceAxis.w == ICE_OBERON) color *= 1.0 + 0.29 * high + 0.10 * rim;
    if (uIceAxis.w == ICE_RHEA) color *= 1.0 + 0.22 * high - 0.09 * deep;

    // Pale compression bands and vertical splits on ice scarps. Include
    // elevation to preserve detail on nearly radial faces.
    float scarp = smoothstep(0.20, 0.67, slope) * fade * (1.0 - smoothstep(93.0, 340.0, footprint));
    if (scarp > 0.0) {
      vec3 surface = up * (radius + vHeightMeters);
      vec4 slab = snoiseGrad(surface / 1250.0 + 8.0 * axis);
      vec4 cleft = snoiseGrad((up * radius + 0.17 * up * vHeightMeters) / 412.0 + 0.35 * slab.x * axis);
      vec4 flake = snoiseGrad(surface / 138.0 + 0.51 * cleft.x * axis.yzx);
      float edge = 1.0 - smoothstep(0.0, 0.32, abs(cleft.x + 0.33 * slab.x + 0.12 * flake.x));
      float layer = vHeightMeters * 0.031 + 4.65 * slab.x + 0.83 * flake.x;
      float veins = (1.0 - smoothstep(21.0, 75.0, widthH)) * smoothstep(-0.45, 0.51, cleft.x - slab.x);
      float shade = 0.19 * slab.x + 0.16 * cleft.x - 0.31 * edge + 0.25 * flake.x + 0.14 * veins * sin(layer);
      vec3 tilt = 0.037 * slab.yzw + (0.041 + 0.052 * edge) * cleft.yzw + 0.034 * flake.yzw;
      tilt += 0.17 * veins * cos(layer) * up;
      local = normalize(local - scarp * (tilt - local * dot(local, tilt)));
      color *= mix(vec3(1.0), vec3(0.88, 0.98, 1.12) * (1.0 + shade), scarp);
    }

    float nearFade = fade * (1.0 - smoothstep(18000.0, 80000.0, meters));
    if (nearFade <= 0.0) return;
    float cliff = smoothstep(0.10, 0.57, slope);
    float fine = 1.0 - smoothstep(1.7, 11.0, footprint);
    float frost = 1.0 - smoothstep(0.40, 2.8, footprint);
    float plate = 1.0 - smoothstep(9.0, 42.0, footprint);
    vec3 p = up * radius;
    vec4 mass = snoiseGrad(p / 1540.0 + 29.0 * axis);
    vec4 shear = snoiseGrad(p / 425.0 + axis * (8.0 + 0.31 * mass.x));
    vec4 block = snoiseGrad(p / 103.0 + axis.yzx * (18.0 + 0.35 * shear.x));
    vec4 chip = vec4(0.0), grit = vec4(0.0);
    // Three 289-cell simplex periods along each wrapped detail coordinate.
    vec3 q = vDetailPos * (uDetailScale * (867.0 / 1024.0));
    if (fine > 0.0) chip = snoiseGrad(q + axis * (5.0 + 0.18 * block.x));
    if (frost > 0.0) grit = snoiseGrad(5.0 * q + 0.37 * chip.x * axis.yzx);
    float cover = smoothstep(-0.45, 0.32, mass.x + 0.52 * shear.x + 0.32 * block.x);
    float exposed = clamp(0.16 + 0.40 * cover + 0.31 * rim + 0.24 * cliff + 0.35 * deep, 0.0, 1.0);
    float line = 0.0;
    vec3 g = vec3(0.0);
    float brightness = 0.105 * mass.x + 0.15 * shear.x + plate * 0.17 * block.x;
    brightness += fine * 0.19 * chip.x + frost * 0.16 * grit.x;

    // The main stress direction drives long breaks. Smaller polygonal
    // floes have their own split normals on the two sides of each joint.
    if (plate > 0.0) {
      float bias = profile == ICE_CRATERS ? 0.36 : 1.0;
      if (profile == ICE_PLAINS || profile == ICE_PITS) bias = 0.52;
      float jointPhase = dot(p, axis) / 315.0 + 0.28 * mass.x + 0.071 * shear.x + 0.019 * block.x;
      vec3 direction = axis + 0.058 * mass.yzw + 0.053 * shear.yzw + 0.058 * block.yzw;
      vec4 field = vec4(fract(jointPhase + 0.5) - 0.5, direction);
      float splitWeight = (1.0 - smoothstep(2.5, 15.0, footprint)) * bias;
      vec4 split = iceJoint(field, 0.032, splitWeight * smoothstep(-0.41, 0.12, shear.x - 0.4 * mass.x), linePixel / 315.0);
      line += split.w;
      g += split.xyz;
      g += (0.019 * shear.yzw + 0.023 * block.yzw) * plate * (0.52 + exposed);
    }
    if (fine > 0.0) {
      // A 1024-tile origin shift is exactly 256 cell lengths. Mask the
      // hash coordinates only, leaving both gradients in metres continuous.
      vec3 sheet = vDetailPos * (uDetailScale * 0.25);
      sheet += (0.094 * shear.x + 0.011 * chip.x) * axis
             + (0.051 * block.x + 0.003 * grit.x) * uIceAxis.xyz;
      vec4 a, b;
      iceNearest(sheet, uint(uImpactSeeds.x), 255u, a, b);
      vec3 direction = b.xyz - a.xyz;
      float spacing = max(0.18, length(direction));
      float dist = 0.5 * (b.w - a.w) / spacing;
      float focus = (1.0 - smoothstep(0.51, 0.85, a.w)) * fine;
      float stress = smoothstep(-0.40, 0.37, 0.70 * mass.x + 0.55 * shear.x - 0.38 * block.x);
      float fault = profile == ICE_CRATERS ? 0.48 : 0.84;
      if (profile == ICE_PLAINS) fault = 0.57;
      float broad = (0.01 + 0.027 * exposed) * (1.0 + 0.5 * chip.x + 0.15 * grit.x);
      float cut = fault * (0.05 + 0.94 * stress) * smoothstep(-0.49, 0.16, block.x + 0.54 * chip.x);
      vec4 rift = iceJoint(vec4(dist, direction / spacing), broad, cut * focus, linePixel * uDetailScale * 0.25 / uLandformMeters);
      g += rift.xyz;
      line += rift.w;
      float lip = smoothstep(0.0, broad, dist);
      float facet = dot(a.xyz, uIceAxis.xyz);
      g -= (0.066 * a.xyz + 0.1 * facet * axis) * focus * lip;
      brightness += (0.23 * facet + 0.04 * block.x) * focus * lip;

      // Cross fractures and the raised outer edges of individual plates.
      float angle = dot(p, uIceAxis.xyz) / 46.0 + 0.18 * block.x + 0.047 * chip.x + 0.006 * grit.x;
      vec3 strike = uIceAxis.xyz + 0.08 * block.yzw + 0.047 * chip.yzw;
      float thin = (1.0 - smoothstep(0.3, 2.2, footprint)) * smoothstep(-0.24, 0.36, chip.x - shear.x);
      vec4 small = iceJoint(vec4(fract(angle + 0.5) - 0.5, strike), 0.033, (0.22 + 0.73 * exposed) * thin, linePixel / 46.0);
      line += 0.86 * small.w;
      g += 0.92 * small.xyz;
      g += (0.018 + 0.025 * exposed) * fine * chip.yzw * clamp(chip.x * 8.0, -1.0, 1.0);
      g += (0.018 + 0.025 * exposed) * frost * grit.yzw;
      brightness += (0.12 - 0.18 * exposed) * frost * max(0.0, grit.x);
    }

    // Fine shattering at the edge of a floe. Local coordinates preserve
    // centimetres even on large planets and repeat after an exact tile wrap.
    if (footprint < 0.72) {
      float detail = 1.0 - smoothstep(0.10, 0.72, footprint);
      vec3 tiled = vDetailPos2 * uDetailScale2;
      vec3 w = tiled * (867.0 / 1024.0);
      vec4 crust = snoiseGrad(w + axis * (0.32 * grit.x + 0.17 * chip.x));
      vec4 frostGrain = snoiseGrad(5.0 * w + 0.14 * crust.x * uIceAxis.xyz);
      float powder = 1.0 - smoothstep(0.03, 0.25, footprint);
      float fresh = smoothstep(-0.45, 0.39, grit.x - 0.48 * chip.x + 0.29 * crust.x);
      float broken = mix(0.27, 1.0, fresh) * (0.44 + 0.77 * exposed);
      vec4 a, b;
      iceNearest(tiled + 0.104 * crust.x * axis + (0.019 * powder * frostGrain.x + 0.072 * grit.x) * uIceAxis.xyz,
                 uint(uImpactSeeds.y), 1023u, a, b);
      vec3 dir = b.xyz - a.xyz;
      float spacing = max(0.16, length(dir));
      float dist = 0.5 * (b.w - a.w) / spacing;
      float cap = 1.0 - smoothstep(0.47, 0.81, a.w);
      float joint = cap * broken * detail * smoothstep(-0.49, 0.24, crust.x + 0.62 * grit.x);
      float gravel = profile == ICE_CRATERS || profile == ICE_PLAINS ? 0.58 : 0.96;
      vec4 crack = iceJoint(vec4(dist, dir / spacing), 0.019 + 0.023 * fresh, joint * gravel, footprint * uDetailScale2 / uLandformMeters);
      line += crack.w;
      g += crack.xyz;
      float top = smoothstep(0.0, 0.05, dist);
      float ridged = clamp(5.1 * (crust.x + 0.16 * powder * frostGrain.x), -1.0, 1.0);
      g += detail * (0.029 * crust.yzw * ridged + 0.018 * powder * frostGrain.yzw);
      g += joint * top * (0.17 * a.xyz + 0.07 * dir);
      brightness += detail * (0.16 * crust.x + 0.134 * powder * frostGrain.x + 0.068 * (0.5 - fresh));
      brightness += joint * (0.34 * dot(a.xyz, axis) * top - 0.094);
      if (footprint < 0.09) {
        float grains = 1.0 - smoothstep(0.014, 0.09, footprint);
        vec4 crystal = snoiseGrad(23.0 * w + 0.31 * frostGrain.x * axis);
        g += grains * 0.016 * crystal.yzw;
        brightness += grains * (0.14 * crystal.x + 0.19 * smoothstep(0.46, 0.81, crystal.x));
      }
    }

    vec4 wear = iceWeathering(up, axis, radius, linePixel, slope, mass, shear, block, chip, grit);
    if (uIceAxis.w == ICE_GANYMEDE) wear *= young * (1.0 - steep);
    if (uIceAxis.w == ICE_MIRANDA || (profile == ICE_FAULTS && uIceAxis.w != 0.0)) {
      wear *= belt.w;
    }
    if (uIceAxis.w == ICE_CALLISTO) {
      // Bright, detached knobs cluster along the surviving fragments of old rims.
      float field = 0.69 * block.x + 0.23 * shear.x + 0.28 * chip.x;
      float knobs = smoothstep(0.16, 0.54, field);
      float group = plate * (0.25 + 0.56 * rim + 0.45 * high) * (1.0 - cliff);
      wear.xyz += group * (0.08 * block.yzw + 0.045 * chip.yzw) * (4.0 * knobs * (1.0 - knobs));
      wear.w += group * (0.82 * knobs - 0.055);
    }
    if (chaos > 0.0) {
      float chips = smoothstep(-0.2, 0.42, shear.x + 0.56 * mass.x);
      wear = mix(wear, vec4(0.061 * block.yzw + 0.04 * chip.yzw, 0.20 * block.x + 0.12 * chip.x),
                 chaos * (0.32 + 0.68 * chips));
    }
    g += wear.xyz;
    brightness += wear.w;

    float fissure = clamp(line, 0.0, 1.0);
    float edge = clamp(-line, 0.0, 0.5);
    float blue = profile == ICE_RIDGES ? 0.76 : 1.0;
    if (profile == ICE_CRATERS) blue = 0.58;
    if (profile == ICE_PLAINS || profile == ICE_PITS) blue = 0.30;
    vec3 clearIce = mix(vec3(1.0), vec3(0.56, 0.80, 1.13), blue * (0.29 + 0.58 * exposed));
    vec3 tint = mix(clearIce, vec3(0.31, 0.57, 0.72), fissure);
    if (profile == ICE_RIDGES) {
      float salt = (0.14 * rim + 0.5 * fissure) * smoothstep(-0.16, 0.45, mass.x - shear.x);
      tint *= mix(vec3(1.0), vec3(1.41, 0.74, 0.58), salt);
    }
    if (profile == ICE_PLAINS || profile == ICE_PITS) {
      float dust = 0.64 * smoothstep(-0.13, 0.31, -wear.w + 0.26 * block.x);
      tint *= mix(vec3(1.0), vec3(1.12, 0.91, 0.75), dust);
    }
    color *= mix(vec3(1.0), tint * clamp(0.92 + brightness * 1.22 + 0.64 * edge, 0.38, 1.73), nearFade);
    ao *= 1.0 - nearFade * (0.22 * fissure + 0.07 * exposed);
    #if defined(USE_BASIN_RELIEF) && defined(USE_TERRAIN_DETAIL) && !defined(USE_TERRAIN_BOULDER)
      surfaceWear(g, color, ao, vDetailPos * uDetailScale, footprint * (40.0 * uDetailScale / uLandformMeters),
                  slope, nearFade, mass.x, shear.x, block * plate, chip * fine, grit * frost);
    #endif
    g -= up * dot(g, up);
    local = normalize(local - nearFade * g);
    materialSlope = nearFade * max(0.58 * cliff, 0.48 * exposed + 0.26 * fissure);
    polish = nearFade * fine * (0.16 + 0.54 * exposed) * (1.0 - fissure);
  }
`
