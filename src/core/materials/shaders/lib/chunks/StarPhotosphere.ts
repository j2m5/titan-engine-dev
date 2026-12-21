import { STAR_REGION_COUNT } from '@/core/renderables/utils/starRegions'
import { latticeNoiseFunctions } from './LatticeNoise'

/** Ближняя фотосфера в координатах единичной сферы.
 * Дальний диск и импостор используют общий фильтр в StarSurface. */
export const starPhotosphere = /* glsl */ `
  ${latticeNoiseFunctions}
  uniform float uStarRadius;
  uniform float uGranuleScale;
  uniform float uRadiative;
  uniform vec4 uStarSpots[${2 * STAR_REGION_COUNT}];

  float starField(vec3 p, float frequency, float pixel) {
    float w = 1.0 - smoothstep(0.13, 0.49, frequency * pixel);
    if (w <= 0.0) return 0.0;
    return w * latticeNoise(p * frequency);
  }

  // Взвешенная диаграмма Вороного в 3D. При изменении весов гранулы
  // растут и уступают место соседям. x — разность расстояний до двух
  // ближайших центров, y — отклонение яркости в этой ячейке.
  vec2 starCells(vec3 p, vec2 clock) {
    vec3 origin = floor(p);
    vec3 f = fract(p);
    vec2 nearest = vec2(8.0);
    float flux = 0.0;
    for (int z = -1; z <= 1; ++z) {
      for (int y = -1; y <= 1; ++y) {
        for (int x = -1; x <= 1; ++x) {
          vec3 stepCell = vec3(float(x), float(y), float(z));
          uvec3 id = uvec3(ivec3(origin + stepCell));
          uint key = id.x + 0x9e3779b9u * id.y + 0x85ebca6bu * id.z;
          vec4 feature = latticeRandom4(key + uvec4(0u, 1393u, 947u, 2917u));
          float life = dot(feature.zw, clock);
          vec3 d = stepCell + 0.5 + 0.36 * feature.xyz - f;
          float d2 = dot(d, d) + 0.135 * life;
          if (d2 < nearest.x) flux = feature.w - 0.39 * life;
          nearest = vec2(min(nearest.x, d2), min(nearest.y, max(nearest.x, d2)));
        }
      }
    }
    return vec2(nearest.y - nearest.x, flux);
  }

  // Искривляем сечение движущихся гранул. Ширину тёмных промежутков
  // сглаживаем в единицах размера пикселя на поверхности.
  float starConvection(vec3 p, float pixel, float t) {
    vec3 drift = 0.43 * vec3(sin(0.58 * t), cos(0.44 * t), sin(0.37 * t));
    vec3 q = latticeRotation * p + drift;
    vec3 bend = vec3(
      starField(q, 0.45, pixel),
      starField(q.yzx + 2.3, 0.49, pixel),
      starField(q.zxy - 0.7, 0.43, pixel));
    p += bend * 0.52;
    float fold = starField(latticeRotation * p + drift, 1.24, pixel);
    float swash = starField(p.yzx - drift, 1.41, pixel);
    float grain = starField(q.zxy + 0.06 * bend, 3.2, pixel);
    float soot = starField(q - 0.21 * drift, 6.7, pixel);
    vec3 filament = q.yzx + vec3(soot, fold, -grain) * 0.023;
    float sparks = starField(filament, 14.0, pixel) + 0.55 * starField(filament.zxy, 29.0, pixel);
    p += 0.155 * vec3(fold, swash, -fold) + 0.06 * vec3(-grain, grain, swash);
    vec2 cell = starCells(p, vec2(cos(t), sin(t)));
    float aa = min(0.34, pixel * 1.18);
    float gap = cell.x + 0.13 * grain + 0.13 * swash + 0.073 * soot + 0.028 * sparks;
    float upflow = smoothstep(-0.014 - aa, 0.28 + aa, gap);
    float core = smoothstep(0.25, 0.88, gap);
    float rim = 1.0 - smoothstep(0.18, 0.40, gap);
    float plume = 1.36 + 0.32 * cell.y * smoothstep(0.0, 0.16, cell.x) + 0.24 * rim - 0.44 * core;
    plume += 0.43 * fold + 0.38 * grain + 0.32 * soot + 0.26 * sparks;
    float lanes = 0.14 + 0.073 * grain + 0.049 * soot + 0.043 * sparks;
    return max(0.04, mix(lanes, plume, upflow));
  }

  // В пятне конвекция подавлена. В ядре остаются светлые точки,
  // в полутени — волокна, ширину которых фильтруем по углу.
  vec2 starSpot(vec3 dir, vec4 pole, float pixel, float mu, float t) {
    float dx = pixel / pole.w;
    vec3 local = (dir - pole.xyz) / pole.w;
    float dist = length(local);
    vec3 shift = 0.14 * vec3(sin(0.6 * t), cos(0.51 * t), sin(t));
    vec3 q = local + 8.0 * pole.xyz + shift;
    float warp = starField(q, 1.4, dx) + 0.54 * starField(q.yzx, 3.2, dx);
    float flecks = starField(q.zxy, 7.5, dx) + 0.5 * starField(q, 18.0, dx);
    float curve = starField(q.yzx - 0.17 * shift, 0.92, dx);
    float r = 0.94 * dist + 0.21 * warp + 0.082 * flecks + 0.13 * curve;
    float plage = smoothstep(0.04, 0.80, 0.70 * warp + 0.75 * flecks);
    plage *= 1.0 - smoothstep(1.1, 3.5, dist);
    float faculae = plage * (0.91 + 5.2 * (1.0 - mu));

    float spoke = 0.0;
    if (r < 1.50) {
      vec3 radial = local / max(dist, 0.25);
      vec3 azimuth = cross(pole.xyz, radial);
      float bend = 0.87 * warp + 1.72 * curve + 0.22 * flecks;
      vec3 strand = 16.0 * radial + 2.6 * local + shift + azimuth * bend;
      float footprint = 16.0 * dx / max(0.25, dist);
      spoke = starField(strand, 1.0, footprint) + 0.57 * starField(strand, 2.8, footprint);
    }
    float aa = min(0.32, 0.58 * dx);
    float penumbra = smoothstep(0.69 - aa, 1.18 + aa, r + 0.074 * spoke);
    float umbra = smoothstep(0.385 - aa, 0.61 + aa, r - 0.06 * spoke - 0.065 * warp);
    float dots = smoothstep(0.45, 1.0, starField(q, 51.0, dx));
    float heart = 0.038 + 0.012 * flecks + 0.028 * dots;
    float filaments = 0.248 + 0.185 * spoke + 0.072 * flecks + 0.027 * warp;
    float heat = mix(heart, filaments, umbra);
    heat = mix(max(0.024, heat), 1.0, penumbra);
    float pores = smoothstep(0.64, 1.05, warp - 0.52 * flecks);
    heat *= 1.0 - 0.87 * pores * smoothstep(0.38, 0.82, r) * (1.0 - smoothstep(1.15, 2.6, r));
    return vec2(mix(heat, 1.0, smoothstep(0.42, 1.35, dx)), faculae * penumbra);
  }

  vec2 starRegion(vec3 dir, float pixel, float mu, float t) {
    // x — пропускание, y — яркость факелов. Объединяем перекрывающиеся
    // области без шва на равном расстоянии от двух полюсов.
    vec2 region = vec2(1.0, 0.0);
    for (int i = 0; i < ${2 * STAR_REGION_COUNT}; ++i) {
      vec4 spot = uStarSpots[i];
      vec3 delta = dir - spot.xyz;
      if (dot(delta, delta) < 16.0 * spot.w * spot.w) {
        vec2 sampleRegion = starSpot(dir, spot, pixel, mu, t);
        region.x = min(region.x, sampleRegion.x);
        region.y = max(region.y, sampleRegion.y);
      }
    }
    return region;
  }

  vec3 starResolvedRadiance(vec3 dir, float pixel, float mu) {
    float t = time * 7.5;
    vec3 p = dir + uStarSpots[0].xyz;
    vec3 drift = 0.26 * vec3(sin(0.31 * t), cos(0.37 * t), sin(0.41 * t));
    float flow = starField(p + 0.13 * drift, 10.0, pixel);
    vec3 q = latticeRotation * p + 0.007 * flow + 0.013 * drift;
    float eddy = starField(q, 31.0, pixel);
    q = q.zxy + 0.0016 * eddy - 0.014 * drift;
    float plumes = starField(q, 85.0, pixel);
    q = latticeRotation * q + 0.00052 * plumes;
    float turbulent = starField(q, 201.0, pixel);
    float fines = starField(p.zxy - 0.0017 * drift, 484.0, pixel);

    // Слабое движение лучистой оболочки задаётся температурой. На холодной
    // звезде явный ноль активности сохраняет ровную фотосферу.
    float broad = 0.33 * flow + 0.50 * eddy + 0.66 * plumes + 0.55 * turbulent + 0.29 * fines;
    if (uRadiative > 0.0) {
      // Вблизи проявляется мелкая рябь без тёмных границ гранул.
      vec3 air = latticeRotation * p + 0.00052 * drift;
      float ripple = starField(air, 1170.0, pixel);
      air = air.zxy + 0.000045 * ripple - 0.00047 * drift;
      broad += 0.38 * ripple + 0.29 * starField(air, 3100.0, pixel);
      broad += 0.21 * starField(air.yzx + 0.00005 * drift, 8300.0, pixel);
    }
    vec3 quiet = spectralColor * (1.0 + uRadiative * 0.295 * broad);
    vec3 light = quiet;
    if (uGranulation > 0.0) {
      float span = pixel * uGranuleScale;
      float detail = 1.0 - smoothstep(0.055, 0.402, span);
      float cells = 1.0;
      if (detail > 0.0) cells = mix(1.0, starConvection(p * uGranuleScale, span, t), detail);
      float flux = 0.135 * flow + 0.23 * eddy + 0.58 * plumes + 0.68 * turbulent + 0.57 * fines;
      float convection = clamp(1.0 + (0.92 - 0.48 * detail) * flux, 0.30, 2.2) * cells;
      vec2 region = starRegion(dir, pixel, mu, t);
      float surface = mix(1.0, convection, smoothstep(0.045, 0.57, region.x));
      float heat = region.x * (surface + region.y);
      float temperature = clamp(0.5 + 0.86 * (heat - 1.0), 0.0, 1.0);
      vec3 tint = starGranuleColor(temperature, uColorCool, spectralColor, uColorHot);
      tint *= mix(vec3(1.0, 0.38, 0.11), vec3(1.0), smoothstep(0.26, 1.32, heat));
      light = mix(quiet, heat * tint, uGranulation);
    }
    return light;
  }
`
