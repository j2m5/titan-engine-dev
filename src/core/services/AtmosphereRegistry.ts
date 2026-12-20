import type { Object3D } from 'three'
import type { BodyFigure } from '@/core/renderables/utils/bodyFigure'
import type { AtmosphereConfig } from '@/core/renderables/Atmosphere/AtmosphereConfig'
import type { EclipseUniformData } from '@/core/eclipse/eclipseUniforms'
import type { AtmosphereLUTs } from '@/core/renderables/Atmosphere/AtmosphereLUTGenerator'

/** Запись атмосферы для полноэкранного эффекта. LUT принадлежат узлу. */
export interface AtmosphereEntry {
  actorId: number
  generation: number
  ready: boolean
  name: string
  /** Узел сцены: `matrixWorld` — центр оболочки (читается эффектом в момент рендера, без лага кадра) */
  object: Object3D
  /** Подогнанный конфиг — тот же, из которого считались LUT (см. terrainFloorAdjust) */
  config: AtmosphereConfig
  lut: AtmosphereLUTs
  /** actorId тела-хозяина оболочки (родитель актора атмосферы) — по нему EclipseSystem находит запись */
  bodyActorId?: number
  figure?: BodyFigure
  /** Затмение оболочки: центры тел и звезда — относительно центра тела, мировые оси, км (пишет EclipseSystem) */
  eclipse?: EclipseUniformData
}

/**
 * Реестр атмосфер сцены. Узел регистрируется при создании и снимается в
 * dispose(); эффект композера читает снимок каждый кадр.
 */
export class AtmosphereRegistry {
  private readonly byActor = new Map<number, AtmosphereEntry>()
  private generation = 0

  public register(entry: AtmosphereEntry): void {
    entry.generation = ++this.generation
    this.byActor.set(entry.actorId, entry)
  }

  public markPending(actorId: number): void {
    this.publish(actorId, false)
  }

  public markReady(actorId: number): void {
    this.publish(actorId, true)
  }

  private publish(actorId: number, ready: boolean): void {
    const entry = this.byActor.get(actorId)
    if (!entry) return
    entry.ready = ready
    entry.generation = ++this.generation
  }

  public unregister(actorId: number): void {
    this.byActor.delete(actorId)
  }

  /** Точечный доступ по actorId атмосферы — материалы тел читают свою запись каждый видимый кадр. */
  public get(actorId: number): AtmosphereEntry | undefined {
    return this.byActor.get(actorId)
  }

  public entries(): readonly AtmosphereEntry[] {
    return Array.from(this.byActor.values())
  }

  public get size(): number {
    return this.byActor.size
  }
}
