import { describe, expect, it } from 'vitest'
import { refitHimalayas } from '../../scripts/lib/himalayaTerrain'
import type { HeightMapData } from '@/core/terrain/heightMapFormat'

function fixture() {
  const width = 720, height = width / 2
  const cells = new Uint16Array(width * height).fill(30000)
  const map: HeightMapData = { data: cells, width, height, minMeters: -5000, maxMeters: 11383.75 }
  // 3 samples per half-degree cell, plus the endpoint at 180° E and 90° S.
  const nodes = { width: 3 * width + 1, height: 3 * height + 1, data: new Int16Array((3 * width + 1) * (3 * height + 1)) }
  const i = 124 * width + 533 // centre at 27.75 N, 86.75 E
  nodes.data.fill(2500)
  return { map, nodes, i }
}

describe('ETOPO1 node registration and local highland fit', () => {
  it('reconstructs the shape sampled by the runtime, respecting the half-texel shift', () => {
    const { map, nodes, i } = fixture()
    for (let y = -3; y <= 3; y++) for (let x = -3; x <= 3; x++) {
      const px = 533 * 3 + 1.5 + x - 0.5, py = 124 * 3 + 1.5 + y - 0.5
      const w = Math.max(0, 1 - Math.abs(x - 0.5) / 3) * Math.max(0, 1 - Math.abs(y - 0.5) / 3)
      nodes.data[py * nodes.width + px] += Math.round(3600 * w)
    }
    const result = refitHimalayas(map, nodes)
    expect(result.data[i]).toBeGreaterThan(map.data[i] + 8000)
    expect(result.data[i - 1]).toBeCloseTo(result.data[i + 1], 0)
    expect(result.data[i - map.width]).toBeCloseTo(result.data[i + map.width], 0)
    expect(result.data[5]).toBe(map.data[5])
    expect(map.data[i]).toBe(30000)
  })

  it('keeps the ocean, coastal lowlands and old heights outside the footprint through requantization', () => {
    const { map, nodes, i } = fixture()
    nodes.data.fill(7450)
    map.maxMeters = 3600
    map.data.fill(57000)
    map.data[i] = 100
    for (let j = 0; j < 65536; j++) map.data[map.data.length - 65536 + j] = j
    const result = refitHimalayas(map, nodes)
    expect(result.maxMeters).toBeGreaterThan(7000)
    const meters = (m: HeightMapData, p: number) => m.minMeters + (m.maxMeters - m.minMeters) * m.data[p] / 65535
    expect(meters(result, i)).toBeCloseTo(meters(map, i), 0)
    let change = 0, flips = 0
    for (let p = map.data.length - 65536; p < map.data.length; p++) {
      if ((meters(map, p) < 0) !== (meters(result, p) < 0)) flips++
      change = Math.max(change, Math.abs(meters(map, p) - meters(result, p)))
    }
    expect(flips).toBe(0)
    expect(change).toBeLessThan(0.2)
  })

  it('rejects a pixel-registered or under-resolved source', () => {
    const { map, nodes } = fixture()
    expect(() => refitHimalayas(map, { ...nodes, width: nodes.width - 1 })).toThrow()
    expect(() => refitHimalayas(map, { data: new Int16Array(15), width: 5, height: 3 })).toThrow()
  })
})
