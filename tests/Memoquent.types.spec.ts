import { describe, it, expect, expectTypeOf } from 'vitest'
import { KeyedModel, Model, type ModelLike } from '@/core/framework/Memoquent/Model'
import { ModelCollection } from '@/core/framework/Memoquent/ModelCollection'
import { Collection } from '@/core/framework/support/Collection'
import { RelationKeys } from '@/core/framework/Memoquent/QueryBuilder'

interface IThing {
  id: number
  label: string
  weight: number
}

const THINGS: IThing[] = [
  { id: 2, label: 'b', weight: 20 },
  { id: 1, label: 'a', weight: 10 }
]

interface IPart {
  id: number
  thingId: number
  name: string
}

const PARTS: IPart[] = [
  { id: 1, thingId: 2, name: 'bolt' },
  { id: 2, thingId: 2, name: 'nut' }
]

class Part extends Model<IPart> {
  protected table: string = 'parts'

  public override source(): IPart[] {
    return PARTS
  }
}

class Thing extends Model<IThing> {
  protected table: string = 'things'

  public override source(): IThing[] {
    return THINGS
  }

  /**
   * Связь-коллекция нужна фикстуре не для красоты: без нее
   * RelationKeys<Thing> вырождается в never, и негативные проверки
   * whereHas проходили бы просто потому, что параметр никакой строки не
   * принимает — регресс нижней границы (ModelCollection<never>) остался бы
   * незамеченным.
   */
  public get parts(): ModelCollection<Part> {
    return this.hasMany(Part, { foreignKey: 'thingId' })
  }
}

/**
 * Отдельная фикстура под негативную проверку внешнего ключа. Добавить
 * typoParts в Thing нельзя: RelationKeys<Thing> перестал бы равняться
 * 'parts', и проверка нижней границы в whereHas потеряла бы смысл.
 */
class ThingWithRelations extends Model<IThing> {
  protected table: string = 'things'

  public override source(): IThing[] {
    return THINGS
  }

  public get parts(): ModelCollection<Part> {
    return this.hasMany(Part, { foreignKey: 'thingId' })
  }

  public get firstPart(): Part | null {
    return this.hasOne(Part, { foreignKey: 'thingId' })
  }

  public get typoParts(): ModelCollection<Part> {
    // @ts-expect-error — 'thingID' отсутствует в IPart
    return this.hasMany(Part, { foreignKey: 'thingID' })
  }
}

describe('ModelCollection — типизация ключей', () => {
  it('pluck выводит тип значения атрибута', () => {
    const collection = new ModelCollection(THINGS.map((t) => new Thing(t)))

    expectTypeOf(collection.pluck('id')).toEqualTypeOf<(number | undefined)[]>()
    expectTypeOf(collection.pluck('label')).toEqualTypeOf<(string | undefined)[]>()

    expect(collection.pluck('id')).toEqual([2, 1])
  })

  it('несуществующий ключ не компилируется', () => {
    const collection = new ModelCollection(THINGS.map((t) => new Thing(t)))

    // @ts-expect-error — 'nope' отсутствует в IThing
    collection.pluck('nope')
    // @ts-expect-error — 'nope' отсутствует в IThing
    collection.sortBy('nope')

    expect(collection.count()).toBe(2)
  })

  it('sortBy принимает ключ атрибута и сохраняет тип коллекции', () => {
    const collection = new ModelCollection(THINGS.map((t) => new Thing(t)))
    const sorted = collection.sortBy('id')

    expectTypeOf(sorted).toEqualTypeOf<ModelCollection<Thing>>()
    expect(sorted.pluck('id')).toEqual([1, 2])
  })

  it('sum/avg принимают только числовые ключи', () => {
    const collection = new ModelCollection(THINGS.map((t) => new Thing(t)))

    expect(collection.sum('weight')).toBe(30)
    // @ts-expect-error — 'label' не числовое поле
    collection.sum('label')
  })
})

describe('QueryBuilder — типизация связей и полей', () => {
  it('whereHas принимает только реальные связи', () => {
    // Позитивная проверка обязательна: она ловит регресс нижней границы в
    // RelationKeys. С ModelCollection<never> вместо ModelCollection<ModelLike>
    // ключ 'parts' выпадает из типа, RelationKeys<Thing> становится never, и
    // одни только @ts-expect-error ниже остались бы зелеными.
    expectTypeOf<RelationKeys<Thing>>().toEqualTypeOf<'parts'>()

    // @ts-expect-error — 'label' это атрибут, а не связь
    Thing.query().whereHas('label')
    // @ts-expect-error — 'nope' не существует
    Thing.query().whereHas('nope')

    // связь резолвится и в рантайме: детали есть только у Thing #2
    expect(Thing.query().whereHas('parts').get().pluck('id')).toEqual([2])
    expect(Thing.query().whereDoesntHave('parts').get().pluck('id')).toEqual([1])
    expect(Thing.query().count()).toBe(2)
  })

  it('фильтр whereHas знает поля модели из коллекции', () => {
    const query = Thing.query().whereHas('parts', parts => {
      expectTypeOf(parts).toEqualTypeOf<ModelCollection<Part>>()
      // @ts-expect-error — поле родительской модели отсутствует в IPart
      parts.pluck('weight')
      return parts.where('name', 'nut')
    })
    expect(query.pluck('id')).toEqual([2])
  })

  it('фильтр whereDoesntHave получает коллекцию и для связи с одной моделью или null', () => {
    const query = ThingWithRelations.query().whereDoesntHave('firstPart', parts => {
      expectTypeOf(parts).toEqualTypeOf<ModelCollection<Part>>()
      // @ts-expect-error — поле thingId числовое
      parts.where('thingId', '2')
      return parts.where('name', 'bolt')
    })
    expect(query.pluck('id')).toEqual([1])
  })

  it('whereIn проверяет тип значений по полю', () => {
    // @ts-expect-error — id это number, строки недопустимы
    Thing.query().whereIn('id', ['1'])

    expect(Thing.query().whereIn('id', [1]).count()).toBe(1)
  })

  it('pluck на билдере выводит тип поля', () => {
    expectTypeOf(Thing.query().pluck('weight')).toEqualTypeOf<(number | undefined)[]>()
  })
})

