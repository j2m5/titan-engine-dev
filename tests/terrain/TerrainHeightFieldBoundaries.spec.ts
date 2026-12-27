import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { TerrainHeightField, CLEARANCE_MARGIN_METERS } from '@/core/terrain/TerrainHeightField'
import { MIDBAND_DEFAULTS } from '@/core/terrain/midbandParams'
import { TerrainSagRow, TerrainSagSampler } from '@/core/terrain/terrainSag'
import { TERRAIN_MODEL_LEVEL, TERRAIN_QUADTREE_MAX_LEVEL } from '@/core/terrain/terrainQuadtreeSelect'

const bareMap = { ...MIDBAND_DEFAULTS, midbandStrength: 0, bedrockStrength: 0 }

describe('TerrainHeightField на границах карты и узлов', () => {
  it('сохраняет провис на шве при переходе от полярной строки к узкому окну', () => {
    const width = 1024,
      height = 512
    const data = new Uint16Array(width * height)
    // На шве соседние центры отстоят от гребня на 8 и 9 текселей.
    // Первая строка видит гребень (пролёт 20,37), вторая уже нет (6,79).
    for (let y = 0; y < height; y++) data[y * width + width - 9] = 1000
    const field = new TerrainHeightField({ width, height, data, minMeters: 0, maxMeters: 65535 }, 1737, bareMap)

    for (const sign of [1, -1]) {
      const onSeam = (rowsFromPole: number) => {
        const angle = (rowsFromPole * Math.PI) / height
        return new Vector3(-Math.sin(angle), sign * Math.cos(angle), 0)
      }
      // К среднему крайней строки сводится только высота карты. Запасы
      // для камеры интерполируются между центрами без полярного затухания.
      expect(field.mapHeightMeters(onSeam(0))).toBeCloseTo(1000 / width, 10)
      expect(field.sagMeters(onSeam(0.25))).toBeCloseTo(1000, 7)
      expect(field.sagMeters(onSeam(1))).toBeCloseTo(500, 7)
      expect(field.sagMeters(onSeam(1.5))).toBeCloseTo(0, 7)
      expect(field.clearanceMeters(onSeam(1.5))).toBeCloseTo(1000 + CLEARANCE_MARGIN_METERS, 7)
    }
  })

  it('поточечный провис совпадает с построчным на дробных пролётах и после вытеснения полярных строк', () => {
    const width = 2048
    const height = 1024
    const data = new Uint16Array(width * height)
    // Плавный склон и редкие изломы. На части окна важен дробный вес края,
    // на части срабатывает ограничение по полному размаху.
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) data[y * width + x] = 3 * x + 7 * y + (x % 19 === 2 ? 11 : 0)
    }
    const map = { width, height, data, minMeters: -500, maxMeters: 65035 }
    const row = new TerrainSagRow(map)
    const sampler = new TerrainSagSampler(map)

    // Первые пять строк у каждого полюса проходят через кеш. Возвращаемся
    // на север после посещения южных строк и проверяем оба края развёртки.
    for (const y of [0, 1, 2, 3, 4, 5, 6, 12, 27, 128, 512, 1019, 1020, 1021, 1022, 1023, 0]) {
      const expected = row.compute(y)
      for (const x of [0, 1, 2, 6, 17, 18, 19, 20, 33, 996, width - 2, width - 1]) {
        expect(sampler.sampleMeters((x + 0.5) / width, (y + 0.5) / height)).toBe(expected[x])
      }
    }
  })

  it('учитывает оба края меридиана в максимуме и отбрасывает одиночный пик только для ошибки узла', () => {
    const width = 2048,
      height = 1024
    const data = new Uint16Array(width * height)
    // Каждый блок 2×2 имеет размах 20 м. По разные стороны шва стоят
    // пики в 3000 и 600 м. В отборе LOD важен второй по величине размах.
    for (let i = 1; i < data.length; i += 2) data[i] = 20
    const row = (height / 2) * width
    data[row + width - 1] = 3000
    data[row + 1] = 600
    const field = new TerrainHeightField({ width, height, data, minMeters: 0, maxMeters: 65535 }, 1737, bareMap)

    // Грань −X, два листа у шва и их потомки глубже запечённой пирамиды.
    for (const level of [TERRAIN_MODEL_LEVEL, TERRAIN_QUADTREE_MAX_LEVEL]) {
      const half = 2 ** (level - 1)
      const globalError = field.geometricErrorMeters(level)
      for (const i of [half - 1, half]) {
        expect(field.nodeMaxHeightMeters(1, level, i, half - 1)).toBe(3000)
        expect(field.nodeGeometricErrorMeters(1, level, i, half - 1) / globalError).toBeCloseTo(600 / 20, 5)
      }
      expect(field.nodeMaxHeightMeters(0, level, half, half - 1)).toBe(20)
      expect(field.nodeGeometricErrorMeters(0, level, half, half - 1)).toBeCloseTo(globalError, 6)
    }
  })
})
