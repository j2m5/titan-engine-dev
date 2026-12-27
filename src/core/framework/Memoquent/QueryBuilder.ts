import { Model, ModelConstructor } from '@/core/framework/Memoquent/Model'
import { AttributesOf, ModelCollection } from '@/core/framework/Memoquent/ModelCollection'
import { Scope } from '@/core/framework/Memoquent/Scope'

/**
 * Ключи связей модели. Связи объявлены геттерами на классе, поэтому
 * выводятся по типу значения.
 *
 * ВАЖНО: нижняя граница коллекционной связи — ModelCollection<Model<object>>,
 * а НЕ ModelCollection<never>. С never проверка
 * `ModelCollection<Actor> extends ModelCollection<never>` не проходит
 * (never требует items: never[]), и все связи-коллекции, включая
 * Actor.children, молча выпадают из типа — код компилируется, просто
 * whereHas('children') перестает быть валидным.
 */
export type RelationKeys<TM> = {
  [K in keyof TM]: TM[K] extends ModelCollection<Model<object>> | Model<object> | null ? K : never
}[keyof TM]

type RelatedModel<T> = T extends ModelCollection<infer Related> ? Related : Extract<T, Model<object>>
type RelationFilter<T> = (related: ModelCollection<RelatedModel<T>>) => ModelCollection<RelatedModel<T>>

type WhereIn<TData, K extends keyof TData = keyof TData> = {
  field: K
  values: TData[K][]
  negate?: boolean
}

type WhereNull<TData> = {
  field: keyof TData
  negate?: boolean
}

type WhereBetween<TData, K extends keyof TData = keyof TData> = {
  field: K
  range: [TData[K], TData[K]]
  negate?: boolean
}

class QueryBuilder<TData extends object, TModel extends Model<TData>> {
  private _conditions?: Partial<TData>
  private _whereHas: Array<(model: TModel) => boolean> = []
  private _whereIn: WhereIn<TData>[] = []
  private _whereNull: WhereNull<TData>[] = []
  private _whereBetween: WhereBetween<TData>[] = []
  private _limit?: number
  private _offset?: number
  private _orderBy?: { field: keyof TData; direction: 'asc' | 'desc' }

  private scopesApplied: boolean = false
  private removedScopes: Set<string> = new Set()

  public constructor(private modelClass: ModelConstructor<TData, TModel>) {}

  /** Скоупы зависят от текущего сценария. Применяем их только к копии на время чтения. */
  private applyGlobalScopes(): QueryBuilder<TData, TModel> {
    const scopes = this.modelClass.getGlobalScopes()
    if (this.scopesApplied || !scopes.size) return this

    const scoped = new QueryBuilder(this.modelClass)
    scoped.scopesApplied = true
    scoped._conditions = this._conditions
    scoped._whereHas = this._whereHas.slice()
    scoped._whereIn = this._whereIn.slice()
    scoped._whereNull = this._whereNull.slice()
    scoped._whereBetween = this._whereBetween.slice()
    scoped._limit = this._limit
    scoped._offset = this._offset
    scoped._orderBy = this._orderBy

    scopes.forEach((scope: Scope<object, Model<object>>, name: string): void => {
      if (!this.removedScopes.has(name)) {
        // Типы стираются в статической карте модели при регистрации скоупа.
        ;(scope as unknown as Scope<TData, TModel>).apply(scoped)
      }
    })
    return scoped
  }

  public withoutGlobalScope(scope: string): this {
    this.removedScopes.add(scope)

    return this
  }

  public withoutGlobalScopes(scopes: string[] = []): this {
    if (!scopes.length) {
      scopes = Array.from(this.modelClass.getGlobalScopes().keys())
    }

    scopes.forEach((scope: string) => this.withoutGlobalScope(scope))

    return this
  }

  public where(conditions: Partial<TData>): this {
    this._conditions = { ...this._conditions, ...conditions }

    return this
  }

  public whereHas<K extends RelationKeys<TModel>>(
    relation: K,
    callback?: RelationFilter<TModel[K]>
  ): this {
    return this.filterRelation(relation, callback, false)
  }

  public whereDoesntHave<K extends RelationKeys<TModel>>(
    relation: K,
    callback?: RelationFilter<TModel[K]>
  ): this {
    return this.filterRelation(relation, callback, true)
  }

  private filterRelation<K extends RelationKeys<TModel>>(
    relation: K,
    callback: RelationFilter<TModel[K]> | undefined,
    negate: boolean
  ): this {
    // Замыкание сохраняет связь между выбранным геттером и типом его модели.
    this._whereHas.push(model => {
      const related = this.normalizeRelation(model[relation])
      const exists = (callback ? callback(related) : related).isNotEmpty()
      return negate ? !exists : exists
    })

    return this
  }

  public whereIn<TKey extends keyof TData>(field: TKey, values: TData[TKey][]): this {
    this._whereIn.push({ field, values, negate: false })

    return this
  }

  public whereNotIn<TKey extends keyof TData>(field: TKey, values: TData[TKey][]): this {
    this._whereIn.push({ field, values, negate: true })

    return this
  }

  public whereNull<TKey extends keyof TData>(field: TKey): this {
    this._whereNull.push({ field, negate: false })

    return this
  }

  public whereNotNull<TKey extends keyof TData>(field: TKey): this {
    this._whereNull.push({ field, negate: true })

    return this
  }

  public whereBetween<TKey extends keyof TData>(field: TKey, range: [TData[TKey], TData[TKey]]): this {
    this._whereBetween.push({ field, range, negate: false })

    return this
  }

