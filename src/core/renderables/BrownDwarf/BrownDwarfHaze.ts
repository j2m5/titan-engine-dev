import { BackSide, BufferGeometry, Mesh, ShaderChunk, ShaderMaterial, Uniform } from 'three'
import { AbstractShader } from '@/core/materials/shaders/AbstractShader'
import { brownDwarfWeather } from '@/core/materials/shaders/lib/chunks/BrownDwarfWeather'
import type { BrownDwarfMaterial } from './BrownDwarfMaterial'

// Визуальная высота до затухания в долях радиуса.
const HAZE_HEIGHT = 0.016

/** Дальняя стенка оболочки скрывается за диском через depth test. */
export function createBrownDwarfHaze(geometry: BufferGeometry, surface: BrownDwarfMaterial, radius: number) {
  const { uCameraObject, uHaze, uWeatherPhase, uColorHot, uSeed, uBandCount, uZonalShear } = surface.uniforms
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: BackSide,
    uniforms: {
      uCameraObject, uHaze, uWeatherPhase, uColorHot, uSeed, uBandCount, uZonalShear,
      uLightDirection: surface.uniforms.uLightDirection,
      uIrradiance: surface.uniforms.uIrradiance,
      uHazeAlbedo: surface.uniforms.uHazeAlbedo,
      uInvRadius: new Uniform(radius > 0 ? 1 / radius : 0)
    },
    vertexShader: `
      ${ShaderChunk.common}
      ${ShaderChunk.logdepthbuf_pars_vertex}
      uniform float uInvRadius;
      varying vec3 vExit;

      void main() {
        vExit = position * (uInvRadius * ${1 + HAZE_HEIGHT});
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        ${ShaderChunk.logdepthbuf_vertex}
      }
    `,
    fragmentShader: AbstractShader.prepareSource(`
      ${ShaderChunk.common}
      ${ShaderChunk.logdepthbuf_pars_fragment}
      uniform vec3 uCameraObject;
      uniform float uInvRadius;
      uniform float uHaze;
      uniform float uWeatherPhase;
      uniform float uSeed;
      uniform float uBandCount;
      uniform float uZonalShear;
      uniform vec3 uColorHot;
      uniform vec3 uLightDirection;
      uniform vec3 uIrradiance;
      uniform vec3 uHazeAlbedo;
      varying vec3 vExit;

      #include <noiseFunctions>
      ${brownDwarfWeather}

      void main() {
        ${ShaderChunk.logdepthbuf_fragment}
        vec3 camera = uCameraObject * uInvRadius;
        vec3 ray = normalize(vExit - camera);
        // Когда весь слой тоньше пикселя, его вклад уже покрывает дымка самой сферы.
        float pixel = length(camera) * max(length(dFdx(ray)), length(dFdy(ray)));
        float weight = 1.0 - smoothstep(0.007, 0.026, pixel);
        if (weight <= 0.0 || uHaze <= 0.0) discard;

        // Точка на луче, ближайшая к центру. Внутри оболочки начало
        // отрезка ограничено камерой, за ней вещества вдоль луча нет.
        const float h = ${HAZE_HEIGHT};
        float along = -dot(camera, ray);
        vec3 tangent = camera + max(0.0, along) * ray;
        // В логарифмическом буфере ранний depth test не гарантирован.
        // Внутренность диска не требует ещё одной выборки шума.
        float impact = length(tangent);
        if (impact < 0.997) discard;
        float altitude = clamp((impact - 1.0) / h, 0.0, 1.0);
        float chord = sqrt(max(0.0, (1.0 + h) * (1.0 + h) - dot(tangent, tangent)));
        float path = min(length(vExit - camera), 2.0 * chord) / sqrt(8.0 * h);
        vec3 normal = normalize(tangent);
        float cover = bdVeil(normal);
        float tau = uHaze * weight * path * exp(-4.2 * altitude) * mix(0.6, 1.4, cover);
        vec3 reflected = uHazeAlbedo * uIrradiance * max(0.0, dot(normal, uLightDirection));
        gl_FragColor = vec4(bdHazeColor(uColorHot) + reflected, 1.0 - exp(-tau));
        ${ShaderChunk.tonemapping_fragment}
        ${ShaderChunk.colorspace_fragment}
      }
    `)
  })
  const mesh = new Mesh(geometry, material)
  mesh.name = 'BrownDwarfHaze'
  mesh.scale.setScalar(1 + HAZE_HEIGHT)
  mesh.raycast = () => {}
  return mesh
}
