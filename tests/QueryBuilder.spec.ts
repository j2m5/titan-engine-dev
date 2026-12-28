import { describe, it, expect, afterAll } from 'vitest'
import { Model } from '@/core/framework/Memoquent/Model'
import { Scope } from '@/core/framework/Memoquent/Scope'
import { QueryBuilder } from '@/core/framework/Memoquent/QueryBuilder'

/**
 * Тестовая модель-фикстура. Memoquent читает данные через source(),
 * поэтому достаточно переопределить его статичным массивом —
 * никакой реальной БД для тестов QueryBuilder не нужно.
 */
interface UserData {
  id: number
  name: string
  role: 'admin' | 'editor' | 'viewer'
  age: number
  deletedAt: string | null
}

const USERS: UserData[] = [
  { id: 1, name: 'Alice', role: 'admin', age: 30, deletedAt: null },
  { id: 2, name: 'Bob', role: 'editor', age: 25, deletedAt: null },
  { id: 3, name: 'Carol', role: 'editor', age: 41, deletedAt: '2024-01-01' },
  { id: 4, name: 'Dave', role: 'viewer', age: 19, deletedAt: null },
  { id: 5, name: 'Erin', role: 'viewer', age: 55, deletedAt: null }
]

class User extends Model<UserData> {
  protected table: string = 'users'
  protected primaryKey: keyof UserData = 'id'

  public source(): UserData[] {
    return USERS
  }
}

/**
 * Отдельная фикстура под falsy-значения. В USERS их добавить нельзя:
 * шестая запись сдвинула бы ожидания уже существующих тестов.
 */
interface MetricData {
  id: number
  value: number | null
  note: string
}

const METRICS: MetricData[] = [
  { id: 1, value: 0, note: '' },
  { id: 2, value: 7, note: 'seven' },
  { id: 3, value: null, note: 'none' }
]

class Metric extends Model<MetricData> {
  protected table: string = 'metrics'

  public source(): MetricData[] {
    return METRICS
  }
}

/** Глобальный скоуп: скрывает "удаленные" записи (deletedAt !== null) */
class NotDeletedScope implements Scope<UserData, User> {
  public apply(builder: QueryBuilder<UserData, User>): void {
    builder.whereNull('deletedAt')
  }
}

describe('QueryBuilder — фильтрация', () => {
  it('where сужает по точному совпадению', () => {
    const result = User.query().where({ role: 'editor' }).get()

    expect(result.pluck('id')).toEqual([2, 3])
  })

  it('whereIn включает только перечисленные значения', () => {
    const result = User.query().whereIn('role', ['admin', 'viewer']).get()

    expect(result.pluck('id').sort()).toEqual([1, 4, 5])
  })

  it('whereNotIn исключает перечисленные значения', () => {
    const result = User.query().whereNotIn('role', ['viewer']).get()

    expect(result.pluck('id').sort()).toEqual([1, 2, 3])
  })

  it('whereBetween включает границы диапазона', () => {
    const result = User.query().whereBetween('age', [25, 41]).get()

    expect(result.pluck('id').sort()).toEqual([1, 2, 3])
  })

  it('whereNull / whereNotNull по nullable-полю', () => {
    expect(User.query().whereNotNull('deletedAt').get().pluck('id')).toEqual([3])
    expect(User.query().whereNull('deletedAt').get().pluck('id').sort()).toEqual([1, 2, 4, 5])
  })

  it('комбинирует несколько условий через AND', () => {
    const result = User.query().whereIn('role', ['editor', 'viewer']).whereBetween('age', [20, 50]).get()

    // editor/viewer И возраст 20..50 => Bob(25), Carol(41)
    expect(result.pluck('id').sort()).toEqual([2, 3])
  })
})

