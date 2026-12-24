import { Pass, ShaderPass } from 'postprocessing'
import {
  HalfFloatType,
  NoBlending,
  ShaderMaterial,
  Uniform,
  Vector2,
  WebGLRenderTarget,
  type Texture,
  type WebGLRenderer
} from 'three'

// Радиус в долях высоты кадра. Сетка и ядро не зависят от DPR.
const ROWS = 144
const SIGMA = 0.061 * ROWS

// Линейная фильтрация объединяет два соседних отсчёта с их точными весами.
// Храним одну половину симметричного ядра. Центральный вес равен единице.
const taps: Vector2[] = []
const weight = (x: number): number => Math.exp(-0.5 * (x / SIGMA) ** 2)
for (let i = 1; i <= Math.ceil(3 * SIGMA); i += 2) {
  const pair = weight(i) + weight(i + 1)
  taps.push(new Vector2(i + weight(i + 1) / pair, pair))
}
const totalWeight = taps.reduce((sum, tap) => sum + 2 * tap.y, 1)

const vertexShader = /* glsl */ `
  out vec2 vUv;

  void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

const gatherShader = /* glsl */ `
  #include <common>
  uniform sampler2D inputBuffer;
  uniform sampler2D prefiltered;
  uniform vec2 pitch;
  in vec2 vUv;

  void main() {
    vec4 sum = vec4(0.0);
    for (int i = -1; i <= 1; ++i) {
      for (int j = -1; j <= 1; ++j) {
        vec2 uv = vUv + vec2(i, j) * pitch / 3.0;
        // RGB — видимые HDR-источники после порога и предразмытия бликов.
        // Один яркий тексель каталога не должен засвечивать соседние звёзды.
        vec3 light = texture(prefiltered, uv).rgb;
        float y = luminance(light);
        sum.rgb += light * smoothstep(0.12, 0.6, y) * min(1.0, 16.0 / max(y, 0.001));

        // Альфа — уровень фона для защиты протяжённых деталей при сведении.
        // Пик звезды не должен целиком определять фон своей ячейки.
        sum.a += clamp(luminance(texture(inputBuffer, uv).rgb), 0.0, 0.135);
      }
    }
    gl_FragColor = sum / 9.0;
  }
`

const blurShader = /* glsl */ `
  uniform sampler2D inputBuffer;
  uniform vec2 axis;
  uniform vec2 taps[TAP_COUNT];
  uniform float totalWeight;
  in vec2 vUv;

  void main() {
    vec2 size = vec2(textureSize(inputBuffer, 0));
    vec2 stepUv = axis / size;
    // За кадром нет видимого источника. У пары на самой границе оставляем
    // долю ближнего текселя, иначе ClampToEdge растянет свет по краю.
    float low = dot(vUv * size, axis) + 0.5;
    float high = dot((1.0 - vUv) * size, axis) + 0.5;
    vec3 sum = texture(inputBuffer, vUv).rgb;
    for (int i = 0; i < TAP_COUNT; ++i) {
      vec2 offset = stepUv * taps[i].x;
      vec2 coverage = clamp(vec2(low, high) - taps[i].x, 0.0, 1.0);
      sum += taps[i].y * (
        coverage.x * texture(inputBuffer, vUv - offset).rgb +
        coverage.y * texture(inputBuffer, vUv + offset).rgb
      );
    }
    gl_FragColor = vec4(sum / totalWeight, 1.0);
  }
`

function target(name: string): WebGLRenderTarget {
  const result = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false })
  result.texture.name = 'LocalGlare.' + name
  return result
}

const settings = { vertexShader, blending: NoBlending, depthTest: false, depthWrite: false, toneMapped: false } as const

/** Внутренние буферы LensFlareEffect. Pass.dispose освобождает таргеты и оба ShaderPass. */
export class LocalGlarePass extends Pass {
  readonly core = target('Core')
  readonly scatter = target('Scatter')
  private readonly horizontal = target('Horizontal')
  private readonly pitch = new Vector2(1, 1)
  private readonly axis = new Vector2()
  private readonly gather: ShaderPass
  private readonly blur: ShaderPass

  constructor(prefiltered: Texture) {
    super('LocalGlarePass')
    this.needsSwap = false
    this.gather = new ShaderPass(new ShaderMaterial({
      ...settings,
      name: 'LocalGlareGather',
      fragmentShader: gatherShader,
      uniforms: {
        inputBuffer: new Uniform(null),
        prefiltered: new Uniform(prefiltered),
        pitch: new Uniform(this.pitch)
      }
    }))
    this.blur = new ShaderPass(new ShaderMaterial({
      ...settings,
      name: 'LocalGlareBlur',
      fragmentShader: blurShader,
      defines: { TAP_COUNT: taps.length },
      uniforms: {
        inputBuffer: new Uniform(null),
        axis: new Uniform(this.axis),
        taps: new Uniform(taps),
        totalWeight: new Uniform(totalWeight)
      }
    }))
  }

  override setSize(width: number, height: number): void {
    // При сворачивании окна на один кадр возможна высота 0 или 1.
    const cols = width > 0 && height > 0 ? Math.max(1, Math.min(2048, Math.round(ROWS * width / height))) : 1
    this.pitch.set(1 / cols, 1 / ROWS)
    this.core.setSize(cols, ROWS)
    this.horizontal.setSize(cols, ROWS)
    this.scatter.setSize(cols, ROWS)
  }

  override initialize(renderer: WebGLRenderer, alpha: boolean, frameBufferType: number): void {
    this.gather.initialize(renderer, alpha, frameBufferType)
    this.blur.initialize(renderer, alpha, frameBufferType)
  }

  override render(renderer: WebGLRenderer, inputBuffer: WebGLRenderTarget): void {
    this.gather.render(renderer, inputBuffer, this.core)
    this.axis.set(1, 0)
    this.blur.render(renderer, this.core, this.horizontal)
    this.axis.set(0, 1)
    this.blur.render(renderer, this.horizontal, this.scatter)
  }
}
