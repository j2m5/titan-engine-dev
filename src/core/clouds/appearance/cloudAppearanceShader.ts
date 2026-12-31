import { zonalFlowFunctions } from '@/core/materials/shaders/lib/chunks/GiantZonalFlow'
import type { CloudForm } from '../CloudConfig'
import { cloudFormsGLSL } from './cloudFormsShader'
export function replaceExactlyOnce(
  source: string,
  anchor: string | RegExp,
  replacement: string,
  pass: string,
  point: string
): string {
  const matches =
    typeof anchor === 'string'
      ? source.split(anchor).length - 1
      : [...source.matchAll(new RegExp(anchor.source, 'g'))].length
  if (matches !== 1) throw new Error(`${pass} shader ${point}: expected one replacement, found ${matches}`)
  return source.replace(anchor, () => replacement)
}

function geographyShader(zonal: boolean): string {
  return `${zonal ? zonalFlowFunctions : ''}
uniform mat3 cloudECEFToPlanet;
uniform float cloudLongitudeOffset;

vec2 getGlobeUv(const vec3 position) {
  vec3 n = normalize(cloudECEFToPlanet * position);
  float phi = dot(n.xz, n.xz) > 1e-12 ? atan(n.z, -n.x) : 0.0;
  float u = (phi + cloudLongitudeOffset) / 6.283185307179586;
  vec2 uv = vec2(fract(u), 1.0 - acos(clamp(n.y, -1.0, 1.0)) / 3.141592653589793);
  return ${zonal ? 'zonalMapUv(uv)' : 'uv'};
}`
}

const mipShader = `float getMipLevel(const vec2 uv) {
  vec2 uvA = vec2(fract(uv.x), uv.y);
  vec2 uvB = vec2(fract(uv.x + 0.5) - 0.5, uv.y);
  vec2 dxA = dFdx(uvA), dxB = dFdx(uvB);
  vec2 dyA = dFdy(uvA), dyB = dFdy(uvB);
  vec2 size = vec2(textureSize(localWeatherTexture, 0));
  vec2 dx = vec2(min(abs(dxA.x), abs(dxB.x)), abs(dxA.y)) * size;
  vec2 dy = vec2(min(abs(dyA.x), abs(dyB.x)), abs(dyA.y)) * size;
  return max(0.0, 0.5 * log2(max(1.0, max(dot(dx, dx), dot(dy, dy)))));
}`

const weatherShader = `WeatherSample sampleWeather(const vec2 uv, const float height, const float mipLevel) {
  WeatherSample weather;
  weather.heightFraction = remapClamped(vec4(height), minLayerHeights, maxLayerHeights);
  vec4 localWeather = textureLod(localWeatherTexture, uv, mipLevel) * cloudActiveLayers;
  #ifdef SHADOW
  localWeather *= shadowLayerMask;
  #endif
  weather.density = localWeather * shapeAlteringFunction(weather.heightFraction, shapeAlteringBiases);
  return weather;
}`

export const colorUniformShader = `uniform bool cloudUseColorMap;
uniform sampler2D cloudColorTexture;
uniform vec3 cloudConstantColor;
uniform float cloudColorStrength;
uniform float cloudColorMipBias;
uniform vec3 cloudLayerTint[4];
uniform vec4 cloudLayerStrength;
`

// Retain the palette of the atmosphere map throughout the stack. The
// crowns scatter a broader spectrum while valleys keep more of its hue.
const beltColor = `
      float heightMix = clamp(2.0 * skyGradient - 1.0, 0.0, 1.0);
      float peak = max(max(cloudAlbedo.r, cloudAlbedo.g), cloudAlbedo.b);
      float range = peak - min(min(cloudAlbedo.r, cloudAlbedo.g), cloudAlbedo.b);
      vec3 chroma = cloudAlbedo - dot(cloudAlbedo, vec3(.2126, .7152, .0722));
      float saturation = (1.1 - .68 * heightMix) * max(0., 1. - 1.55 * range);
      cloudAlbedo = clamp(mix(cloudAlbedo + chroma * saturation, vec3(peak), .17 * heightMix)
        * (.66 + .75 * heightMix), 0., 1.);`

