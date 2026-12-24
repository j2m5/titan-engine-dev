import { nebulaLightingChunk } from './NebulaLighting'

// GLSL chunk: multichromatic self-emissive color + secondary ionization channel
// + stellar scattering. Dust has no self-emission.
// uAmbient is the self-emission baseline (default 1.0 -> visible without a star);
// the star adds scattered light, never darkens intrinsic emission.
// Scatter is WHITE by default: it scales the palette colour. With uLightTint the
// scatter term takes the star's hue instead; the ambient term is never tinted.
export const nebulaColorChunk = `
  ${nebulaLightingChunk}
  uniform vec3  uPalette0; uniform vec3 uPalette1; uniform vec3 uPalette2; uniform vec3 uPalette3;
  uniform vec4  uPaletteT;
  uniform vec3  uSecondaryColor;
  uniform float uSecondaryThreshold;
  uniform vec3  uDustColor;
  uniform float uAmbient;
  uniform vec3  uLightColor;
  uniform float uLightTint;
  uniform float uRadialMix;
  uniform vec3  uInnerColor;
  uniform vec3  uOuterColor;

  vec3 paletteLookup(float t) {
    vec3 c = uPalette0;
    c = mix(c, uPalette1, smoothstep(uPaletteT.x, uPaletteT.y, t));
    c = mix(c, uPalette2, smoothstep(uPaletteT.y, uPaletteT.z, t));
    c = mix(c, uPalette3, smoothstep(uPaletteT.z, uPaletteT.w, t));
    return c;
  }

  vec3 nebulaDustColor(float scatter) {
    // Dust only reflects the supplied star; ambient and gas emissivity do not
    // illuminate it. Its colour is a reflectance, not an emissive source.
    vec3 illumination = uLightTint > 0.5 ? uLightColor : vec3(1.0);
    return uDustColor * illumination * scatter;
  }

  vec3 nebulaGasColor(float density, vec3 p, float scatter, float dust) {
    vec3 base = paletteLookup(density);
    // secondary ionization channel: tint dense regions toward the accent color
    float sec = smoothstep(uSecondaryThreshold, 1.0, density);
    base = mix(base, uSecondaryColor, sec * 0.6);

    // The emitting gas only occupies part of the radius. Resolve the hot and
    // cool faces in the same rotated, scaled coordinates as the envelope.
    if (uRadialMix > 0.001) {
      float radial = clamp(length(p), 0.0, 1.0);
      if (uMorphology == NEB_IONIZED) {
        vec3 a = (uShapeRotation * p) * uInvAxis;
        if (uShape == NEB_SHELL) {
          float layer = (length(a) - 1.0 + uShapeThickness) / uShapeThickness;
          radial = smoothstep(0.09, 0.4, layer);
        } else if (uShape == NEB_TORUS) {
          float crossSection = (length(a.xz) - 1.0 + uShapeThickness) / uShapeThickness;
          radial = smoothstep(-0.43, 0.11, crossSection);
        } else if (uShape == NEB_HOURGLASS) {
          radial = smoothstep(0.12, 0.58, abs(a.y));
        }
      } else if (uMorphology == NEB_FILAMENTARY) {
        radial = smoothstep(0.27, 0.64, radial);
      }
      base = mix(base, mix(uInnerColor, uOuterColor, radial), uRadialMix);
    }
    // Line emission favours compressed gas. The gain affects radiance only,
    // leaving gas absorption and independent dust extinction untouched.
    if (uMorphology == NEB_IONIZED) base *= 0.53 + 4.2 * density * density;
    if (uMorphology == NEB_SHOCK) base *= 0.44 + 4.16 * density * density;
    if (uMorphology == NEB_FILAMENTARY) base *= 0.32 + 3.92 * density * density;
    // self-emission baseline (uAmbient) + optional directional forward scatter
    float light = uAmbient;
    // Dense knots screen the local ionizing field. Approximate the unresolved
    // column from this sample. Direct starlight already has its own shadow ray.
    if (uMorphology == NEB_IONIZED || uMorphology == NEB_FILAMENTARY) {
      float column = (uMorphology == NEB_IONIZED ? 3.5 : 1.65) * dust;
      light /= 1.0 + column * column;
    }
    vec3 tinted = vec3(0.0);
    // A coloured light replaces the scatter hue; ambient keeps the gas palette.
    if (uLightTint > 0.5) {
      tinted = uLightColor * dot(base, vec3(0.2126, 0.7152, 0.0722)) * scatter;
    } else {
      light += scatter;
    }
    return base * light + tinted;
  }
`
