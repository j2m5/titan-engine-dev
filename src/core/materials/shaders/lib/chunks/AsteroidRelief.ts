// Одна система разломов для вершин и материала. Шов проходит
// непосредственно по уступу и обрывается у отложений реголита.
const rockPlanes = /* glsl */`
  vec3 rockPlanes(vec3 q, vec3 offset, float bed, out mat3 axes) {
    vec3 n = normalize(offset - vec3(21.3, 17.4, 22.8));
    axes = mat3(n, normalize(vec3(0.35, -0.5, 0.22) + n.zxy),
      normalize(vec3(-0.2, 0.32, 0.57) - n.yzx));
    vec3 centers = (offset.yzx - 20.0) * vec3(0.024, -0.03, 0.035);
    return q * axes - centers + 0.022 * bed;
  }
`

/** Рельеф в неподвижной системе камня. Единица длины — радиус архетипа. */
export const asteroidReliefVertex = /* glsl */`
  attribute vec4 instanceRelief;
  attribute vec4 scree;
  varying vec4 vRockRelief;
${rockPlanes}

  // Производная вместе с высотой. Излом вдоль нуля даёт острые, местами
  // выкрошенные кромки, широкие участки между ними остаются пологими.
  vec4 rockRidge(vec4 field, float freq) {
    float a = sqrt(field.x * field.x + 0.0025);
    return vec4(0.35 - a, -freq * field.x / a * field.yzw);
  }

  // Кратеры размещаются по направлениям из центра тела, без шва на долготе.
  // Все хеши от постоянного сида считаются до интерполяции и вращения.
  void excavateRock(vec3 dir, float r, float seed, float wear, inout vec4 relief, inout vec2 deposits) {
    for (int i = 0; i < 6; i++) {
      float s = seed + float(i) * 7.31;
      vec3 axis = normalize(vec3(hashSurface11(s + 0.23), hashSurface11(s + 2.55), hashSurface11(s + 5.19))
        * 2.0 - 1.0 + vec3(0.00001));
      vec3 delta = dir - axis;
      float size = mix(0.145, 0.36, hashSurface11(s + 3.73));
      if (i == 0) size *= 1.38;
      if (dot(delta, delta) > 2.25 * size * size) continue;
      float d = max(length(delta), 1e-5);
      float u = d / size * (1.0 + 0.08 * wear);
      float age = hashSurface11(s + 1.7);
      float depth = size * mix(0.23, 0.42, age);
      float bowl = max(1.0 - u * u, 0.0);
      float rim = exp(-24.0 * (u - 0.99) * (u - 0.99));
      float h = -bowl * bowl + 0.28 * rim;
      float slope = 4.0 * u * bowl - 13.44 * rim * (u - 0.99);
      vec3 gradient = (delta - dir * dot(dir, delta)) / (d * r * size);
      relief += depth * vec4(h, slope * gradient);
      deposits = max(deposits, vec2(rim * age, bowl));
    }
  }

  // Соседние блоки по разные стороны шва смещены друг относительно друга.
  vec4 rockFault(float d, vec3 axis) {
    float t = clamp(0.5 + d * 10.0, 0.0, 1.0);
    return vec4(t * t * (3.0 - 2.0 * t) - 0.5, 60.0 * t * (1.0 - t) * axis);
  }

  void sculptAsteroid(inout vec3 p, inout vec3 n, float radius, float seed, vec3 offset, float weight, out vec2 deposits) {
    vec3 q = p / radius;
    float r = max(length(q), 1e-4);
    vec3 dir = q / r;
    vec4 plates = snoiseGrad(q * 2.15 + offset.zxy);
    vec4 chips = snoiseGrad(q * 4.1 + offset);
    vec4 fragments = snoiseGrad(q * 10.1 + offset.yzx);
    mat3 axes;
    vec3 seams = rockPlanes(q, offset, chips.x, axes);
    vec3 warp = 0.022 * 4.1 * chips.yzw;
    float broken = smoothstep(-0.45, 0.42, plates.x + 0.4 * chips.x);
    float stress = 0.70 + offset.x * 0.015;
    vec4 relief = stress * (0.062 * rockFault(seams.x, axes[0] + warp)
      - 0.043 * rockFault(seams.y, axes[1] + warp)
      + 0.032 * rockFault(seams.z, axes[2] + warp))
      + 0.039 * rockRidge(plates, 2.15)
      + (0.27 + broken) * (0.019 * rockRidge(chips, 4.1)
        + 0.0083 * vec4(fragments.x, 10.1 * fragments.yzw));
    deposits = vec2(0.0);
    vec4 impacts = vec4(0.0);
    excavateRock(dir, r, seed, chips.x, impacts, deposits);
    relief = relief * (1.0 - 0.82 * deposits.y) + impacts;
    float strength = weight * min(1.0, 1.8 * r);
    p += dir * radius * clamp(relief.x, -0.15, 0.10) * strength;
    vec3 tangent = relief.yzw - n * dot(relief.yzw, n);
    n = normalize(n - tangent * (strength * max(dot(dir, n), 0.0) / sqrt(1.0 + dot(tangent, tangent))));

    // Осыпь опирается на смещённую вершину. Общий для всех углов
    // базис поворачивает её вместе с поверхностью, включая склоны чаш.
    if (scree.w > 0.0) {
      vec3 pole = abs(normal.z) > 0.93 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0);
      vec3 side = normalize(cross(pole, n));
      mat3 frame = mat3(side, cross(n, side), n);
      float loose = smoothstep(-0.74, 0.42, plates.x - 0.42 * chips.x + 0.58 * deposits.x);
      float size = scree.w * (0.25 + 1.15 * loose) * (1.0 - 0.82 * deposits.y);
      vec3 block = frame * scree.xyz;
      vec3 lift = block * size * smoothstep(0.1, 0.92, strength);
      p += radius * lift;
      vRockRelief.xyz += lift;
      n = normalize(block + n * 0.12);
      deposits = vec2(0.15 + 0.85 * loose, 1.0 - smoothstep(-0.1, 0.35, scree.z));
    }
  }
`