export function adaptCloudAppearanceShader(
  source: string,
  pass: 'cloud' | 'shadow',
  count = 1,
  forms?: readonly (CloudForm | undefined)[],
  adaptiveRayStep = false,
  zonal = false
): string {
  let shader = replaceExactlyOnce(source, /vec2 getGlobeUv\([^]*?\}/g, geographyShader(zonal), pass, 'getGlobeUv')
  shader = replaceExactlyOnce(shader, /float getMipLevel\([^]*?\}/g, mipShader, pass, 'getMipLevel')
  shader = replaceExactlyOnce(
    shader,
    /WeatherSample sampleWeather\([^]*?\}/g,
    weatherShader.replace(
      'cloudActiveLayers',
      'vec4(' + [0, 1, 2, 3].map((i) => (i < count ? '1.0' : '0.0')).join(',') + ')'
    ),
    pass,
    'sampleWeather'
  )
  shader = replaceExactlyOnce(
    shader,
    '(position + evolution + turbulence) * shapeRepeat',
    '(cloudECEFToPlanet * (position + evolution) + turbulence) * shapeRepeat',
    pass,
    'shape position'
  )
  shader = replaceExactlyOnce(
    shader,
    '(position + turbulence) * shapeDetailRepeat',
    '(cloudECEFToPlanet * position + turbulence) * shapeDetailRepeat',
    pass,
    'erosion position'
  )
  shader = replaceExactlyOnce(
    shader,
    'media.weight = density / densitySum;',
    'media.weight = density / max(densitySum, 1e-12);',
    pass,
    'zero density'
  )
  if (forms) {
    shader = replaceExactlyOnce(
      shader,
      'struct WeatherSample {',
      cloudFormsGLSL(forms) + '\nstruct WeatherSample {',
      pass,
      'cloud forms'
    )
    shader = replaceExactlyOnce(
      shader,
      / {2}vec4 density = weather\.density;[^]*?(?= {2}\/\/ Apply the density profiles\.)/g,
      '  vec4 density = cloudFormDensity(cloudECEFToPlanet * position, weather.heightFraction, weather.density, mipLevel);\n',
      pass,
      'layer shapes'
    )
  }
  if (pass === 'cloud') {
    if (adaptiveRayStep) {
      // Grazing rays can exhaust the iteration budget before reaching clouds.
      // Cap the stretch to preserve detail in thin cloud banks.
      const firstStep = 'float stepSize = minStepSize + (perspectiveStepScale - 1.0) * rayNearFar.x;'
      shader = replaceExactlyOnce(
        shader,
        firstStep,
        firstStep + '\n  stepSize = max(stepSize, min(3.0 * stepSize, maxRayDistance / float(maxIterationCount)));',
        pass,
        'primary march step'
      )
    }
    if (forms) {
      // A ray entering a 20 km deck obliquely can cross hundreds of km
      // before reaching its first occupied cell. Grow the step with the
      // distance actually travelled, including skips across empty shells.
      // Keep the near-camera grid and the preset's upper step bound.
      const firstSample = 'float rayDistance = stepSize * jitter * 2.0;'
      shader = replaceExactlyOnce(
        shader,
        firstSample,
        `${firstSample}
  float initialStep = stepSize;
  // A gap of air before a giant's shell permits longer steps along
  // the ray. Fade the change over the last 10 km before entering it.
  // High retains the full texture footprint. Above the shell Low and
  // Medium also filter features too small for the coarser step grid.
  float giant = smoothstep(1000., 4000., maxStepSize);
  float exterior = giant * smoothstep(0., 2.5 * maxStepSize, rayNearFar.x);
  float coarse = smoothstep(200., 400., minStepSize);
  float rate = mix(mix(5.4, 7.8, giant), mix(10., 12., coarse), exterior);
  float growth = rate / float(maxIterationCount);`,
        pass,
        'starting cloud sample'
      )
      // CloudShape has 128 samples per axis. In the Earth profile a
      // 12 km tile resolves a feature of about 94 m at 100 km. Preserve
      // this angular footprint up to 5x for the much larger cells on giants.
      const frequency = forms.map((_, i) => `cloudDomain[${i}].x`).reduce((a, b) => `max(${a}, ${b})`)
      const position = 'vec3 position = rayDistance * rayDirection + rayOrigin;'
      const height = 'float height = length(position) - bottomRadius;'
      shader = replaceExactlyOnce(
        shader,
        `${position}
    ${height}
    float mipLevel = log2(max(1.0, rayStartTexelsPerPixel + rayDistance * 1e-5));`,
        `stepSize = min(maxStepSize, initialStep + rayDistance * growth);
    ${position}
    ${height}
    float mipLevel = log2(max(1.0, rayStartTexelsPerPixel +
      (rayNearFar.x + rayDistance) * clamp(0.12 * ${frequency}, mix(2e-6, 3.2e-6, exterior * coarse), 1e-5)));`,
        pass,
        'distance-scaled primary sampling'
      )
    }

    // At a boundary Float32 can put the entry just behind the eye while
    // cameraHeight still selects the exterior branch. Keep the forward
    // part of the ray. A negative exit still rejects a missed shell.
    shader = replaceExactlyOnce(
      shader,
      'nearFar = vec2(intersections.first.z, intersections.second.z);',
      'nearFar = vec2(max(0., intersections.first.z), intersections.second.z);',
      pass,
      'upper shell entry'
    )
    shader = replaceExactlyOnce(
      shader,
      'nearFar = vec2(intersections.second.y, intersections.second.z);',
      'nearFar = vec2(max(0., intersections.second.y), intersections.second.z);',
      pass,
      'lower shell entry'
    )
    if (count > 1)
      shader = replaceExactlyOnce(
        shader,
        /if \(insideLayerIntervals\(height\)\) \{[^]*?continue;/g,
        `if (insideLayerIntervals(height)) {
      // Travel on the existing sampling grid to the first nonempty shell.
      // An arbitrary long step here misses a different amount of the next
      // deck in adjacent rays, visible as concentric arcs.
      int k = height > minIntervalHeights.x && height < maxIntervalHeights.x ? 0
            : height > minIntervalHeights.y && height < maxIntervalHeights.y ? 1 : 2;
      float r = length(position);
      float b = dot(position, rayDirection);
      // Factored squares and rationalised roots keep shallow gaps accurate.
      float lo = height - minIntervalHeights[k];
      float hi = maxIntervalHeights[k] - height;
      float inner = lo * (2. * r - lo);
      float outer = hi * (2. * r + hi);
      float outerRoot = sqrt(b * b + outer);
      float travel = b < 0. && b * b >= inner
        ? inner / (-b + sqrt(max(0., b * b - inner)))
        : (b > 0. ? outer / (outerRoot + b) : outerRoot - b);
      rayDistance += (floor(travel / stepSize) + 1.) * stepSize;
      continue;`,
        pass,
        'inter-layer gap'
      )
    shader = replaceExactlyOnce(
      shader,
      'uniform mat3 cloudECEFToPlanet;',
      colorUniformShader + 'uniform mat3 cloudECEFToPlanet;',
      pass,
      'color uniforms'
    )
    shader = replaceExactlyOnce(
      shader,
      'radiance *= media.scattering;',
      `vec3 cloudColor = cloudUseColorMap
        ? textureLod(cloudColorTexture, uv, max(0.0, mipLevel + cloudColorMipBias)).rgb
        : cloudConstantColor;
      ${
        count === 1
          ? 'vec3 cloudAlbedo = mix(vec3(1.0), clamp(cloudColor, 0.0, 1.0), cloudColorStrength);'
          : `vec3 cloudAlbedo = vec3(0.0);
      for (int i=0; i<4; ++i) {
        cloudAlbedo += media.weight[i] * mix(cloudLayerTint[i],clamp(cloudColor,0.0,1.0),cloudLayerStrength[i]);
      }`
      }
      ${forms?.includes('band') ? beltColor : ''}
      radiance *= media.scattering * cloudAlbedo;`,
      pass,
      'scattering color'
    )
  }
  return shader
}