  public whereNotBetween<TKey extends keyof TData>(field: TKey, range: [TData[TKey], TData[TKey]]): this {
    this._whereBetween.push({ field, range, negate: true })

    return this
  }

  public limit(count: number): this {
    this._limit = count

    return this
  }

  public offset(count: number): this {
    this._offset = count

    return this
  }

  public skip(count: number): this {
    return this.offset(count)
  }

  public take(count: number): this {
    return this.limit(count)
  }

  public orderBy(field: keyof TData, direction: 'asc' | 'desc' = 'asc'): this {
    this._orderBy = { field, direction }

    return this
  }

  public orderByDesc(field: keyof TData): this {
    return this.orderBy(field, 'desc')
  }

  public get(): ModelCollection<TModel> {
    return this.applyGlobalScopes().getResults()
  }

  private getResults(): ModelCollection<TModel> {
    const instance: TModel = new this.modelClass()
    const rows: TData[] = instance.source()
    const conditions = this._conditions

    const matched: TData[] = conditions
      ? rows.filter((row: TData) =>
          (Object.entries(conditions) as [keyof TData, TData[keyof TData]][]).every(
            ([key, value]) => row[key] === value
          )
        )
      : rows

    let collection: ModelCollection<TModel> = new ModelCollection(matched.map((row: TData) => new this.modelClass(row)))

    if (this._whereHas.length > 0) {
      collection = collection.filter(model => this._whereHas.every(matches => matches(model)))
    }

    if (this._whereIn.length > 0) {
      collection = collection.filter((model: TModel) => {
        return this._whereIn.every(({ field, values, negate }) => {
          const value = this.fieldValue(model, field)
          const exists = (values as unknown[]).includes(value)

          return negate ? !exists : exists
        })
      })
    }

    if (this._whereNull.length > 0) {
      collection = collection.filter((model: TModel) => {
        return this._whereNull.every(({ field, negate }) => {
          const isNull = this.fieldValue(model, field) === null

          return negate ? !isNull : isNull
        })
      })
    }

    if (this._whereBetween.length > 0) {
      collection = collection.filter((model: TModel) => {
        return this._whereBetween.every(({ field, range, negate }) => {
          const value = this.fieldValue(model, field)

          if (value === null) {
            return false
          }

          const [min, max] = range
          const inRange = value >= min && value <= max

          return negate ? !inRange : inRange
        })
      })
    }

    if (this._orderBy) {
      collection = collection.sortBy(this._orderBy.field as keyof AttributesOf<TModel>, this._orderBy.direction)
    }

    if (this._offset !== undefined) {
      collection = collection.skip(this._offset)
    }

    if (this._limit !== undefined) {
      collection = collection.take(this._limit)
    }

    return collection
  }

  public paginate(
    page: number,
    perPage: number = 15
  ): {
    data: ModelCollection<TModel>
    total: number
    perPage: number
    currentPage: number
    lastPage: number
  } {
    if (!Number.isSafeInteger(page)) {
      throw new RangeError('QueryBuilder.paginate: page must be a safe integer')
    }
    if (!Number.isSafeInteger(perPage) || perPage <= 0) {
      throw new RangeError('QueryBuilder.paginate: perPage must be a positive safe integer')
    }
    // Счётчик и страница читают один снимок, сохраняя условия и границы запроса.
    const collection = this.get()
    const total = collection.count()
    const lastPage = Math.max(1, Math.ceil(total / perPage))
    const currentPage = Math.min(Math.max(1, page), lastPage)

    const data = collection.skip((currentPage - 1) * perPage).take(perPage)

    return {
      data,
      total,
      perPage,
      currentPage,
      lastPage
    }
  }

  public first(): TModel | null {
    const collection: ModelCollection<TModel> = this.get()

    return collection.first() ?? null
  }

  public exists(): boolean {
    return this.get().isNotEmpty()
  }

  public count(): number {
    return this.get().count()
  }

  public pluck<TKey extends keyof TData>(field: TKey): (TData[TKey] | undefined)[] {
    // связь TData <-> AttributesOf<TModel> компилятору недоступна, пока TModel
    // остается свободным параметром — касты локальны и не вводят any
    return this.get().pluck(field as keyof AttributesOf<TModel>) as (TData[TKey] | undefined)[]
  }

  public toArray(): TModel[] {
    return this.get().toArray()
  }

  /**
   * Значение поля для предикатов where*: отсутствующее читается как null.
   *
   * Обязательно перегрузка БЕЗ дефолта: она даёт TData[K] | undefined, и `??`
   * приводит к null только реальные null/undefined. Версия с дефолтом вернула бы
   * подстановку и снова считала бы хранимые 0 и '' пустыми (whereNull находил бы
   * их) — именно этот баг жил здесь, пока getAttribute нёс дефолт '-' и `||`.
   * Семантику фиксирует блок «falsy-значения не считаются null» в
   * tests/QueryBuilder.spec.ts.
   */
  private fieldValue(model: TModel, field: keyof TData): NonNullable<TData[keyof TData]> | null {
    return model.getAttribute(field) ?? null
  }

  private normalizeRelation<T>(value: T): ModelCollection<RelatedModel<T>>
  private normalizeRelation(value: unknown): ModelCollection<Model<object>> {
    if (value instanceof ModelCollection) {
      return value as ModelCollection<Model<object>>
    }

    if (value instanceof Model) {
      return new ModelCollection([value as Model<object>])
    }

    return new ModelCollection([])
  }
}

export { QueryBuilder }
