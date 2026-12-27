import { describe, expect, expectTypeOf, it } from 'vitest'
import { Command } from '@/core/framework/commands/Command'
import { Container } from '@/core/framework/container/Container'
import { TakeScreenshot } from '@/core/commands/TakeScreenshot'
import type { Actor } from '@/core/models/Actor'
import { CameraToObjectTransition } from '@/core/transitions/CameraToObjectTransition'

describe('Command.execute', () => {
  it('передаёт аргументы обработчику и не перезаписывает зависимости команды', async () => {
    class Offset extends Command<number, { value: number }> {
      public constructor(private readonly offset: number) {
        super()
      }

      public handle({ value }: { value: number }): number {
        return this.offset + value
      }
    }

    Command.bindContainer(new Container().bind(Offset, () => new Offset(10)))
    // У переменной в TypeScript могут быть дополнительные поля.
    const input = { value: 2, offset: 100 }
    const result = Offset.execute(input)
    expectTypeOf(result).toEqualTypeOf<Promise<number>>()
    await expect(result).resolves.toBe(12)
  })

  it('выводит аргументы из команды, а не из переданного литерала', () => {
    // Проверяется компилятором без запуска полёта и скачивания снимка.
    const check = (model: Actor) => {
      // @ts-expect-error — для полёта нужна модель
      void CameraToObjectTransition.execute({})
      // @ts-expect-error — идентификатор не заменяет модель
      void CameraToObjectTransition.execute({ model: 42 })
      // @ts-expect-error — нельзя передать команду вместо её аргументов
      void CameraToObjectTransition.execute({ model, handle: () => {} })
      // @ts-expect-error — у снимка нет параметров
      void TakeScreenshot.execute({ model })
      return [CameraToObjectTransition.execute({ model }), TakeScreenshot.execute({})]
    }

    expectTypeOf(check).returns.toEqualTypeOf<Promise<void>[]>()
  })
})
