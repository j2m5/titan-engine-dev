import { ShaderProps } from '@/core/materials/shaders/AbstractShader'
import { celestialVertexGLSL } from '@/core/graphic/effects/atmosphere/refractionShader'
import { Color, Matrix3, ShaderChunk, Uniform, Vector3 } from 'three'
import { STAR_CORE_INTENSITY } from '@/core/materials/shaders/lib/helpers'

/**
 * Билборд-импостор гиганта: ядро и оболочка в одном кваде. Зовёт те же
 * giantStarShade и giantStarShell, что диск и меш оболочки.
 *
 * Луч параллельный: на дистанции переключения перспектива неотличима от
 * ортографии. Квад крупнее ядра в uQuadScale раз — на протяжённость оболочки.
 *
 * Своего множителя яркости нет НАМЕРЕННО.
 *
 * tonemapping_fragment/colorspace_fragment отсутствуют намеренно: рендер идёт в
 * линейный таргет композера, тонмапом владеет пост-пайплайн (прецедент —
 * WhiteDwarfImpostorShaderTemplate).
 */
export const GiantStarImpostorShaderTemplate: ShaderProps = {
  uniforms: {
    uColorCool: new Uniform(new Color()),
    uColorBase: new Uniform(new Color()),
    uColorHot: new Uniform(new Color()),
    uCellEnergy: new Uniform(new Vector3(1, 1, 1)),
    uPlanckX: new Uniform(new Vector3()),
    uRelativeSpread: new Uniform(0),
    uCoreIntensity: new Uniform(STAR_CORE_INTENSITY),
    uCellCount: new Uniform(5),
    uSeed: new Uniform(0),
    time: new Uniform(0),
    uAtmosphereHeight: new Uniform(0.3),
    uDensityScale: new Uniform(0),
    /** Система билборда -> объектная система тела */
    uBodyRotation: new Uniform(new Matrix3()),
    /** 1 + atmosphereHeight: радиус квада в единицах радиуса фотосферы */
    uQuadScale: new Uniform(1.3)
  },
  vertexShader: `
    varying vec2 vUv;

    ${ShaderChunk['common']}
    ${ShaderChunk['logdepthbuf_pars_vertex']}
    ${celestialVertexGLSL}

    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * apparentPosition(modelViewMatrix * vec4(position, 1.0));
      ${ShaderChunk['logdepthbuf_vertex']}
    }
  `,
  fragmentShader: `
    ${ShaderChunk['common']}
    ${ShaderChunk['logdepthbuf_pars_fragment']}

    uniform vec3 uColorCool;
    uniform vec3 uColorBase;
    uniform vec3 uColorHot;
    uniform vec3 uCellEnergy;
    uniform vec3 uPlanckX;
    uniform float uRelativeSpread;
    uniform float uCoreIntensity;
    uniform float uCellCount;
    uniform float uSeed;
    uniform float time;
    uniform float uAtmosphereHeight;
    uniform float uDensityScale;
    uniform mat3 uBodyRotation;
    uniform float uQuadScale;

    varying vec2 vUv;

    #include <noiseFunctions>
    #include <starSurface>
    #include <planckLimb>
    #include <giantStarConvection>
    #include <giantStarSurface>
    #include <giantStarShell>

    // Дальний диск всегда вне зоны ближней экспозиции. При переносе камеры
    // от поверхности скрытое тело сохраняет экспозицию предыдущего кадра.
    const float GS_DISTANT_EXPOSURE = 1.0;

    void main() {
      ${ShaderChunk['logdepthbuf_fragment']}

      // Координаты квада в единицах радиуса фотосферы
      vec2 c = (vUv * 2.0 - 1.0) * uQuadScale;
      float r = length(c);

      // Всё, что берёт производные, — до ветвления. Вне ядра нормаль
      // псевдосферы зажата на его кромку: значение там не используется, но
      // производная обязана существовать
      float rCore = min(r, 1.0);
      vec3 normalBillboard = vec3(c * (rCore / max(r, 1e-6)), sqrt(max(1.0 - rCore * rCore, 0.0)));
      vec3 domain = (uBodyRotation * normalBillboard) * uCellCount;
      float domainPerPixel = starDomainPerPixel(domain);
      // Ширина 1.5 пикселя по нормали к окружности. Центр перехода
      // совпадает с R: одностороннее сглаживание съедало часть диска.
      float edge = length(vec2(dFdx(r), dFdy(r)));
      float aa = max(edge * 0.75, 1e-4);

      // Параллельный луч вдоль -Z билборда, переведённый в систему тела
      vec3 origin = uBodyRotation * vec3(c, uQuadScale + 1.0);
      vec3 dir = uBodyRotation * vec3(0.0, 0.0, -1.0);

      float footprint = starDomainPerPixel(origin) * uCellCount;
      vec4 shell = giantStarShell(
        origin, dir, uAtmosphereHeight, uDensityScale, footprint,
        uCellCount, uSeed, time,
        uColorCool, uCellEnergy.x, uCoreIntensity, GS_DISTANT_EXPOSURE
      );

      vec4 result = shell;

      if (r < 1.0 + aa) {
        vec3 core = giantStarShade(
          domain, domainPerPixel, uSeed, time, normalBillboard.z,
          uColorCool, uColorBase, uColorHot, uCellEnergy,
          uPlanckX, uRelativeSpread, uCoreIntensity, GS_DISTANT_EXPOSURE
        );
        float coreAlpha = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, r);

        // Ядро под оболочкой: тот же порядок, что даёт блендинг двух мешей
        result = vec4(
          shell.rgb + core * coreAlpha * (1.0 - shell.a),
          shell.a + coreAlpha * (1.0 - shell.a)
        );
      }

      gl_FragColor = result;
    }
  `
}
