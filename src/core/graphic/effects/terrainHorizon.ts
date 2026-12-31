import { Uniform } from 'three'

// Непрозрачное небо пишет 1. В RGBA16F избыток альфы над 1 переносит
// долю проб рельефа через MSAA resolve. Один отсчёт из восьми даёт +2,
// поэтому обычное сложение полупрозрачных объектов не служит меткой.
export const TERRAIN_COVERAGE_SCALE = 16
export const terrainCoverage = new Uniform(0)

export const terrainHorizonGLSL = /* glsl */ `
  uniform bool uTerrainMsaa4;

  vec4 resolveTerrainHorizon(vec4 scene) {
    const float scale = ${TERRAIN_COVERAGE_SCALE.toFixed(1)};
    float coverage = (scene.a - 1.0) / scale;
    scene.a = min(scene.a, 1.0);
    if (coverage <= 0.0625 || coverage >= 0.9375) return scene;

    ivec2 p = ivec2(gl_FragCoord.xy);
    ivec2 size = textureSize(inputBuffer, 0);
    if (any(lessThan(p, ivec2(1))) || any(greaterThanEqual(p + 1, size))) return scene;
    vec4 l = texelFetch(inputBuffer, p - ivec2(1, 0), 0);
    vec4 r = texelFetch(inputBuffer, p + ivec2(1, 0), 0);
    vec4 b = texelFetch(inputBuffer, p - ivec2(0, 1), 0);
    vec4 t = texelFetch(inputBuffer, p + ivec2(0, 1), 0);
    // Ось наибольшего перепада покрытия указывает поперёк гребня.
    bool alongX = abs(t.a - b.a) >= abs(l.a - r.a);
    vec4 low = alongX ? b : l;
    vec4 high = alongX ? t : r;
    vec4 prev = alongX ? l : b;
    vec4 next = alongX ? r : t;
    ivec2 axis = alongX ? ivec2(0, 1) : ivec2(1, 0);
    ivec2 up = low.a < high.a ? -axis : axis;
    ivec2 rise = prev.a < next.a ? axis.yx : -axis.yx;
    vec4 sky = low.a < high.a ? low : high;
    vec4 land = low.a < high.a ? high : low;

    // На диагонали оба соседа могут быть смешанными. За кромкой
    // должен быть скачок глубины, иначе это может быть вода над грунтом.
    ivec2 offset = up;
    if (sky.a > 1.05 || land.a < 1.0 + 0.75 * scale) {
      offset -= rise;
      sky = texelFetch(inputBuffer, p + offset, 0);
      land = texelFetch(inputBuffer, p - offset, 0);
      if (sky.a > 1.05 || land.a < 1.0 + 0.75 * scale) return scene;
    }
    float farZ = texelFetch(depthBuffer, p + offset, 0).r;
    float nearZ = texelFetch(depthBuffer, p - offset, 0).r;
    if (farZ <= nearZ + min(0.5 * nearZ, 0.05)) return scene;

    // Сравниваем площадь в трёх соседних сечениях. В боковых учитываем
    // уход склона в другой ряд. Сдвиг ограничен одной пробой 8× MSAA.
    vec2 side = clamp((vec2(prev.a, next.a) - 1.0) / scale, 0.0, 1.0);
    vec4 upper = texelFetch(inputBuffer, p + rise + up, 0);
    float lower = texelFetch(inputBuffer, p - rise - up, 0).a;
    float sides = 0.5 * (side.x + side.y + (upper.a + lower - 2.0) / scale - 1.0);
    float middle = coverage + (low.a + high.a - 2.0) / scale - 1.0;
    float bend = clamp(sides - middle, -0.125, 0.125);
    float adjustment = 0.6 * bend;
    // При 4× пологая линия на несколько пикселей застревает на одной четверти.
    // Два линейных чтения усредняют пробы на расстояниях 2 и 3 вдоль склона.
    // У выступов и впадин отклонения одного знака, там оставляем узкую выборку.
    if (uTerrainMsaa4 && abs(side.x - side.y) <= 0.25 && abs(sides - middle) <= 0.125 &&
        max(high.a, low.a) >= 1.0 + scale && min(high.a, low.a) <= 1.0) {
      vec2 uv0 = vec2(p) + 0.5;
      vec2 reach = 2.5 * vec2(axis.yx);
      vec2 outer = vec2(textureLod(inputBuffer, (uv0 - reach) / vec2(size), 0.0).a,
                        textureLod(inputBuffer, (uv0 + reach) / vec2(size), 0.0).a);
      vec2 deviation = (outer - 1.0) / scale - coverage;
      if (deviation.x * deviation.y <= 0.0) {
        adjustment = 0.35 * bend + 0.55 * clamp(0.5 * (deviation.x + deviation.y), -0.125, 0.125);
      }
    }
    float area = clamp(coverage + adjustment, 0.0, 1.0);

    const vec3 luma = vec3(0.2126, 0.7152, 0.0722);
    float landY = dot(land.rgb, luma);
    float background = dot(sky.rgb, luma);

    // Звезда в соседнем пикселе не должна подсвечивать гребень. Оцениваем
    // долю света неба в смеси и сверяем с фоном по обе стороны от этой точки.
    float inferred = (dot(scene.rgb, luma) - coverage * landY) / (1.0 - coverage);
    if (background > 0.001 && inferred < background) {
      vec4 other = texelFetch(inputBuffer, p - rise + up, 0);
      float ambient = upper.a <= 1.05 ? dot(upper.rgb, luma) : background;
      if (other.a <= 1.05) ambient = min(ambient, dot(other.rgb, luma));
      float estimate = clamp(max(inferred, ambient), 0.001, background);
      sky.rgb *= estimate / background;
      background = estimate;
    }

    // Яркость полного покрытия оцениваем по соседям вдоль гребня. Если
    // грунт есть лишь с одной стороны, используем этого соседа.
    vec3 excess = max(scene.rgb - sky.rgb, vec3(0.0));
    float contrast = dot(excess, luma) / coverage;
    vec2 along = vec2(dot(prev.rgb, luma), dot(next.rgb, luma));
    vec2 flank = max(along - background, 0.0) / max(side, vec2(0.1));
    bool oneSided = min(side.x, side.y) < 0.0625;
    float ridge = oneSided ? max(flank.x, flank.y) : min(flank.x, flank.y);
    float peak = max(0.46, max(ridge, landY));
    float star = smoothstep(1.4, 2.0, contrast / peak);

    // PlanetSurfaceCommon ограничивает диффузный свет величиной 0.99 на канал.
    // Если доступен только один боковой отсчёт, он сам может содержать звезду.
    // Для звёзд и бликов в такой ситуации оставляем запас до 0.20 на канал.
    float ceiling = oneSided ? clamp(peak + 0.02, 0.79, 0.99) : 0.99;
    vec3 residual = (scene.rgb - coverage * ceiling) / (1.0 - coverage) - sky.rgb;
    star = max(star, smoothstep(0.02, 0.37, max(residual.r, max(residual.g, residual.b))));

    // Для кривой x/(k+x) можно усреднить в экранном пространстве и
    // обратить кривую аналитически. Наклон подобран по AgX + sRGB.
    float k = mix(0.18, 0.125, area) + background;
    float gain = (area / coverage) * k / (k + (1.0 - area) * contrast);
    scene.rgb -= excess * max(1.0 - gain, 0.0) * smoothstep(0.10, 0.24, contrast) * (1.0 - star);
    return scene;
  }
`
