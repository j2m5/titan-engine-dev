import { DataArrayTexture, RedIntegerFormat, UnsignedShortType } from 'three'
import type { HeightMapData } from '@/core/terrain/heightMapFormat'

// WebGL2 guarantees 2048 texels per side. Consecutive layers hold consecutive
// DEM samples, so the native 8192×4096 Earth map needs no resize or CPU copy.
const PAGE_SIDE = 2048

export function createWaterHeightTexture(map: HeightMapData): DataArrayTexture {
  const width = Math.min(map.width, PAGE_SIDE)
  const height = Math.min(Math.ceil(map.data.length / width), PAGE_SIDE)
  const layers = Math.ceil(map.data.length / (width * height))
  const length = width * height * layers
  const data = length === map.data.length ? map.data : new Uint16Array(length)
  if (data !== map.data) data.set(map.data)
  const texture = new DataArrayTexture(data, width, height, layers)
  texture.name = 'Water terrain heights'
  texture.format = RedIntegerFormat
  texture.type = UnsignedShortType
  texture.internalFormat = 'R16UI'
  texture.needsUpdate = true
  return texture
}
