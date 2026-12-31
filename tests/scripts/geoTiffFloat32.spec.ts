import { describe, expect, it } from 'vitest'
import { readGeoTiffFloat32 } from '../../scripts/lib/geoTiffFloat32'
import { buildFloatTiff } from '../helpers/floatTiffFixture'

describe('readGeoTiffFloat32: strip-based float32 GeoTIFF', () => {
  it.each([true, false])('отвергает недостающие страйпы, не подставляя нулевые высоты (LE=%s)', (le) => {
    const tiff = buildFloatTiff({ le, rows: [[1.5, 2.5]], rowsPerStrip: 1, imageHeight: 2 })

    expect(() => readGeoTiffFloat32(tiff)).toThrow(/страйп/i)
  })

  it('LE, один страйп — значения совпадают, scale/offset/nodata дефолтные', () => {
    const tiff = buildFloatTiff({ le: true, rows: [[-2.675, 2.278], [0.5, -0.25]] })
    const result = readGeoTiffFloat32(tiff)

    expect(result.width).toBe(2)
    expect(result.height).toBe(2)
    expect(Array.from(result.data)).toEqual([Math.fround(-2.675), Math.fround(2.278), 0.5, -0.25])
    expect(result.scale).toBe(1)
    expect(result.offset).toBe(0)
    expect(result.nodata).toBeUndefined()
  })

  it('BE, несколько страйпов (rowsPerStrip=1) — строки не перепутаны', () => {
    const rows = [
      [1, -1],
      [0, 2],
      [-3, 4]
    ]
    const tiff = buildFloatTiff({ le: false, rows, rowsPerStrip: 1 })
    const result = readGeoTiffFloat32(tiff)

    expect(result.height).toBe(3)
    expect(Array.from(result.data)).toEqual([1, -1, 0, 2, -3, 4])
  })

  it('GDAL_NODATA −3.4e38 округляется до float32 и сходится с сэмплом', () => {
    const nodataText = '-3.40282265508890445e+38'
    const tiff = buildFloatTiff({ le: true, rows: [[Number(nodataText), 1.5]], gdalNodata: nodataText })
    const result = readGeoTiffFloat32(tiff)

    expect(result.nodata).toBeDefined()
    expect(result.data[0]).toBe(result.nodata)
    expect(result.data[1]).toBe(1.5)
  })

  it('GDAL_METADATA — SCALE/OFFSET детектятся из тегов файла', () => {
    const gdalMetadata =
      '<GDALMetadata>\n  <Item name="OFFSET" sample="0" role="offset">300</Item>\n  <Item name="SCALE" sample="0" role="scale">1000</Item>\n</GDALMetadata>\n'
    const tiff = buildFloatTiff({ le: true, rows: [[1, 2]], gdalMetadata })
    const result = readGeoTiffFloat32(tiff)

    expect(result.scale).toBe(1000)
    expect(result.offset).toBe(300)
  })

  it('int16-файл (SampleFormat=2, 16 бит) — понятная ошибка', () => {
    const tiff = buildFloatTiff({ le: true, rows: [[1, 2]], sampleFormat: 2, bitsPerSample: 16 })

    expect(() => readGeoTiffFloat32(tiff)).toThrow(/BitsPerSample=16/)
  })

  it('SampleFormat отсутствует — понятная ошибка', () => {
    const tiff = buildFloatTiff({ le: true, rows: [[1, 2]], sampleFormat: 'absent' })

    expect(() => readGeoTiffFloat32(tiff)).toThrow(/SampleFormat/)
  })
})
