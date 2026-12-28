import { ModelLike } from '@/core/framework/Memoquent/Model'
import { QueryBuilder } from '@/core/framework/Memoquent/QueryBuilder'

interface Scope<TData extends object, TModel extends ModelLike<TData>> {
  apply(builder: QueryBuilder<TData, TModel>): void
}

export type { Scope }