describe('Model — типизация внешних ключей и аксессоров', () => {
  it('сохраняет типы ключа и отсутствующего значения частичной записи', () => {
    const thing = new Thing({ id: 2 })

    expectTypeOf(thing.getKeyName()).toEqualTypeOf<keyof IThing>()
    expectTypeOf(thing.getKey()).toEqualTypeOf<IThing[keyof IThing] | undefined>()
    expectTypeOf(thing).toExtend<ModelLike>()
    expect(thing.getKey()).toBe(2)
    expect(new Thing().getKey()).toBeUndefined()
  })

  it('сохраняет undefined для необязательного ключа без расширения до unknown', () => {
    interface OptionalRow {
      id?: number
      weight: number
    }
    class OptionalKey extends Model<OptionalRow> {
      protected table = 'optional'
    }

    const row = new OptionalKey({ weight: 5 })
    expectTypeOf(row.getKey()).toEqualTypeOf<number | undefined>()
    expect(row.getKey()).toBeUndefined()
    expect(row.fill({ id: 0 }).getKey()).toBe(0)
  })

  it('поддерживает пользовательский ключ в данных без id', () => {
    interface SlugRow {
      slug: string
    }
    class SlugKey extends KeyedModel<SlugRow> {
      protected table = 'slugs'
      protected override primaryKey: keyof SlugRow = 'slug'
    }

    const row = new SlugKey({ slug: '' })
    expectTypeOf(row.getKey()).toEqualTypeOf<string | undefined>()
    expect(row.getKeyName()).toBe('slug')
    expect(row.getKey()).toBe('')
    expect(new ModelCollection([row]).find('')).toBe(row)
    expect(row.clone().getKeyName()).toBe('slug')
    expect(new SlugKey().getKey()).toBeUndefined()
  })

  it('требует явного первичного ключа у модели без поля id', () => {
    // @ts-expect-error у записи без id нельзя оставлять ключ по умолчанию
    type InvalidDefault = Model<{ slug: string }>
    expectTypeOf<InvalidDefault>().toBeObject()
    // @ts-expect-error у object нет известного ключа id
    type Erased = Model<object>
    // @ts-expect-error пустая форма записи также не гарантирует имя ключа
    type Empty = Model<Record<never, never>>
    expectTypeOf<Erased>().toBeObject()
    expectTypeOf<Empty>().toBeObject()
    // @ts-expect-error у конкретной модели должен быть задан primaryKey
    class MissingKey extends KeyedModel<{ slug: string }> {
      protected table = 'slugs'
    }
    expectTypeOf<MissingKey>().toBeObject()
  })

  it('поддерживает ключ другого атрибута в унаследованной модели', () => {
    class LabelThing extends Thing {
      protected override primaryKey: keyof IThing = 'label'
    }

    const thing = new LabelThing({ id: 2, label: 'b' })
    expectTypeOf(thing.getKey()).toEqualTypeOf<IThing[keyof IThing] | undefined>()
    expect(thing.getKeyName()).toBe('label')
    expect(thing.getKey()).toBe('b')
    expect(LabelThing.find('a')?.getKey()).toBe('a')
    expect(LabelThing.query().where({ label: 'b' }).first()?.getKey()).toBe('b')
    const collection = new ModelCollection([thing])
    expect(collection.pluck('label')).toEqual(['b'])
    expect(collection.find('b')).toBe(thing)
    expect(collection.find(2)).toBeUndefined()
    expect(thing.is(new LabelThing({ label: 'b' }))).toBe(true)
    expect(thing.is(new Thing({ id: 2 }))).toBe(false)
  })

  it('отвергает отсутствующее имя первичного ключа', () => {
    class InvalidKey extends Thing {
      // @ts-expect-error primaryKey must name an attribute of IThing
      protected override primaryKey = 'missing' as const
    }

    expect(new InvalidKey().getKey()).toBeUndefined()
  })

  it('hasMany требует ключ связанной модели', () => {
    // детали в PARTS привязаны к thingId: 2, поэтому фикстура берет Thing #2
    const thing = new ThingWithRelations({ id: 2, label: 'b', weight: 20 })

    expect(thing.parts.count()).toBe(2)
  })

  it('toJSON возвращает частичную форму данных', () => {
    const thing = new ThingWithRelations({ id: 1, label: 'a', weight: 10 })

    expectTypeOf(thing.toJSON()).toEqualTypeOf<Partial<IThing>>()
  })
})

describe('Collection — типизация над плоским объектом', () => {
  it('ключи выводятся из T, когда TShape не задан', () => {
    const collection = new Collection<IThing>(THINGS)

    expectTypeOf(collection.pluck('label')).toEqualTypeOf<(string | undefined)[]>()
    // @ts-expect-error — 'nope' отсутствует в IThing
    collection.pluck('nope')

    expect(collection.pluck('label')).toEqual(['b', 'a'])
  })
})
