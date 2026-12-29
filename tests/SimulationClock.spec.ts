import { describe, it, expect, vi } from 'vitest'
import { SimulationClock } from '@/core/time/SimulationClock'
import { DAY } from '@/core/constants'
import { getDateFromJD, getJD } from '@/core/helpers/jd'

const start = getJD(new Date('2026-12-29T00:00:00Z'))

describe('SimulationClock', () => {
  it.each([30, 60, 144, 240])('сохраняет точность за час при %i кадрах в секунду', fps => {
    const clock = new SimulationClock(start)
    for (let frame = 0; frame < 3600 * fps; frame++) clock.advance(1 / fps)

    const elapsedSeconds = (clock.epoch - start) * DAY
    expect(Math.abs(elapsedSeconds - 3600)).toBeLessThan(0.00005)
  })

  it('сохраняет доли шага при смене скорости и не сдвигает время на паузе', () => {
    const clock = new SimulationClock(start)
    // У современной юлианской даты шаг между соседними числами около 40 мкс.
    clock.advance(0.000015)
    expect(clock.epoch).toBe(start)
    clock.setSpeedOfTime(0)
    const changed = vi.fn()
    clock.subscribe('change', changed)
    clock.advance(3600)
    expect(clock.epoch).toBe(start)
    expect(changed).toHaveBeenCalledOnce()

    clock.setSpeedOfTime(5)
    clock.advance(0.000003)
    expect(clock.epoch).toBe(start + 0.000030 / DAY)
  })

  it('сбрасывает накопленную долю шага при явном переводе часов', () => {
    const clock = new SimulationClock(start)
    clock.advance(0.000015)
    clock.setEpoch(start + 1)
    clock.advance(0.000015)
    expect(clock.epoch).toBe(start + 1)
    clock.advance(0.000015)
    expect(clock.epoch).toBe(start + 1 + 0.000030 / DAY)
  })

  it('продвигает epoch на (delta * speedOfTime) / DAY', () => {
    const clock = new SimulationClock(1000)
    clock.setSpeedOfTime(2)
    clock.advance(DAY) // delta = DAY → (DAY * 2) / DAY = 2
    expect(clock.epoch).toBeCloseTo(1002)
  })

  it('emit "change" при advance', () => {
    const clock = new SimulationClock(0)
    const cb = vi.fn()
    clock.subscribe('change', cb)
    clock.advance(1)
    expect(cb).toHaveBeenCalledTimes(1)
  })

  it('setSpeedOfTime меняет скорость и эмитит change', () => {
    const clock = new SimulationClock(0)
    const cb = vi.fn()
    clock.subscribe('change', cb)
    clock.setSpeedOfTime(10)
    expect(clock.speedOfTime).toBe(10)
    expect(cb).toHaveBeenCalledTimes(1)
  })

  it('setEpoch задаёт эпоху и эмитит change', () => {
    const clock = new SimulationClock(0)
    const cb = vi.fn()
    clock.subscribe('change', cb)
    clock.setEpoch(555)
    expect(clock.epoch).toBe(555)
    expect(cb).toHaveBeenCalledTimes(1)
  })
})

describe('календарное время', () => {
  it.each(['1969-12-31T23:59:30.000Z', '2026-12-29T00:00:00.000Z', '2028-02-29T23:59:30.999Z'])(
    'восстанавливает миллисекунды на минутном отрезке от %s',
    iso => {
      const startMs = Date.parse(iso)
      for (let second = 0; second < 60; second++) {
        const date = new Date(startMs + second * 1000)
        expect(getDateFromJD(getJD(date)).getTime()).toBe(date.getTime())
      }
    }
  )
})
