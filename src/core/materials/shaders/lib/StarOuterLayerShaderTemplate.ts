import { ShaderProps } from '@/core/materials/shaders/AbstractShader'
import { celestialVertexGLSL } from '@/core/graphic/effects/atmosphere/refractionShader'
import { stellarDetailGLSL } from './chunks/StarSurface'
import { Uniform, Color, ShaderChunk } from 'three'

export const StarOuterLayerShaderTemplate: ShaderProps = {
  uniforms: {
    uTime: new Uniform(0),
    uWidthFraction: new Uniform(0.00086),
    uAmp: new Uniform(0.5),
    uOpacity: new Uniform(0.2),
    uVisibleRibbons: new Uniform(0),
    uColorCool: new Uniform(new Color(1.0, 0.45, 0.25)),
    uColorBase: new Uniform(new Color(1.0, 0.8, 0.6)),
    uProtuberanceIntensity: new Uniform(6.0),
    uAlphaBlended: new Uniform(0.65),
    uNoiseFrequency: new Uniform(4),
    uNoiseAmplitude: new Uniform(0.2)
  },
  vertexShader: `
    precision highp float;

    // Логарифмическая глубина, как у остальной сцены: без неё глубина ≈ 1.0 и
    // материал с depthTest проигрывает тест любому телу независимо от расстояния
    ${ShaderChunk['common']}
    ${ShaderChunk['logdepthbuf_pars_vertex']}
    ${celestialVertexGLSL}
    ${stellarDetailGLSL}

    // Атрибуты строит buildProminenceGeometry (renderables/utils/prominenceGeometry.ts).
    // Лента — дуга между двумя основаниями петли на единичной сфере
    attribute vec2 aRibbon;       // .x — фаза вдоль дуги (0..1), .y — сторона полосы (-1 / +1)
    attribute vec3 aFootA;        // направление первого основания петли
    attribute vec3 aFootB;        // направление второго основания
    attribute vec3 aRibbonRandom; // .x/.y — сдвиг и скорость вспышки (общие на группу лент), .z — микс цвета
    attribute float aRibbonOrder; // порядок включения ленты, совпадает с drawRange

    varying float vSide;
    // У треугольника тоньше пикселя центр фрагмента бывает вне ленты.
    // Интерполяция по покрытым сэмплам MSAA сохраняет знак эмиссии.
    centroid varying float vOpacity;
    centroid varying vec3 vColor;

    uniform float uWidthFraction;
    uniform float uAmp;
    uniform float uTime;
    uniform float uNoiseFrequency;
    uniform float uNoiseAmplitude;
    uniform float uOpacity;
    uniform float uVisibleRibbons;
    uniform vec3 uColorCool;
    uniform vec3 uColorBase;
    uniform float uProtuberanceIntensity;

    // Группа поднимается вместе. Отдельные нити закручиваются вокруг
    // общей оси. На обоих концах изгиб затухает, а основания слегка
    // заглублены в сферу, чтобы полигональный край не оставлял просветов.
    vec3 arcPoint(float phase, float age) {
      vec3 chord = aFootB - aFootA;
      float span = length(chord);
      vec3 axis = chord / max(span, 1e-6);
      float arch = sin(PI * phase);
      float s = mix(phase, 0.5 - 0.5 * cos(PI * phase), 0.68);
      vec3 normal = normalize(mix(aFootA, aFootB, s));
      vec3 side = cross(normal, axis);
      float strand = aRibbonRandom.z;
      float angle = aRibbonRandom.x * PI2 + uTime * 2.8;
      float turn = phase * uNoiseFrequency;
      float lean = 0.93 * sin(angle + turn) + 0.37 * sin(2.9 * turn - angle);
      float twist = sin(3.1 * turn + 2.0 * angle + 5.7 * strand);
      float ripple = sin(6.7 * turn - 4.1 * angle + 11.0 * strand);
      float wave = 0.74 * sin(2.1 * turn + angle) + 0.39 * twist + 0.12 * ripple;
      float height = span * uAmp * (0.30 + 0.92 * age) * (0.50 + 1.21 * aRibbonRandom.y);
      height *= 0.81 + 0.37 * strand + uNoiseAmplitude * wave;
      vec3 bend = side * (lean + 0.50 * twist - 0.17 * ripple) + axis * (1.1 * cos(angle) - 0.54 * wave);
      return normal * 0.9997 + arch * height * (normal + uNoiseAmplitude * bend);
    }

    void main() {
      // Общая высота центра для всех лент. В плотном воздухе не строим
      // дугу и касательную для десятков тысяч невидимых вершин.
      float detail = stellarDetail(normalize(modelViewMatrix[3].xyz));
      if (detail <= 0.0) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        return;
      }
      vSide = aRibbon.y;
      float phase = aRibbon.x;
      float age = fract(uTime * (0.19 + 0.66 * aRibbonRandom.y) + aRibbonRandom.x);
      float pulse = sin(PI * age);
      vec3 arc = arcPoint(phase, age);
      vec3 arcAhead = arcPoint(phase + 0.004, age);

      // Перенос в modelViewMatrix учтён на CPU. Касательную короткой
      // петли преобразуем как направление, отдельно от положения звезды.
      vec3 pV = (modelViewMatrix * vec4(arc, 1.0)).xyz;
      vec3 tangentV = mat3(modelViewMatrix) * (arcAhead - arc);
      vec3 viewV = normalize(pV);
      vec3 lateral = cross(viewV, tangentV);
      vec3 ribbonSideV = lateral * inversesqrt(max(dot(lateral, lateral), 1e-14));
      float starRadiusV = length((modelViewMatrix * vec4(aFootA, 0.0)).xyz);

      float strand = aRibbonRandom.z;
      float flow = phase * (17.0 + 13.0 * strand) - 32.0 * uTime + 11.0 * strand;
      float knots = sin(flow) + 0.58 * sin(1.86 * flow + 4.0 * aRibbonRandom.x);
      float body = sin(PI * phase);
      float haze = smoothstep(0.52, 0.96, strand);
      float breadth = (0.86 + 0.80 * body) * (0.9 + 3.9 * haze);
      breadth *= 1.0 + 1.5 * uNoiseAmplitude * knots;
      float width = uWidthFraction * aRibbon.y * breadth * starRadiusV;
      pV += ribbonSideV * width;

      // Расстояние от луча до центра в радиусах звезды. За краем диска
      // видна эмиссия, на его ярком фоне — слабые поглощающие волокна.
      float impact = length(cross(modelViewMatrix[3].xyz, viewV)) / starRadiusV;
      float sky = smoothstep(0.984, 1.003, impact);
      float energy = max(0.038, 0.65 + 4.8 * uNoiseAmplitude * knots) * (1.58 - 0.91 * body);
      float projectedSlope = dot(lateral, lateral) / max(dot(tangentV, tangentV), 1e-14);
      energy *= mix(1.0, 0.085, haze) * smoothstep(0.001, 0.080, projectedSlope);
      vOpacity = uOpacity * pulse * pulse * energy * mix(0.19, 1.0, sky);
      vOpacity *= clamp(uVisibleRibbons - aRibbonOrder, 0.0, 1.0);
      vOpacity *= detail * detail;
      vec3 plasma = mix(uColorCool, uColorBase, aRibbonRandom.z);
      plasma *= vec3(1.0, 0.16, 0.045);
      vColor = plasma * uProtuberanceIntensity * mix(0.11, 1.0, sky);

      gl_Position = projectionMatrix * apparentPosition(vec4(pV, 1.0));

      ${ShaderChunk['logdepthbuf_vertex']}
    }
  `,
  fragmentShader: `
    precision highp float;

    ${ShaderChunk['logdepthbuf_pars_fragment']}

    varying float vSide;
    centroid varying float vOpacity;
    centroid varying vec3 vColor;

    uniform float uAlphaBlended;

    void main() {
      // Для тонких нитей учитываем ширину пикселя поперёк полосы.
      float width = max(1.0, 0.85 * length(vec2(dFdx(vSide), dFdy(vSide))));
      float alpha = 1.0 - smoothstep(0.0, width, abs(vSide));
      alpha *= alpha;
      alpha *= vOpacity;

      ${ShaderChunk['logdepthbuf_fragment']}

      gl_FragColor = vec4(vColor * alpha, alpha * uAlphaBlended);
    }
  `
}
