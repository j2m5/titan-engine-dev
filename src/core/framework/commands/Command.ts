import type { Container, Newable } from '@/core/framework/container/Container'

type NoArgs = Record<string, never>

/**
 * Базовый класс команды.
 * Это единственное место за пределами composition root, которое держит ссылку
 * на контейнер, и это осознанный компромисс: статический Command.execute()
 * по определению не может получить зависимости через конструктор.
 */
abstract class Command<TResult = void, TArgs extends object = NoArgs> {
  private static container: Container | null = null

  protected constructor() {}

  public abstract handle(args: TArgs): Promise<TResult> | TResult

  /** Вызывается один раз при бутстрапе приложения */
  public static bindContainer(container: Container): void {
    Command.container = container
  }

  /** Форму входных данных задаёт обработчик команды. Зависимости остаются у контейнера. */
  public static async execute<TArgs extends object = NoArgs, TResult = void>(
    this: Newable<Command<TResult, TArgs>>,
    args: NoInfer<TArgs>
  ): Promise<TResult> {
    if (!Command.container) {
      throw new Error('Command container is not set. Call Command.bindContainer() during bootstrap.')
    }

    return Command.container.get(this).handle(args)
  }
}

export { Command }