/** Материал ближней сетки. Дальний атлас компилируется без этого блока. */
export const asteroidReliefFragment = /* glsl */`
  #define ASTEROID_CLOSEUP
  varying vec4 vRockRelief;
${rockPlanes}
  uniform vec3 uRockComposition; // лёд, углистое вещество, металл

  // Осколки с плоскими срезами в объёме. След каждого обрывается до
  // границы ячейки, поэтому при вращении не видно проекционных швов.
  vec4 rockScree(vec3 p, float pixel, out float edge) {
    vec3 id = floor(p);
    vec3 key = fract(id * vec3(0.1031, 0.1137, 0.0973));
    key += dot(key, key.yzx + 33.33);
    vec3 rnd = fract((key.xxy + key.yzz) * key.zyx);
    vec3 d = fract(p) - 0.5 + (rnd - 0.5) * 0.30;
    vec3 axis = normalize(rnd.yzx - vec3(0.46, 0.53, 0.41));
    float plane = dot(d, axis);
    float r = max(length(d), 1e-5);
    float cut = abs(plane) * 1.65;
    vec3 n = mix(d / r, sign(plane) * axis, smoothstep(-0.035, 0.035, cut - r));
    float width = mix(0.14, 0.30, rnd.x);
    float margin = width - max(cut, r);
    float aa = clamp(0.6 * pixel, 0.015, 0.07);
    float body = smoothstep(-aa, aa, margin);
    edge = 1.0 - smoothstep(0.0, 0.055 + aa, abs(margin + 0.015));
    return vec4(n * body, body * (0.25 + rnd.z));
  }

  void weatherRock(vec3 offset, vec3 baseN, vec2 deposits, inout vec3 albedo, inout vec3 n,
    inout float ao, inout float spec, inout float power) {
    float w = vRockRelief.w;
    if (w <= 0.0) return;
    vec3 mixRock = uRockComposition;
    #ifdef USE_ICE_VARIETY
      mixRock = mix(mixRock, vec3(1.0, 0.0, 0.0), vIce);
    #endif
    float ice = mixRock.x, carbon = mixRock.y, metal = mixRock.z;
    vec3 p = vRockRelief.xyz;
    float pixel = max(length(dFdx(p)), length(dFdy(p)));
    float medium = 1.0 - smoothstep(0.012, 0.045, pixel);
    float fine = 1.0 - smoothstep(0.003, 0.015, pixel);

    // Свежий излом рядом с потемневшими плитами. Одним и тем же
    // рельефом модулируются оттенок, крутизна и шероховатость.
    vec4 bed = snoiseGrad(p * 4.1 + offset);
    vec4 blocks = snoiseGrad(p * 13.7 + offset.zxy);
    vec4 gravel = snoiseGrad(p * 37.3 + offset.yzx);
    float dust = smoothstep(-0.4, 0.6, bed.x + 0.33 * blocks.x + deposits.y);
    float debris = mix(1.0, 0.33, dust) * (1.0 + 0.42 * carbon);
    // Угловатые кромки, тёмные раскрытые щели и короткие сколы вдоль них.
    mat3 axes;
    vec3 faults = rockPlanes(p, offset, bed.x, axes);
    float split = 0.0065 * blocks.x + 0.0025 * gravel.x;
    vec3 joint = faults + vec3(split, -split, split);
    float width = max(pixel, 0.0015);
    float opening = 0.0045 + 0.0075 * (1.0 - dust);
    vec3 cracks = (1.0 - smoothstep(vec3(0.0), vec3(opening + width), abs(joint))) *
      smoothstep(-0.40, 0.34, blocks.x - bed.x) * (opening / (opening + width)) * medium;
    float vein = max(cracks.x, max(cracks.y, cracks.z));
    float terrace = 1.0 - smoothstep(0.012, 0.083, min(abs(faults.x), min(abs(faults.y), abs(faults.z))));
    vec3 gradient = 0.045 * bed.yzw + medium * (0.081 * blocks.yzw + 0.072 * gravel.yzw);
    gradient += axes * (sign(joint) * cracks) * 1.34;
    float edge, smallEdge;
    vec4 coarse = rockScree(p * 18.7 + offset, pixel * 18.7, edge);
    vec4 small = rockScree(p * 48.9 + offset.yzx, pixel * 48.9, smallEdge);
    float field = medium * debris * (1.0 + 0.45 * terrace);
    float grains = fine * debris;
    vec3 slope = field * (1.36 * coarse.xyz - gradient) + grains * 0.96 * small.xyz;
    slope -= baseN * dot(slope, baseN);
    n = normalize(n + w * slope / sqrt(1.0 + 0.53 * dot(slope, slope)));

    float chip = field * coarse.w + grains * small.w;
    float crevice = clamp(0.72 * vein + 0.25 * field * edge + 0.18 * grains * smallEdge, 0.0, 0.83);
    float fresh = smoothstep(0.1, 0.7, -bed.x + 0.31 * blocks.x + 0.25 * chip + 0.38 * terrace);
    float facies = offset.z * 0.025;
    vec3 crust = mix(vec3(0.95, 0.75, 0.64), vec3(0.85, 0.91, 1.0), facies);
    vec3 mineral = mix(crust, vec3(1.30, 1.37, 1.42), fresh);
    vec3 blueIce = mix(vec3(0.26, 0.50, 0.71), vec3(0.55, 0.77, 0.92), facies);
    mineral = mix(mineral, mix(vec3(1.05, 1.07, 1.10), blueIce, fresh), ice);
    mineral *= 1.0 + 0.48 * chip + medium * (0.22 * blocks.x + 0.14 * gravel.x);
    mineral *= 1.0 + carbon * (0.93 + 1.24 * fresh + 1.1 * facies);
    albedo *= mix(vec3(1.0), mineral, w);
    ao *= 1.0 - w * crevice;
    spec *= mix(1.0, (0.32 + fresh + chip) * (1.0 - crevice), w);
    power *= 1.0 + w * (ice * (1.0 + 3.2 * fresh) + metal * 0.8);
  }
`
