import { ShaderProps } from '@/core/materials/shaders/AbstractShader'
import { Matrix3, ShaderChunk, Uniform } from 'three'
import { surfaceDeclarations, surfaceUniforms } from './BrownDwarfSurfaceUniforms'

/**
 * Импостор использует поле и палитру сферы без отдельной калибровки яркости.
 * uBodyRotation переводит нормаль псевдосферы из системы билборда в систему
 * тела: рисунок обязан оставаться прибитым к карлику и на импосторе тоже.
 * Именно билборда, а не камеры — квад развёрнут через lookAt на камеру, и его
 * ориентация совпадает с ориентацией камеры только на оси взгляда.
 */
export const BrownDwarfImpostorShaderTemplate: ShaderProps = {
  uniforms: {
    ...surfaceUniforms,
    uBodyRotation: new Uniform(new Matrix3())
  },
  vertexShader: `
    varying vec2 vQuadUv;

    ${ShaderChunk['common']}
    ${ShaderChunk['logdepthbuf_pars_vertex']}

    void main() {
      vQuadUv = uv * 2.0 - 1.0;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      ${ShaderChunk['logdepthbuf_vertex']}
    }
  `,
  fragmentShader: `
    ${ShaderChunk['common']}
    ${ShaderChunk['logdepthbuf_pars_fragment']}

    ${surfaceDeclarations}
    uniform mat3 uBodyRotation;

    varying vec2 vQuadUv;

    #include <noiseFunctions>
    #include <starSurface>
    #include <brownDwarfSurface>

    void main() {
      ${ShaderChunk['logdepthbuf_fragment']}

      float r = length(vQuadUv);

      // Полоса сглаживания симметрична относительно силуэта. Сдвиг внутрь
      // отнимал до 30% площади на 12 px. В центре квада fwidth бывает нулевым.
      float edgeWidth = max(0.5 * fwidth(r), 1e-6);
      float alpha = 1.0 - smoothstep(1.0 - edgeWidth, 1.0 + edgeWidth, r);

      // Раннего выхода за диском нет: bdField берёт fwidth (footprint и порог
      // разрывов), а производные в неоднородном потоке не определены — на
      // кромке пиксели квада 2×2, ушедшие в return, портили fwidth соседям
      // внутри диска. Поле считается во всём кваде, за диском результат
      // отбрасывается в самом конце

      // Псевдосфера: нормаль восстанавливается из позиции внутри квада,
      // mu — она же по построению (взгляд вдоль -Z экрана)
      vec3 normalView = vec3(vQuadUv, sqrt(max(1.0 - r * r, 0.0)));
      float mu = normalView.z;

      // Перевод в систему тела: рисунок остаётся прибитым к карлику
      vec3 dir = normalize(uBodyRotation * normalView);

      // Без параллакса: при видимом размере 12px сдвиг верхушки суб-пиксельный,
      // второй вызов поля добавил бы только стоимость без видимого эффекта
      float meanShift;
      vec4 field = bdField(dir, dir, meanShift);

      // Та же точка входа и тот же список аргументов, что у диска —
      // закреплено тестом посимвольного сравнения вызова
      vec3 color = bdShade(field, meanShift, mu, dir);

      // За диском (alpha = 0) — прозрачный ноль, а не цвет поля: при mu = 0
      // затемнение к краю вырождено, NaN размазал бы блум
      gl_FragColor = alpha > 0.0 ? vec4(color, alpha) : vec4(0.0);

      ${ShaderChunk['tonemapping_fragment']}
      ${ShaderChunk['colorspace_fragment']}
    }
  `
}