describe('QueryBuilder — falsy-значения не считаются null', () => {
  // Пин семантики fieldValue: раньше предикаты читали атрибут через
  // getAttribute(field, null) с подменой по falsy (attributes[key] || null),
  // поэтому хранимые 0 и '' попадали в whereNull. Блок не даёт
  // молча вернуть старое поведение.
  it('whereNull не находит хранимый 0 и пустую строку', () => {
    expect(Metric.query().whereNull('value').get().pluck('id')).toEqual([3])
    expect(Metric.query().whereNull('note').get().pluck('id')).toEqual([])
  })

  it('whereNotNull находит хранимый 0 и пустую строку', () => {
    expect(Metric.query().whereNotNull('value').get().pluck('id')).toEqual([1, 2])
    expect(Metric.query().whereNotNull('note').get().pluck('id')).toEqual([1, 2, 3])
  })
})

describe('QueryBuilder — баг #1: count() учитывает ВСЕ фильтры', () => {
  it('count() с whereIn совпадает с длиной get()', () => {
    const query = () => User.query().whereIn('role', ['admin'])

    expect(query().count()).toBe(1)
    expect(query().count()).toBe(query().get().count())
  })

  it('count() с whereBetween не равен общему числу записей', () => {
    const query = () => User.query().whereBetween('age', [18, 26])

    // Bob(25), Dave(19) => 2, а НЕ 5
    expect(query().count()).toBe(2)
  })

  it('count() с несколькими фильтрами согласован с get()', () => {
    const query = () => User.query().whereNotIn('role', ['admin']).whereBetween('age', [20, 60])

    expect(query().count()).toBe(query().get().count())
  })
})

describe('QueryBuilder — баг #2: limit(0) возвращает пустую коллекцию', () => {
  it('limit(0) => 0 записей (а не все)', () => {
    expect(User.query().limit(0).get().count()).toBe(0)
  })

  it('limit(2) ограничивает выборку', () => {
    expect(User.query().orderBy('id').limit(2).get().pluck('id')).toEqual([1, 2])
  })

  it('offset(0) не теряет записи', () => {
    expect(User.query().orderBy('id').offset(0).get().count()).toBe(5)
  })

  it('offset + limit дают окно', () => {
    expect(User.query().orderBy('id').offset(1).limit(2).get().pluck('id')).toEqual([2, 3])
  })
})

