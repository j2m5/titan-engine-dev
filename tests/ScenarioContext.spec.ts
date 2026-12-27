import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { ScenarioContext, scenarioContext } from '@/core/scenario/ScenarioContext'
import { ScenarioConfig, Scenarios } from '@/config/scenarios'
import { Actor } from '@/core/models/Actor'

const makeScenario = (rootId: number): ScenarioConfig => ({ rootId }) as ScenarioConfig

describe('ScenarioContext', () => {
  let context: ScenarioContext

  beforeEach(() => {
    context = new ScenarioContext()
  })

  it('по умолчанию пуст', () => {
    expect(context.current).toBeNull()
    expect(context.rootId).toBeUndefined()
  })

  it('set() сохраняет сценарий и отдает rootId', () => {
    context.set(makeScenario(42))

    expect(context.current?.rootId).toBe(42)
    expect(context.rootId).toBe(42)
  })

  it('эмитит change при смене сценария', () => {
    const listener = vi.fn()
    context.subscribe('change', listener)

    const scenario = makeScenario(7)
    context.set(scenario)

    expect(listener).toHaveBeenCalledOnce()
    expect(listener).toHaveBeenCalledWith(scenario)
  })

  it('не эмитит, если сценарий не изменился', () => {
    const scenario = makeScenario(1)
    context.set(scenario)

    const listener = vi.fn()
    context.subscribe('change', listener)
    context.set(scenario)

    expect(listener).not.toHaveBeenCalled()
  })

  it('set(null) сбрасывает контекст и оповещает', () => {
    context.set(makeScenario(5))

    const listener = vi.fn()
    context.subscribe('change', listener)
    context.set(null)

    expect(context.current).toBeNull()
    expect(listener).toHaveBeenCalledWith(null)
  })
})

describe('Actor + ScenarioScope (без UI)', () => {
  beforeEach(() => scenarioContext.set(null))
  afterEach(() => scenarioContext.set(null))

  it('без активного сценария скоуп не ограничивает выборку', () => {
    scenarioContext.set(null)
    expect(Actor.query().get().count()).toBe(Actor.query().withoutGlobalScopes().get().count())
  })

  it('повторное чтение запроса учитывает смену и сброс сценария', () => {
    const [first, second] = Scenarios
    const roots = [first.rootId, second.rootId]
    const query = Actor.query().whereIn('id', roots).orderBy('id')

    scenarioContext.set(first)
    expect(query.pluck('id')).toEqual([first.rootId])
    scenarioContext.set(second)
    expect(query.pluck('id')).toEqual([second.rootId])
    scenarioContext.set(null)
    expect(query.pluck('id')).toEqual([...roots].sort((a, b) => a - b))
  })
})
