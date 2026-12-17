import { ShaderProps } from '@/core/materials/shaders/AbstractShader'
import { ShaderChunk, Uniform, Vector3 } from 'three'
import { BROWN_DWARF_DEFAULTS } from './BrownDwarfParameters'
import { surfaceDeclarations, surfaceUniforms } from './BrownDwarfSurfaceUniforms'

export const BrownDwarfShaderTemplate: ShaderProps = {
  uniforms: {
    ...surfaceUniforms,
    uCameraObject: new Uniform(new Vector3()),
    uParallax: new Uniform(BROWN_DWARF_DEFAULTS.parallax)
  },
  vertexShader: `
    varying vec3 vPosition;

    ${ShaderChunk['common']}
    ${ShaderChunk['logdepthbuf_pars_vertex']}

    void main() {
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);

      vPosition = position;
      ${ShaderChunk['logdepthbuf_vertex']}
    }
  `,
  fragmentShader: `
    ${ShaderChunk['common']}
    ${ShaderChunk['logdepthbuf_pars_fragment']}

    // Камера и поверхность находятся в одной системе координат.
    // Обратное преобразование делает BrownDwarf.onBeforeRender.
    uniform vec3 uCameraObject;
    uniform float uParallax;
    ${surfaceDeclarations}

    varying vec3 vPosition;

    #include <noiseFunctions>
    #include <starSurface>
    #include <brownDwarfSurface>

    void main() {
      ${ShaderChunk['logdepthbuf_fragment']}

      // Домен прибит к телу: рисунок вращается вместе с карликом и не
      // пересеивается при вращении — координата объектная, не мировая
      vec3 dir = normalize(vPosition);
      vec3 viewO = normalize(uCameraObject - vPosition);

      // Поворот сохраняет скалярное произведение, поэтому mu в объектных
      // координатах тот же, что был бы в мировых
      float mu = clamp(dot(dir, viewO), 0.0, 1.0);

      // Отдельное поле высоты позволяет сместить верхушки облаков
      // перед единственной выборкой подробного поля.
      float height = bdHeight(dir);

      // Параллакс гаснет к центру диска сам: |tangent| равен синусу угла
      // взгляда, то есть нулю там, где взгляд совпадает с нормалью.
      // Нормировать его — значит сделать сдвиг постоянным и получить в
      // подсолнечной точке разрыв: направление там неустойчиво, а величина
      // полная. Отдельная отсечка не нужна — нулевой сдвиг оставляет dir
      vec3 tangent = viewO - dir * dot(viewO, dir);
      vec3 shifted = normalize(dir - tangent * (height * uParallax));

      // Верхняя дымка расположена над вершинами основного слоя.
      vec3 upperDir = normalize(dir - tangent * (1.6 * uParallax));
      float meanShift;
      vec4 field = bdField(shifted, upperDir, meanShift);

      // Вся композиция — одной точкой входа чанка. Импостор зовёт ту же
      // функцию теми же аргументами: разойтись двум LOD нечем
      vec3 color = bdShade(field, meanShift, mu, dir);

      gl_FragColor = vec4(color, 1.0);

      ${ShaderChunk['tonemapping_fragment']}
      ${ShaderChunk['colorspace_fragment']}
    }
  `
}
