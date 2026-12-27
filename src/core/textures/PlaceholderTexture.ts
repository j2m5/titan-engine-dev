import { DataTexture, type Texture } from 'three'

/**
 * Разделяемая заглушка для текстур, которые не удалось загрузить.
 *
 * Одна на приложение, создаётся лениво. Прежняя `ResourceStorage.generateTexture`
 * порождала НОВУЮ текстуру на каждый промах — она не кешировалась, не
 * переиспользовалась и не освобождалась.
 *
 * Заглушка НЕ регистрируется в реестре ресурсов и потому не попадает под
 * `deleteAllTextures()`. Это намеренно: ресурс уровня приложения, разделяемый
 * всеми материалами. Освободи её разборка сценария — и после первого же
 * переключения все, кто на неё смотрит, получили бы освобождённую текстуру.
 * Тот же паттерн и та же причина, что у `BlackHoleNoiseTexture`.
 */
class PlaceholderTexture {
  private static texture: Texture | null = null

  /** Identity check without allocating the lazy shared texture. */
  public static isShared(texture: Texture): boolean {
    return texture === this.texture
  }

  public static get(): Texture {
    if (!this.texture) this.texture = this.generate()

    return this.texture
  }

  private static generate(): Texture {
    // Резервный путь должен работать и при недоступном 2D-контексте.
    const texture = new DataTexture(new Uint8Array([0xcc, 0xcc, 0xcc, 0xff]), 1, 1)
    texture.name = '__placeholder__'
    texture.needsUpdate = true

    return texture
  }
}

export { PlaceholderTexture }
