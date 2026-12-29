import type { Actor } from '@/core/models/Actor'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { readRenderingData } from '@/core/helpers/renderingData'
import {
  type BlackHoleRadiusOptions,
  resolveBlackHoleRadii,
  schwarzschildRadiusKm,
  SIMULATION_DISK_MARGIN
} from './blackHoleRadii'

/**
 * Параметры рендеринга чёрной дыры (слой renderingObject.data)
 * Все поля опциональны: минимальная дыра в базе — physicalObject (mass, temperature) + data: {}
 * Радиусы — в километрах, как у остальных объектов проекта
 */
export interface IBlackHoleRenderingObject extends BlackHoleRadiusOptions {
  /** Базовый HDR-множитель эмиссии вблизи диска. По умолчанию 6 */
  diskIntensity?: number
  /** Предельное усиление эмиссии вдали от диска; 1 — без усиления. По умолчанию 48 */
  diskFarGain?: number
  /** Масштаб турбулентности диска. По умолчанию 1 */
  diskNoiseScale?: number
  /** Зерно шума диска, даёт разнообразие между дырами. По умолчанию id актора */
  diskNoiseSeed?: number
  /** Сила доплеровской асимметрии, 0..1. По умолчанию 0.6 («как в Interstellar») */
  dopplerStrength?: number
  /** Художественный буст яркости фотонного кольца. По умолчанию 1 */
  photonRingIntensity?: number
}

/** Допустимое относительное расхождение хранимого radius и вычисленного rs */
const STORED_RADIUS_TOLERANCE: number = 0.01

/**
 * Резолвер параметров чёрной дыры — единственный источник правды
 * для uniforms материала и LOD-логики (спецификация §3)
 *
 * Цепочка вывода: mass → rs → rsVisual → радиусы диска и зоны симуляции,
 * каждое звено опционально переопределяется в renderingObject.data
 *
 * Соглашение по единицам:
 *  - поля без суффикса — километры (как в базе данных)
 *  - *Units — единицы Three.js (через toThreeJSUnits)
 *  - *Rs — безразмерные, в единицах rsVisual = 1 (система координат шейдера)
 */
class BlackHoleParameters {
  public readonly model: Actor

  /** Честный радиус Шварцшильда rs = 2GM/c², км. Выводится из массы, не переопределяется */
  public readonly schwarzschildRadius: number
  /** Художественный множитель размера */
  public readonly visualScale: number
  /** Визуальный радиус горизонта rsVisual = rs · visualScale, км. База всех вычислений */
  public readonly rsVisual: number
  /** Радиус тени (чёрного круга) √27/2 · rsVisual, км */
  public readonly shadowRadius: number

  /** Температура диска на внутреннем крае, К. 0 — диска нет */
  public readonly temperature: number
  /** Признак наличия аккреционного диска (temperature > 0) */
  public readonly hasDisk: boolean

  /** Внутренний радиус диска, км (с учётом переопределения и клампа) */
  public readonly diskInnerRadius: number
  /** Внешний радиус диска, км */
  public readonly diskOuterRadius: number
  /** Радиус зоны симуляции, км */
  public readonly simulationRadius: number

  /** Наклон плоскости диска (axialTilt физического слоя), градусы */
  public readonly axialTilt: number
  /** Базовый период вращения диска на внутреннем крае (rotationPeriod физического слоя) */
  public readonly rotationPeriod: number

  public readonly diskIntensity: number
  public readonly diskFarGain: number
  public readonly diskNoiseScale: number
  public readonly diskNoiseSeed: number
  public readonly dopplerStrength: number
  public readonly photonRingIntensity: number

