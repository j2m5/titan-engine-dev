import { it, expect } from 'vitest'
import { createYavinCloudCoverage } from '../../scripts/lib/yavinCloudCoverage'
import { parseHeightMap } from '@/core/terrain/heightMapFormat'
const flat = { width: 64, height: 32, minMeters: -2000, maxMeters: 4000, data: new Uint16Array(2048).fill(27000) }
it('anchors Yavin groups to slopes and repeats the seed', () => {
  const ridge = { ...flat, data: Uint16Array.from(flat.data, (_, i) => (i % 64 > 28 && i % 64 < 36 ? 59000 : 18000)) }
  const a = createYavinCloudCoverage(ridge, 64)
  expect(a).toEqual(createYavinCloudCoverage(ridge, 64))
  expect(a.data).not.toEqual(createYavinCloudCoverage(flat, 64).data)
  expect(a.data).toHaveLength(64 * 32)
  expect(Math.min(...a.data)).toBe(0)
  expect(Math.max(...a.data)).toBeGreaterThan(210)
  expect(() => parseHeightMap(new ArrayBuffer(24))).toThrow()
  expect(() => createYavinCloudCoverage({ ...flat, data: new Uint16Array(19) }, 64)).toThrow()
})
it('is continuous at the seam and the poles', () => {
  const { data, width, height } = createYavinCloudCoverage(flat, 512)
  for (const j of [0, height - 1]) expect(new Set(data.slice(j * width, (j + 1) * width)).size).toBe(1)
  let across = 0,
    inside = 0
  for (let y = 0; y < height; y++) {
    const i = y * width
    across += Math.abs(data[i] - data[i + width - 1])
    for (let x = 1; x < width; x++) inside += Math.abs(data[i + x] - data[i + x - 1])
  }
  expect(across).toBeLessThan((3 * inside) / (width - 1))
})
