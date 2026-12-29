import { sphereVolumeFragment } from '../utils/volumeShader'

export const comaFragment = /* glsl */ `
  ${sphereVolumeFragment}
  uniform float uActivity;
  uniform vec3 uSun;
  uniform vec3 uPole;
  uniform float uRadius;

  // Интеграл r⁻² с конечной плотностью у источника. Нулевая плотность
  // на внешней границе сохраняет плавный силуэт при выходе из оболочки.
  float column(float b, float core, float start, float stop, float extent) {
    float a = length(vec2(b, core));
    float integral = (atan(stop / a) - atan(start / a)) / a;
    return core * max(0.0, integral - (stop - start) / (extent * extent + core * core));
  }

  void main() {
    vec3 ray, nearest;
    float start, stop;
    sphereSegment(ray, nearest, start, stop);
    float b = length(nearest);

    float distanceKm = length(uEye);
    float footprint = distanceKm * uPixel * 0.37;
    float blur = length(vec2(b, footprint));
    float scaleKm = uExtent / 3.0;
    float coma = column(blur, 0.14 * scaleKm, start, stop, uExtent);
    float inner = column(blur, 0.032 * scaleKm, start, stop, uExtent);
    float dust = column(blur, 0.0038 * scaleKm, start, stop, uExtent);
    float local = column(blur, uRadius * 2.8, start, stop, uExtent);
    // Вблизи различимы участки поверхности, вдали экспозиция следует за газом.
    float scale = distanceKm / max(0.90 * uExtent, 2600.0 * uRadius);
    float exposure = 0.0007 + scale * scale / (1.0 + scale * scale);
    exposure *= 1.0 + 1.25 * smoothstep(1.0, 12.0, scale);
    // Слабая наружная часть сносится от Солнца. По мере удаления
    // от ядра нейтральное вещество переходит в вытянутую оболочку.
    float day = dot(nearest, uSun) / max(0.06 * scaleKm, b);
    float leading = 1.0 - smoothstep(0.0, 2.1, b / scaleKm * (1.0 + 0.45 * day));
    float flank = 1.0 - smoothstep(0.0, 0.98, abs(dot(nearest, uPole)) / max(blur, 1.0));
    float sheath = smoothstep(0.08, 0.85, -day) * (0.32 + flank);
    vec3 gas = vec3(0.042, 0.235, 0.19) * coma * (0.11 + 0.89 * leading + 0.36 * sheath);
    gas += vec3(0.65, 1.11, 0.96) * inner * (0.36 + 0.64 * leading);
    gas += vec3(4.5, 3.95, 3.25) * dust * (0.27 + leading);
    vec3 grays = vec3(0.0015, 0.0013, 0.0011) * local;
    gl_FragColor = vec4((gas * exposure + grays) * uActivity, 0.0);
  }
`
