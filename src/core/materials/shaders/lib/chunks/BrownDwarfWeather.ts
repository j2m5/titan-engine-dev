/** Общая система координат облаков и внешней дымки. */
export const brownDwarfWeather = `
  vec3 bdRotate(vec3 dir, float angle) {
    float c = cos(angle);
    float s = sin(angle);
    return vec3(dir.x * c - dir.z * s, dir.y, dir.x * s + dir.z * c);
  }

  vec3 bdHazeColor(vec3 hot) {
    return hot * vec3(0.5, 0.24, 0.16);
  }

  vec3 bdOffset() {
    return mod(vec3(uSeed), vec3(127.0, 157.0, 173.0));
  }

  // Полный оборот и ограниченный широтный сдвиг. При перемотке
  // через 2π все потоки возвращаются к тем же координатам.
  vec3 bdAir(vec3 dir) {
    float jet = sin(dir.y * PI * uBandCount * 0.5);
    float shear = 0.15 * jet * uZonalShear * sin(2.0 * uWeatherPhase);
    return bdRotate(dir, uWeatherPhase + shear);
  }

  // Разреженные верхние облака движутся относительно плотной палубы.
  float bdVeil(vec3 dir) {
    vec3 upper = bdRotate(dir, uWeatherPhase + 0.38 * sin(uWeatherPhase + dir.y * 3.0));
    vec3 pos = upper * vec3(2.3, 4.8, 2.3) + bdOffset();
    float cover = snoise(pos) + 0.4 * snoise(pos * 2.6);
    return smoothstep(-0.65, 0.75, cover);
  }
`
