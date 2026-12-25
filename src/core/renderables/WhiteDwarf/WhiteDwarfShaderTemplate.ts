import { ShaderProps } from '@/core/materials/shaders/AbstractShader'
import { Color, ShaderChunk, Uniform, Vector3, Vector4 } from 'three'
import { STAR_CORE_INTENSITY } from '@/core/materials/shaders/lib/helpers'

export const WhiteDwarfShaderTemplate: ShaderProps = {
  uniforms: {
    uColorBase: new Uniform(new Color()),
    /** hc/(lambda*k*Teff) для каждой из трёх опорных длин волн */
    uPlanckX: new Uniform(new Vector3()),
    uCoreIntensity: new Uniform(STAR_CORE_INTENSITY),
    uProximityExposure: new Uniform(1),
    uDisc: new Uniform(new Vector4()),
    uScaleHeight: new Uniform(0),
    // Частота, контраст и адаптация к свету заполнившей кадр фотосферы.
    uGranulation: new Uniform(new Vector3()),
    uFlow: new Uniform(new Vector3())
  },
  vertexShader: `
    varying vec3 vViewPosition;
    varying vec3 vViewNormal;
    #ifdef WD_GRANULATION
      varying vec3 vLocalNormal;
      varying vec3 vLocalView;
    #endif

    ${ShaderChunk['common']}
    ${ShaderChunk['logdepthbuf_pars_vertex']}

    void main() {
      // В modelViewMatrix мировой сдвиг вычитается на CPU в double.
      // Иначе float32 даёт на расстоянии Сириуса B около 49 шагов на радиус.
      vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);

      vViewPosition = mvPosition.xyz;
      // normalMatrix — обратно-транспонированная modelView, тоже с CPU
      vViewNormal = normalize(normalMatrix * normal);

      #ifdef WD_GRANULATION
        vLocalNormal = normal;
        vLocalView = -mvPosition.xyz * mat3(modelViewMatrix);
      #endif

      gl_Position = projectionMatrix * mvPosition;
      ${ShaderChunk['logdepthbuf_vertex']}
    }
  `,
  fragmentShader: `
    ${ShaderChunk['common']}
    ${ShaderChunk['logdepthbuf_pars_fragment']}

    uniform vec3 uColorBase;
    uniform vec3 uPlanckX;
    uniform float uCoreIntensity;
    uniform float uProximityExposure;

    varying vec3 vViewPosition;
    varying vec3 vViewNormal;
    #ifdef WD_GRANULATION
      varying vec3 vLocalNormal;
      varying vec3 vLocalView;
    #endif

    #include <planckLimb>
    #include <whiteDwarfSurface>
    #ifdef WD_GRANULATION
      #include <noiseFunctions>
      #include <whiteDwarfGranulation>
      uniform vec3 uGranulation;
      uniform vec3 uFlow;
    #endif

    void main() {
      ${ShaderChunk['logdepthbuf_fragment']}

      // В видовом пространстве камера находится в начале координат.
      vec3 view = normalize(-vViewPosition);
      float mu = clamp(dot(normalize(vViewNormal), view), 0.0, 1.0);
      float coverage = 1.0;
      #ifdef WD_PHOTOSPHERE
        if (uDisc.w < 1.0) {
          // Нормали субпиксельных треугольников дают нестабильные производные.
          // Восстанавливаем силуэт как на дальнем кваде с поправкой на ракурс.
          vec2 offset = (gl_FragCoord.xy - uDisc.xy) * uDisc.z;
          float r = length(cross(vec3(offset, 0.0), view));
          coverage = mix(wdCoverage(r), 1.0, uDisc.w);
          mu = mix(sqrt(max(0.0, 1.0 - r * r)), mu, uDisc.w);
        } else {
          coverage = wdLimbOpacity(vViewNormal, view);
        }
      #endif

      vec3 color = wdShade(mu, uColorBase, uPlanckX, uCoreIntensity, uProximityExposure);
      color *= coverage;

      #ifdef WD_GRANULATION
        float fluctuation = wdGranulation(vLocalNormal, normalize(vLocalView), uGranulation.x, uFlow);
        color *= uGranulation.z * max(0.15, 1.0 + uGranulation.y * fluctuation);
      #endif

      gl_FragColor = vec4(color, 1.0);

      ${ShaderChunk['tonemapping_fragment']}
      ${ShaderChunk['colorspace_fragment']}
    }
  `
}