  public constructor(model: Actor) {
    this.model = model

    const physical = model.physicalObject
    if (!physical) {
      throw new Error(`[BlackHoleParameters] У актора "${model.getAttribute('name', '?')}" отсутствует physicalObject`)
    }

    // `IRenderingObject.data` — это `Record<string, unknown>`: схема БД не различает конфиги
    // по категориям, поэтому форма утверждается локально, где категория известна.
    // В отличие от кольца и атмосферы, отсутствие строки здесь — не баг данных: минимальная
    // дыра (Sgr A*) описана одним physicalObject, и `{}` — живая ветвь, а не заглушка
    const data: IBlackHoleRenderingObject = readRenderingData<IBlackHoleRenderingObject>(model) ?? {}

    const mass: number = physical.getAttribute('mass')!
    const radii = resolveBlackHoleRadii(mass, data, message => this.warn(message))
    this.schwarzschildRadius = radii.schwarzschildRadius
    this.visualScale = radii.visualScale
    this.rsVisual = radii.rsVisual
    this.shadowRadius = radii.shadowRadius
    this.diskInnerRadius = radii.diskInnerRadius
    this.diskOuterRadius = radii.diskOuterRadius
    this.simulationRadius = radii.simulationRadius

    this.temperature = physical.getAttribute('temperature', 0)
    this.hasDisk = this.temperature > 0

    this.axialTilt = physical.getAttribute('axialTilt', 0)
    this.rotationPeriod = physical.getAttribute('rotationPeriod', 1)

    if (this.hasDisk && this.simulationRadius < SIMULATION_DISK_MARGIN * this.diskOuterRadius) {
      this.warn(
        `simulationRadius ${this.simulationRadius} км не вмещает диск с запасом ` +
          `(рекомендуется ≥ ${SIMULATION_DISK_MARGIN * this.diskOuterRadius} км): внешний край диска ` +
          `будет обрезаться на скользящих ракурсах`
      )
    }

    const storedRadius: number = physical.getAttribute('radius', 0)
    if (storedRadius > 0) {
      const deviation: number = Math.abs(storedRadius - this.schwarzschildRadius) / this.schwarzschildRadius
      if (deviation > STORED_RADIUS_TOLERANCE) {
        this.warn(
          `хранимый radius ${storedRadius} км расходится с вычисленным rs ` +
            `${this.schwarzschildRadius.toFixed(3)} км (инвариант спецификации §2.1)`
        )
      }
    }

    this.diskIntensity = data.diskIntensity ?? 6
    this.diskFarGain = data.diskFarGain ?? 48
    this.diskNoiseScale = data.diskNoiseScale ?? 1
    this.diskNoiseSeed = data.diskNoiseSeed ?? model.getAttribute('id', 0)
    this.dopplerStrength = data.dopplerStrength ?? 0.6
    this.photonRingIntensity = data.photonRingIntensity ?? 1
  }

  /** Радиус Шварцшильда rs = 2GM/c² в километрах из массы в килограммах */
  public static schwarzschildRadiusKm(massKg: number): number {
    return schwarzschildRadiusKm(massKg)
  }

  // ── Единицы Three.js (для геометрии и LOD) ─────────────────────

  /**
   * Радиус клик-таргета: видимый образ дыры (диск либо удвоенная тень),
   * а не вся зона симуляции — иначе клик по «пустому космосу» вокруг дыры
   * регистрируется как клик по объекту
   */
  public get clickRadiusUnits(): number {
    return toThreeJSUnits(this.hasDisk ? this.diskOuterRadius : 2 * this.shadowRadius)
  }

  public get rsVisualUnits(): number {
    return toThreeJSUnits(this.rsVisual)
  }

  public get shadowRadiusUnits(): number {
    return toThreeJSUnits(this.shadowRadius)
  }

  public get simulationRadiusUnits(): number {
    return toThreeJSUnits(this.simulationRadius)
  }

  // ── Единицы шейдера, rsVisual = 1 (точность float) ─────────────

  public get diskInnerRs(): number {
    return this.diskInnerRadius / this.rsVisual
  }

  public get diskOuterRs(): number {
    return this.diskOuterRadius / this.rsVisual
  }

  public get simulationRs(): number {
    return this.simulationRadius / this.rsVisual
  }

  private warn(message: string): void {
    console.warn(`[BlackHoleParameters] "${this.model.getAttribute('name', '?')}": ${message}`)
  }
}

export { BlackHoleParameters }
