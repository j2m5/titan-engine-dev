/** Атлас глубины в системе обломка. Ни у центра пояса, ни у камеры нет
 * роли в масштабе теней. Свет переводится через обратную матрицу позы. */
export const asteroidShadowVertex = /* glsl */`
  uniform vec3 uDustLightDirRing;
  varying vec4 vRockShadow;

  vec4 rockShadowProjection(vec3 p, mat3 pose, vec2 tile) {
    vec3 sun = normalize(transpose(pose) * uDustLightDirRing);
    vec3 pole = abs(sun.y) > 0.95 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 right = normalize(cross(pole, sun));
    vec3 up = cross(sun, right);
    vec3 local = vec3(dot(right, p), dot(up, p), -dot(sun, p)) / 2.8 + 0.5;
    float i = tile.x - 1.0;
    vec2 origin = vec2(mod(i, 2.0), floor(i * 0.5));
    return vec4((local.xy + origin) * 0.5, local.z, tile.y);
  }
`

export const asteroidShadowFragment = /* glsl */`
  uniform sampler2D uRockShadowMap;
  varying vec4 vRockShadow;

  // На скользящем свете одному текселю отвечает длинный участок склона.
  // Усредняем покрытие с непрерывными весами, ограничиваем поправку
  // по плоскости грани и смягчаем тест глубины у локального горизонта.
  float rockShadowVisibility() {
    if (vRockShadow.w <= 0.0) return 1.0;
    vec3 n = normalize(vObjToView * vObjectNormal);
    float incidence = dot(n, normalize(vViewLightDirection));
    float horizon = smoothstep(-0.15, 0.22, incidence);
    float grazing = 1.0 - smoothstep(-0.08, 0.44, incidence);
    vec3 plane = cross(dFdx(vRockShadow.xyz), dFdy(vRockShadow.xyz));
    vec2 gradient = abs(plane.z) > 1e-12 ? clamp(-plane.xy / plane.z, -12.0, 12.0) : vec2(0.0);
    vec2 size = vec2(textureSize(uRockShadowMap, 0));
    vec2 p = vRockShadow.xy * size - 0.5;
    ivec2 origin = ivec2(floor(p));
    vec2 w = fract(p);
    vec2 bias = vec2(0.0004, 0.002) + vec2(0.003, 0.026) * grazing;
    float sum = 0.0;
    for (int y = -1; y <= 2; y++) {
      for (int x = -1; x <= 2; x++) {
        ivec2 tap = ivec2(x, y);
        vec2 delta = vec2(tap) - w;
        vec2 weight = 2.0 - abs(delta);
        float blocker = texelFetch(uRockShadowMap, origin + tap, 0).r;
        float z = vRockShadow.z + min(dot(gradient, delta / size), 0.0);
        sum += weight.x * weight.y * smoothstep(bias.x, bias.y, z - blocker);
      }
    }
    // Сумма весов по каждой оси равна четырём.
    float lit = smoothstep(0.13, 0.96, 1.0 - sum / 16.0);
    return mix(1.0, lit * horizon, vRockShadow.w);
  }
`
