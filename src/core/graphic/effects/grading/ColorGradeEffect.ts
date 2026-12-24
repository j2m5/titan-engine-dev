import { BlendFunction, Effect } from 'postprocessing'
import { SRGBColorSpace, Uniform, Vector3 } from 'three'

/**
 * Грейдинг после кривой тонмаппинга. Выход AgX — линейный display-referred
 * [0,1]: динамика сжата, но перцептивного кодирования нет. Все константы здесь
 * (опора 0.5, границы окон) заданы в ЭКРАННЫХ, sRGB-кодированных величинах,
 * поэтому эффект объявляет `inputColorSpace = SRGBColorSpace` — фреймворк сам
 * кодирует вход и раскодирует выход. Без объявления опора 0.5 попадала бы на
 * 188/255 экрана, а границы защиты теней сдвинулись бы к средним тонам.
 *
 * Экспозиция и баланс белого применяются до AgX (см. `ExposureEffect`).
 *
 * Собственная `gradeLuminance` вместо функции из пролога: веса должны быть
 * видны здесь же, их правка не должна зависеть от версии three.
 */
const fragmentShader = /* glsl */ `
  uniform float contrast;
  uniform float saturation;
  uniform vec3 shadowTint;
  uniform float shadowLift;
  uniform vec3 highlightTint;
  uniform float highlightGain;

  float gradeLuminance(const in vec3 color) {
    return dot(color, vec3(0.2126, 0.7152, 0.0722));
  }

  // S-кривая сохраняет чёрный, середину и белый. У 0.5 её наклон равен
  // contrast. Плавное включение от 0.015 бережёт слабые детали неба.
  vec3 gradeContrast(const in vec3 color) {
    float y = clamp(gradeLuminance(color), 0.0, 1.0);
    float strength = 2.0 * (clamp(contrast, 0.0, 1.5) - 1.0);
    float delta = strength * smoothstep(0.015, 0.22, y) * (2.0 * y - 1.0) * (1.0 - y);
    // Ограничиваем усиление по самому яркому каналу, сохраняя соотношение RGB.
    float peak = max(color.r, max(color.g, color.b));
    float headroom = max(0.0, 1.0 / max(peak, 0.0001) - 1.0);
    return color * (1.0 + min(delta, headroom));
  }

  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    vec3 color = gradeContrast(inputColor.rgb);
    color = mix(vec3(gradeLuminance(color)), color, saturation);

    // Подъём теней аддитивный: умножением тень к оттенку не увести — ноль
    // остаётся нулём независимо от множителя.
    // Окно 0…0.5 — нижняя половина ЭКРАННОЙ шкалы, 0…128/255
    float shadowWeight = 1.0 - smoothstep(0.0, 0.5, gradeLuminance(color));
    color += shadowTint * (shadowLift * shadowWeight);

    // Тонировка светов множительная: света уже яркие, добавлять им нечего.
    // Окно 0.5…1.0 стыкуется с окном теней, не перекрывая его: на 0.5 оба веса
    // нулевые. Перекрытие тянуло бы средние тона в два противоположных оттенка
    float highlightWeight = smoothstep(0.5, 1.0, gradeLuminance(color));
    color = mix(color, color * highlightTint, highlightGain * highlightWeight);

    outputColor = vec4(max(color, vec3(0.0)), inputColor.a);
  }
`

export interface ColorGradeEffectOptions {
  contrast?: number
  saturation?: number
  shadowTint?: readonly [number, number, number]
  shadowLift?: number
  highlightTint?: readonly [number, number, number]
  highlightGain?: number
}

const colorGradeEffectOptionsDefaults = {
  contrast: 1,
  saturation: 1,
  shadowTint: [0, 0, 0] as const,
  shadowLift: 0,
  highlightTint: [1, 1, 1] as const,
  highlightGain: 0
} satisfies ColorGradeEffectOptions

export class ColorGradeEffect extends Effect {
  public constructor(options?: ColorGradeEffectOptions) {
    const { contrast, saturation, shadowTint, shadowLift, highlightTint, highlightGain } = {
      ...colorGradeEffectOptionsDefaults,
      ...options
    }

    super('ColorGradeEffect', fragmentShader, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, Uniform>([
        ['contrast', new Uniform(contrast)],
        ['saturation', new Uniform(saturation)],
        ['shadowTint', new Uniform(new Vector3(shadowTint[0], shadowTint[1], shadowTint[2]))],
        ['shadowLift', new Uniform(shadowLift)],
        ['highlightTint', new Uniform(new Vector3(highlightTint[0], highlightTint[1], highlightTint[2]))],
        ['highlightGain', new Uniform(highlightGain)]
      ])
    })

    // Константы шейдера — в экранных величинах; см. докблок
    this.inputColorSpace = SRGBColorSpace
  }

  public get contrast(): number {
    return this.uniforms.get('contrast')!.value
  }

  public set contrast(value: number) {
    this.uniforms.get('contrast')!.value = value
  }

  public get saturation(): number {
    return this.uniforms.get('saturation')!.value
  }

  public set saturation(value: number) {
    this.uniforms.get('saturation')!.value = value
  }

  public get shadowTint(): Vector3 {
    return this.uniforms.get('shadowTint')!.value
  }

  public set shadowTint(value: Vector3 | readonly [number, number, number]) {
    const [x, y, z] = value instanceof Vector3 ? [value.x, value.y, value.z] : value

    this.shadowTint.set(x, y, z)
  }

  public get shadowLift(): number {
    return this.uniforms.get('shadowLift')!.value
  }

  public set shadowLift(value: number) {
    this.uniforms.get('shadowLift')!.value = value
  }

  public get highlightTint(): Vector3 {
    return this.uniforms.get('highlightTint')!.value
  }

  public set highlightTint(value: Vector3 | readonly [number, number, number]) {
    const [x, y, z] = value instanceof Vector3 ? [value.x, value.y, value.z] : value

    this.highlightTint.set(x, y, z)
  }

  public get highlightGain(): number {
    return this.uniforms.get('highlightGain')!.value
  }

  public set highlightGain(value: number) {
    this.uniforms.get('highlightGain')!.value = value
  }
}