describe('Memoquent — размер группы и границы страниц', () => {
  it.each([0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
    'отклоняет недопустимый размер %s даже на пустой выборке',
    size => {
      // Пустая выборка делает регрессию шага 0 безопасной для самого теста.
      const empty = User.query().where({ id: 999 })
      expect(() => empty.get().chunk(size)).toThrow(RangeError)
      expect(() => empty.paginate(1, size)).toThrow(RangeError)
    }
  )

  it('chunk сохраняет порядок и методы коллекции моделей в неполной последней группе', () => {
    const users = User.query().orderBy('id').get()
    expect(users.chunk(2).map(group => group.pluck('id'))).toEqual([[1, 2], [3, 4], [5]])
    expect(users.count()).toBe(5)
  })

  it.each([NaN, Infinity, 1.5])('отклоняет некорректный номер страницы %s', page => {
    expect(() => User.query().paginate(page, 2)).toThrow(RangeError)
  })

  it('сохраняет переход на ближайшую страницу для целых номеров вне диапазона', () => {
    const query = User.query().orderBy('id')
    expect(query.paginate(0, 2).data.pluck('id')).toEqual([1, 2])
    expect(query.paginate(99, 2).data.pluck('id')).toEqual([5])
  })
})

describe('QueryBuilder — paginate согласован с фильтрами', () => {
  it('total и lastPage считаются по отфильтрованному набору', () => {
    const result = User.query().whereIn('role', ['editor', 'viewer']).paginate(1, 2)

    // editor/viewer => 4 записи, по 2 на страницу => 2 страницы
    expect(result.total).toBe(4)
    expect(result.lastPage).toBe(2)
    expect(result.data.count()).toBe(2)
  })

  it('вторая страница содержит остаток', () => {
    const result = User.query().orderBy('id').paginate(2, 2)

    expect(result.currentPage).toBe(2)
    expect(result.data.pluck('id')).toEqual([3, 4])
  })

  it('переходит по страницам одного запроса, сохраняя total и исходную выборку', () => {
    const query = User.query().orderBy('id')
    const first = query.paginate(1, 2)
    const second = query.paginate(2, 2)
    const third = query.paginate(3, 2)

    expect([first.total, second.total, third.total]).toEqual([5, 5, 5])
    expect([first.currentPage, second.currentPage, third.currentPage]).toEqual([1, 2, 3])
    expect([first.data.pluck('id'), second.data.pluck('id'), third.data.pluck('id')])
      .toEqual([[1, 2], [3, 4], [5]])
    expect(query.get().pluck('id')).toEqual([1, 2, 3, 4, 5])
  })

  it('разбивает на страницы ту же ограниченную выборку, по которой считает total', () => {
    const query = User.query().orderBy('id').offset(1).limit(3)
    const result = query.paginate(2, 2)

    expect(result.total).toBe(3)
    expect(result.lastPage).toBe(2)
    expect(result.data.pluck('id')).toEqual([4])
    expect(query.get().pluck('id')).toEqual([2, 3, 4])
  })

  it('пустая выборка остаётся на первой пустой странице', () => {
    const result = User.query().where({ id: 999 }).paginate(1, 2)

    expect(result.total).toBe(0)
    expect(result.currentPage).toBe(1)
    expect(result.lastPage).toBe(1)
    expect(result.data.isEmpty()).toBe(true)
  })
})

describe('QueryBuilder — чтение не меняет границы запроса', () => {
  it.each(['first', 'exists'] as const)('%s сохраняет offset и limit для следующих чтений', (method) => {
    const query = User.query().orderBy('id').offset(1).limit(3)

    const result = query[method]()

    if (typeof result === 'boolean') expect(result).toBe(true)
    else expect(result?.getAttribute('id')).toBe(2)
    expect(query.count()).toBe(3)
    expect(query.get().pluck('id')).toEqual([2, 3, 4])
  })

  it.each(['first', 'exists'] as const)('%s учитывает явно заданный limit(0)', (method) => {
    const query = User.query().limit(0)

    expect(query[method]()).toBe(method === 'first' ? null : false)
    expect(query.get().isEmpty()).toBe(true)
  })
})

describe('QueryBuilder — глобальные скоупы', () => {
  // globalScopes статична и переживает между тестами — снимаем после блока,
  // чтобы скоуп не протек в другие describe этого файла.
  afterAll(() => {
    User.getGlobalScopes().delete('not_deleted')
  })

  it('get() уважает глобальный скоуп', () => {
    User.addGlobalScope('not_deleted', new NotDeletedScope())

    // Carol (id:3) "удалена" (deletedAt !== null) — скоуп должен ее скрыть
    expect(User.query().get().pluck('id')).not.toContain(3)
  })

  it('count() уважает тот же глобальный скоуп (баг #1 + скоупы)', () => {
    User.addGlobalScope('not_deleted', new NotDeletedScope())

    expect(User.query().count()).toBe(4)
  })

  it('withoutGlobalScope отключает скоуп для конкретного запроса', () => {
    User.addGlobalScope('not_deleted', new NotDeletedScope())

    expect(User.query().withoutGlobalScope('not_deleted').count()).toBe(5)
    expect(User.query().withoutGlobalScope('not_deleted').get().pluck('id')).toContain(3)
  })

  it('снимает скоуп после чтения, сохраняя собственные фильтры, порядок и границы запроса', () => {
    User.addGlobalScope('not_deleted', new NotDeletedScope())
    const query = User.query().where({ role: 'editor' }).orderByDesc('id').limit(1)
    expect(query.pluck('id')).toEqual([2])
    expect(query.withoutGlobalScope('not_deleted').pluck('id')).toEqual([3])
  })

  it('скоуп комбинируется с пользовательскими фильтрами через AND', () => {
    User.addGlobalScope('not_deleted', new NotDeletedScope())

    // не удалены И editor => только Bob(2); Carol(3) отсеяна скоупом
    expect(User.query().where({ role: 'editor' }).get().pluck('id')).toEqual([2])
  })
})
