import { describe, it, expect } from 'vitest'
import { Categories, RenderingObjects } from '@storage/database'
import { AllowedCategories } from '@/core/models/types'
import { OBSERVED_TYPES } from '@/core/services/SceneObserver'
import { renderingDataTemplates } from '@/ui/editor/forms/dataTemplates'
import { config } from '@/core/framework/config'

describe('категория белого карлика', () => {
  it('заведена в таблице под id 9', () => {
    const category = Categories.find((c) => c.alias === 'whiteDwarf')

    expect(category).toBeDefined()
    expect(category!.id).toBe(9)
  })

  it('объявлена в AllowedCategories', () => {
    expect(Object.keys(AllowedCategories)).toContain('whiteDwarf')
  })

  it('попала в наблюдаемые типы', () => {
    // Тот же список фильтрует навигационный список в UI. Категория, показанная
    // в списке, но неизвестная наблюдателю, даёт мёртвую кнопку «лететь к» —
    // CameraToObjectTransition.handle() молча выходит, не найдя записи
    expect(OBSERVED_TYPES).toContain('whiteDwarf')
  })

  it('имеет заготовку renderingObject.data в редакторе', () => {
    const template = renderingDataTemplates.find((t) => t.value === 'whiteDwarf')

    expect(template).toBeDefined()
    // lightTint управляет отражением на спутнике. Цвет самой звезды по-прежнему определяется её температурой.
    expect(template!.data).toEqual({ exposureBias: 1, lightTint: 0, atmosphere: 'hydrogen' })
  })

  it('в каталоге у WD 0806−661 гелиевая фотосфера, подсветка спутника сохранена', () => {
    const row = RenderingObjects.find(item => item.actorId === 167)
    expect(row?.data).toMatchObject({ lightTint: 1, atmosphere: 'helium' })
  })
})

describe('конфиг белого карлика', () => {
  it('гистерезис LOD тот же, что у звезды и коричневого карлика', () => {
    expect(config('whiteDwarf.lodHysteresis')).toBe(0.05)
  })

  it('дефолты соседних типов не сдвинуты', () => {
    expect(config('star.lodHysteresis')).toBe(0.05)
    expect(config('brownDwarf.lodHysteresis')).toBe(0.05)
  })
})
