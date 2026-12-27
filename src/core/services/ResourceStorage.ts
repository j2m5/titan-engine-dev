import type { Texture, WebGLRenderer } from 'three'
import { Collection } from '@/core/framework/support/Collection'
import { PlaceholderTexture } from '@/core/textures/PlaceholderTexture'
import { disposeTextureGpuAllocation } from '@/core/textures/BitmapTransport'
import type { CloudSourceStamp } from '@/core/clouds/CloudSources'

class ResourceStorage {
  private _textures: Collection<Texture> = new Collection()
  private readonly textureRevisions = new Map<string, number>()
  private readonly textureListeners = new Set<(key: string) => void>()

  private notifyTextureChange(key: string, releaseErrors?: unknown[]): void {
    this.textureRevisions.set(key, (this.textureRevisions.get(key) ?? 0) + 1)
    for (const listener of this.textureListeners) {
      try {
        listener(key)
      } catch (error) {
        if (!releaseErrors) throw error
        releaseErrors.push(error)
      }
    }
  }

  public getTextureSnapshot(key: string): CloudSourceStamp | undefined {
    const texture = this.getTexture(key)
    return texture
      ? {
          texture,
          image: texture.image,
          revision: this.textureRevisions.get(key) ?? 0,
          textureVersion: texture.version,
          sourceVersion: texture.source.version
        }
      : undefined
  }

  public subscribeTextureChanges(listener: (key: string) => void): () => void {
    this.textureListeners.add(listener)
    return () => {
      this.textureListeners.delete(listener)
    }
  }

  public get textures(): Collection<Texture> {
    return this._textures
  }

  public getTexture(key: string): Texture | undefined {
    return this._textures.first(texture => texture.name === key)
  }

  /**
   * Возвращает зарегистрированную текстуру по ключу, либо разделяемую
   * заглушку приложения (`PlaceholderTexture`), если ключ не найден.
   *
   * Раньше промах порождал НОВУЮ 64x64 CanvasTexture на каждый вызов
   * (`ResourceStorage.generateTexture`) — она не кешировалась и никогда не
   * освобождалась. Теперь на любое число промахов приходится один и тот же
   * объект уровня приложения; он никогда не регистрируется в этом хранилище
   * и потому не участвует в `deleteAllTextures()`.
   */
  public getTextureOrMake(key: string): Texture {
    return this.getTexture(key) ?? PlaceholderTexture.get()
  }

  public getCountTextures(): number {
    return this._textures.count()
  }

  public addTexture(texture: Texture): void {
    this._textures.push(texture)
    this.notifyTextureChange(texture.name)
  }

  /** Device loss invalidates GPU allocations, not source content or streaming residency. */
  public invalidateTextureGpuHandles(): void {
    for (const texture of new Set(this._textures)) disposeTextureGpuAllocation(texture)
  }

  public deleteTexture(key: string): void {
    const [removed, remaining] = this._textures.partition(texture => texture.name === key)
    if (removed.isEmpty()) return
    this._textures = remaining
    this.releaseTextures(removed)
  }

  public deleteAllTextures(): void {
    const removed = this._textures
    this._textures = new Collection()
    this.releaseTextures(removed)
  }

  /**
   * Перед уведомлением исключаем записи из реестра. Подписчики синхронно
   * освобождают заимствованные ссылки до первого dispose. За одним именем
   * могут стоять разные текстуры и повторные ссылки на один объект.
   */
  private releaseTextures(removed: Collection<Texture>): void {
    const textures = new Set(removed)
    const keys = new Set<string>()
    for (const texture of textures) keys.add(texture.name)
    // Удалённые записи уже недоступны для повторной очистки. Сообщаем
    // первую ошибку только после попытки освободить каждый объект.
    const errors: unknown[] = []
    for (const key of keys) this.notifyTextureChange(key, errors)
    for (const texture of textures) {
      try {
        texture.dispose()
      } catch (error) {
        errors.push(error)
      }
    }
    if (errors.length) throw errors[0]
  }

  public isExistsTexture(key: string): boolean {
    return this._textures.contains('name', '===', key)
  }
}

export const resourceStorage: ResourceStorage = new ResourceStorage()

type StorageRenderer = Pick<WebGLRenderer, 'domElement' | 'getContext'>
type GpuOwner = Pick<ResourceStorage, 'invalidateTextureGpuHandles'>
const contextBindings = new WeakMap<StorageRenderer, { owner: GpuOwner; leases: number; remove(): void }>()
// Observations belong to the renderer lifetime, including gaps between binding leases.
const contextGenerations = new WeakMap<StorageRenderer, number>()

/** Advances only when the lifetime binding observes a loss followed by restoration. */
export function getRendererContextGeneration(renderer: StorageRenderer): number {
  return contextGenerations.get(renderer) ?? 0
}

/** One application renderer owns the singleton storage. Texture.dispose broadcasts to all renderers.
 * Keep this lease across scenario/menu teardown; release only with the renderer's final owner.
 */
export function bindResourceStorageContext(renderer: StorageRenderer, storage: GpuOwner = resourceStorage): () => void {
  let binding = contextBindings.get(renderer)
  if (binding && binding.owner !== storage) throw new Error('Renderer already has a different resource storage owner')
  if (!binding) {
    let active = true,
      lost = false
    const onLost = () => {
      if (!active || lost) return
      lost = true
      storage.invalidateTextureGpuHandles()
    }
    const onRestored = () => {
      if (!active || !lost) return
      lost = false
      contextGenerations.set(renderer, getRendererContextGeneration(renderer) + 1)
    }
    renderer.domElement.addEventListener('webglcontextlost', onLost)
    renderer.domElement.addEventListener('webglcontextrestored', onRestored)
    binding = {
      owner: storage,
      leases: 0,
      remove() {
        active = false
        renderer.domElement.removeEventListener('webglcontextlost', onLost)
        renderer.domElement.removeEventListener('webglcontextrestored', onRestored)
      }
    }
    contextBindings.set(renderer, binding)
    if (renderer.getContext?.().isContextLost?.()) onLost()
  }
  binding.leases++
  const current = binding
  let released = false
  return () => {
    if (released) return
    released = true
    if (--current.leases === 0) {
      current.remove()
      contextBindings.delete(renderer)
    }
  }
}
