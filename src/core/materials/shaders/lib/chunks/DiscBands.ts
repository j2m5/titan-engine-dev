// Мелкие вихри в широтных струях. Координаты в системе тела непрерывны
// на 180-м меридиане и сжимаются к полюсам без растягивания текстуры.
export const discBandFunctions = /* glsl */ `
  #ifdef USE_DISC_BANDS
    uniform vec3 uDiscBands; // контраст, вытяжка струй, сдвиг поля
    uniform vec3 uDiscStorm; // UV и знак температурного контраста

    uniform vec4 uDiscVortex;

    // Циркуляция внутри сдвигового потока. Подмешиваем искривлённые
    // фрагменты тех же полос, не меняя освещение или координаты облаков.
    vec3 advectDiscStorm(vec3 color, vec2 uv, float pixel, float seed) {
      float size = uDiscVortex.z;
      if (size <= 0.0 || pixel >= 0.65 * size) return color;
      vec2 d = uv - uDiscVortex.xy;
      d.x -= round(d.x);
      float aspect = mix(1.25, 2.45, fract(seed * 0.73));
      vec2 basis = vec2(6.2831853 * sin(uDiscVortex.y * 3.14159265), 3.14159265 * aspect) / size;
      d *= basis;
      if (abs(d.y) > 2.4 || abs(d.x) > 3.8) return color;

      float footprint = pixel / size;
      float strength = uDiscVortex.w;
      float spin = sign(uDiscVortex.y - 0.5);
      float mask = (1.0 - smoothstep(1.45, 2.4, abs(d.y))) * (1.0 - smoothstep(2.4, 3.8, abs(d.x)));
      float billow = snoise(vec3(d * 0.91, seed));
      vec2 p = d + vec2(0.13, 0.17) * billow;
      p.y += 0.12 * sin(seed + 2.7 * d.x) - d.x * 0.09 * cos(seed);
      float falloff = exp(-0.56 * dot(p, p));
      float a = spin * falloff * mix(2.0, 4.7, fract(seed * 0.31));
      vec2 q = mat2(cos(a), sin(a), -sin(a), cos(a)) * p;
      float coarse = snoise(vec3(q * vec2(0.97, 2.2), seed));
      float fine = 1.0 - smoothstep(0.015, 0.092, footprint);
      float filament = fine * snoise(vec3(q * vec2(2.75, 5.2) + coarse * 0.58, seed + 5.9));

      float radius = length(p) + 0.13 * coarse + 0.074 * filament;
      float core = 1.0 - smoothstep(0.06, 1.10, radius);
      float wall = 1.0 - smoothstep(0.0, 0.46, abs(radius - 1.03));
      float swirl = coarse * 0.31 + filament * 0.27;
      float wake = p.y - spin * sign(d.x) * (0.82 + 0.26 * coarse);
      float trail = smoothstep(0.82, 1.7, abs(d.x)) * exp(-4.3 * wake * wake);
      float lift = strength * core + abs(strength) * ((0.23 + swirl) * wall + falloff * swirl + trail * (0.14 + swirl));

      float texel = 6.28318530718 / float(textureSize(diffuseMap, 0).x);
      float lod = log2(max(1.0, 1.7 * pixel / texel));
      vec2 bend = (q - d + vec2(0.0, 0.12 * filament)) / basis;
      vec3 shifted = textureLod(diffuseMap, uv + bend, lod).rgb - textureLod(diffuseMap, uv, lod).rgb;
      vec3 paint = (color + shifted * (0.66 * falloff + 0.31 * trail)) * (1.0 + lift);
      paint += max(lift, 0.0) * 0.095;
      return mix(color, paint, mask * (1.0 - smoothstep(0.1, 0.65, footprint)));
    }

    void discBands(inout vec3 albedo, vec3 dir, vec2 uv, float pixel, float weight) {
      if (weight <= 0.0) return;
      float seed = uDiscBands.z;
      float lat = asin(clamp(dir.y, -1.0, 1.0));
      float pole = 1.0 - smoothstep(0.82, 0.995, abs(dir.y));
      float visible = 1.0 - smoothstep(0.025, 0.10, pixel);
      vec3 color = advectDiscStorm(albedo, uv, pixel, seed);
      if (visible * pole > 0.0) {
        vec3 p = vec3(dir.xz / uDiscBands.y, lat) * 26.0 + seed;
        vec3 q = dir * 9.0 + seed;
        float curl = snoise(q);
        p.z += 0.24 * curl + 0.08 * snoise(q * 3.2);
        // Плотные ленты следуют широте, волокна подхватывают цвет пояса под ними.
        float broad = snoise(p * 0.36);
        float jet = snoise(p + 0.42 * broad);
        float fine = 1.0 - smoothstep(0.004, 0.018, pixel);
        float strand = fine * snoise(p * 2.8 + vec3(curl, jet, 0.43 * jet));
        float flow = 0.85 * broad + 0.65 * jet + 0.65 * strand;
        float micro = 1.0 - smoothstep(0.002, 0.0075, pixel);
        flow += micro * 0.38 * snoise(p * 6.1 + jet + strand * 0.62);
        color *= 1.0 + uDiscBands.x * pole * visible * flow;
      }

      if (uDiscStorm.z != 0.0) {
        // Выделяем уже существующий вихрь по цвету карты. Убывание к краю
        // окна исключает изменение других штормов того же оттенка.
        vec2 d = (uv - uDiscStorm.xy) * vec2(37.0, 34.0);
        float radius = length(d);
        float envelope = (1.0 - smoothstep(0.55, 1.65, radius)) * visible;
        if (envelope > 0.0) {
          float angle = 3.9 * exp(-radius * radius * 0.85);
          vec2 swirl = mat2(cos(angle), sin(angle), -sin(angle), cos(angle)) * d;
          float cloud = snoise(vec3(swirl * 3.0, seed)) * (1.0 - smoothstep(0.004, 0.018, pixel));
          float edge = 1.0 - smoothstep(0.0, 0.55, abs(radius - 1.0 + 0.10 * cloud));
          if (uDiscStorm.z > 0.0) {
            float ochre = smoothstep(0.13, 0.37, albedo.r - albedo.b);
            color *= 1.0 + envelope * ochre * vec3(0.22, -0.45, -0.48);
          } else {
            float deep = 1.0 - smoothstep(0.05, 0.15, albedo.g);
            color *= 1.0 - 0.27 * envelope * deep;
            // Светлые пряди на подветренной стороне тёмного вихря Нептуна.
            float plume = exp(-24.0 * pow(abs(d.y - 0.67 + 0.19 * cloud), 2.0));
            color += vec3(0.085, 0.11, 0.15) * plume * envelope * (1.0 - deep) * max(0.0, 0.7 - d.x);
          }
          color *= 1.0 + envelope * (0.18 * cloud + 0.16 * edge);
        }
      }
      albedo = mix(albedo, clamp(color, 0.0, 1.0), weight);
    }
  #endif
`
