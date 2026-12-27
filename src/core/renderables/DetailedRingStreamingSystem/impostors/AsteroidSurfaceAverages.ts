import {
  DataTexture, DataUtils, HalfFloatType, RGBAFormat, SRGBColorSpace, UnsignedByteType, Vector3,
  type Texture, type WebGLRenderer
} from 'three'
import { ImpostorBudget } from './impostorBudget'
import type { AsteroidSurfaceAverageValues } from './impostorTypes'
import { SurfaceAveragePass } from './SurfaceAveragePass'

interface AverageCacheEntry {
  version: number
  colorSpace: string
  linear?: Promise<Vector3>
  encoded?: Promise<Vector3>
}

interface TextureImage { width: number; height: number; data?: ArrayLike<number> }

const linear = (c: number): number => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4

function averageRgba(data: ArrayLike<number>, count: number, texture: Texture, decode: boolean): Vector3 {
  const length = count * 4
  if (data.length < length) throw new Error('Недостаточно данных RGBA в карте поверхности')
  const byte = texture.type === UnsignedByteType, half = texture.type === HalfFloatType
  const srgb = decode && texture.colorSpace === SRGBColorSpace
  const channel = (value: number): number => {
    const n = byte ? value / 255 : half ? DataUtils.fromHalfFloat(value) : value
    if (!Number.isFinite(n)) throw new Error('Неконечный цвет карты')
    return srgb ? linear(n) : n
  }
  let r = 0, g = 0, b = 0
  for (let i = 0; i < length; i += 4) {
    r += channel(data[i])
    g += channel(data[i + 1])
    b += channel(data[i + 2])
  }
  return new Vector3(r, g, b).divideScalar(count)
}

/** Средние карт в линейном пространстве; исходные текстуры остаются у ResourceStorage. */
export class AsteroidSurfaceAverages {
  private cache = new WeakMap<Texture, AverageCacheEntry>()
  private pass?: SurfaceAveragePass

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly budget = new ImpostorBudget(Number.MAX_SAFE_INTEGER),
    private readonly releaseGpu: (action: () => void) => void = action => action()
  ) {}

  async prepare(diffuse: Texture, arm: Texture): Promise<AsteroidSurfaceAverageValues> {
    const [color, channels] = await Promise.all([this.average(diffuse, 'diffuse'), this.average(arm, 'arm')])
    return { diffuse: color.clone(), arm: channels.clone() }
  }

  clear(): void {
    this.cache = new WeakMap()
    this.pass?.dispose()
    this.pass = undefined
  }

  private average(texture: Texture, role: 'diffuse' | 'arm'): Promise<Vector3> {
    const { version, colorSpace } = texture
    let entry = this.cache.get(texture)
    if (!entry || entry.version !== version || entry.colorSpace !== colorSpace) {
      entry = { version, colorSpace }
      this.cache.set(texture, entry)
    }
    // Для линейной карты обе роли используют одно чтение. В sRGB для ARM нужны исходные каналы.
    const key = role === 'arm' && colorSpace === SRGBColorSpace ? 'encoded' : 'linear'
    if (entry[key]) return entry[key]
    const value = this.compute(texture, key === 'linear').catch(error => {
      // Каждая версия имеет свою запись, поэтому ошибка не затронет более новую загрузку.
      delete entry[key]
      throw error
    })
    entry[key] = value
    return value
  }

  private async compute(texture: Texture, decode: boolean): Promise<Vector3> {
    const image = texture.image as TextureImage | null
    if (!image || !Number.isSafeInteger(image.width) || !Number.isSafeInteger(image.height) || image.width <= 0 || image.height <= 0) {
      throw new Error('Карта поверхности ещё не загружена или имеет неверный размер')
    }
    if (texture instanceof DataTexture && image.data && texture.format === RGBAFormat) {
      return averageRgba(image.data, image.width * image.height, texture, decode)
    }
    this.pass ??= new SurfaceAveragePass(this.renderer, this.budget, this.releaseGpu)
    return this.pass.read(texture, image.width, image.height, decode)
  }
}
