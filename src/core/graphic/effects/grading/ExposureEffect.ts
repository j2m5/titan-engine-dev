import { BlendFunction, Effect } from 'postprocessing'
import { Uniform, Vector3 } from 'three'
import { REFERENCE_TEMPERATURE_K, exposureGain, whiteBalanceGain } from './whiteBalance'

/**
 * Экспозиция и баланс белого — свойства съёмки, поэтому применяются в линейном
 * свете, ДО кривой тонмаппинга.
 *
 * Общий множитель рассчитан на CPU в `whiteBalance.ts`. Дополнительная
 * поправка зависит только от яркости пикселя. При повороте камеры яркий
 * источник в кадре не меняет экспозицию остального неба.
 */
const fragmentShader = /* glsl */ `
  uniform vec3 gain;
  uniform float midtoneExposure;
  uniform float highlightExposure;

  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    vec3 color = inputColor.rgb * gain;
    float y = dot(color, vec3(0.2126, 0.7152, 0.0722));
    // У тёмного неба нет поправки. В светах переход растянут на три стопа
    // (0.5…4), чтобы при сжатии на 1.51 стопа яркость всё время росла.
    float midtones = midtoneExposure * smoothstep(0.02, 0.08, y);
    float highlights = smoothstep(-1.0, 2.0, log2(max(y, 0.5)));
    float stops = mix(midtones, highlightExposure, highlights);
    outputColor = vec4(color * exp2(stops), inputColor.a);
  }
`

export interface ExposureEffectOptions {
  /** Сдвиг экспозиции в стопах */
  exposure?: number
  midtoneExposure?: number
  highlightExposure?: number
  /** Температура опорного света в Кельвинах */
  temperature?: number
  /** Зелёный–пурпурный, −1…1 */
  tint?: number
}

const exposureEffectOptionsDefaults = {
  exposure: 0,
  midtoneExposure: 0,
  highlightExposure: 0,
  temperature: REFERENCE_TEMPERATURE_K,
  tint: 0
} satisfies ExposureEffectOptions

export class ExposureEffect extends Effect {
  private readonly gainUniform: Uniform<Vector3>

  private _exposure: number
  private _temperature: number
  private _tint: number

  public constructor(options?: ExposureEffectOptions) {
    const { exposure, midtoneExposure, highlightExposure, temperature, tint } = {
      ...exposureEffectOptionsDefaults,
      ...options
    }

    super('ExposureEffect', fragmentShader, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, Uniform>([
        ['gain', new Uniform(new Vector3(1, 1, 1))],
        ['midtoneExposure', new Uniform(midtoneExposure)],
        ['highlightExposure', new Uniform(highlightExposure)]
      ])
    })

    this.gainUniform = this.uniforms.get('gain') as Uniform<Vector3>
    this._exposure = exposure
    this._temperature = temperature
    this._tint = tint

    this.updateGain()
  }

  private updateGain(): void {
    this.gainUniform.value
      .copy(whiteBalanceGain(this._temperature, this._tint))
      .multiplyScalar(exposureGain(this._exposure))
  }

  public get exposure(): number {
    return this._exposure
  }

  public set exposure(value: number) {
    this._exposure = value
    this.updateGain()
  }

  public get temperature(): number {
    return this._temperature
  }

  public set temperature(value: number) {
    this._temperature = value
    this.updateGain()
  }

  public get tint(): number {
    return this._tint
  }

  public set tint(value: number) {
    this._tint = value
    this.updateGain()
  }
}
