import { EventEmitter } from '@/core/framework/EventEmitter'
import { DAY } from '@/core/constants'
import { getJD } from '@/core/helpers/jd'

/**
 * Владелец времени симуляции. Раньше epoch жил в timeStore (UI),
 * а Engine мутировал его каждый кадр — теперь тактом владеет ядро,
 * а стор лишь зеркалит значение для отображения.
 */
class SimulationClock extends EventEmitter<{ change: [] }> {
  private _epoch: number
  private _speedOfTime: number = 1
  private roundingErrorDays = 0

  public constructor(initialEpoch: number = getJD(new Date())) {
    super()
    this._epoch = initialEpoch
  }

  public get epoch(): number {
    return this._epoch
  }

  public get speedOfTime(): number {
    return this._speedOfTime
  }

  /** Продвигает эпоху на прошедшие секунды кадра с учётом скорости симуляции. */
  public advance(delta: number): void {
    const days = (delta * this._speedOfTime) / DAY
    if (days !== 0) {
      // Суммирование Кэхэна сохраняет доли шага, теряемые при сложении с большой юлианской датой.
      const step = days - this.roundingErrorDays
      const next = this._epoch + step
      this.roundingErrorDays = (next - this._epoch) - step
      this._epoch = next
    }
    this.emit('change')
  }

  public setEpoch(value: number): void {
    this._epoch = value
    this.roundingErrorDays = 0
    this.emit('change')
  }

  public setSpeedOfTime(value: number): void {
    this._speedOfTime = value
    this.emit('change')
  }
}

export { SimulationClock }
