import { describe, expect, it } from 'vitest'
import { Vector2, Vector3 } from 'three'
import {
  CUBE_FACES,
  cubeFaceCoordinates,
  cubeFaceDirection,
  projectToCubeFace,
  TERRAIN_PATCH_SEGMENTS
} from '@/core/terrain/cubeSphere'

describe('cubeFaceDirection: равноугольная развёртка куба', () => {
  it('находит ту же точку сетки по позиции камеры на всех гранях, включая общие рёбра', () => {
    const uv = new Vector2()
    for (let face = 0; face < CUBE_FACES; face++) {
      for (const s of [-1, -0.75, 0, 0.125, 1]) {
        for (const t of [-1, -0.5, 0, 0.625, 1]) {
          const direction = cubeFaceDirection(face, s, t, new Vector3())
          const found = cubeFaceCoordinates(direction.clone().multiplyScalar(1800), uv)
          expect(Math.max(Math.abs(uv.x), Math.abs(uv.y))).toBeLessThanOrEqual(1)
          expect(cubeFaceDirection(found, uv.x, uv.y, new Vector3()).distanceTo(direction)).toBeLessThan(1e-12)
          if (Math.max(Math.abs(s), Math.abs(t)) < 1) expect(found).toBe(face)
        }
      }
    }
  })

  it('projects past every edge to measure the distance to the adjacent face', () => {
    const uv = new Vector2()
    const direction = new Vector3()
    for (let face = 0; face < CUBE_FACES; face++) {
      for (const [s, t] of [[-1.03, -0.5], [1.01, 0.6], [0.2, -1.02], [0.1, 1.04], [1.01, -1.01]]) {
        cubeFaceDirection(face, s, t, direction)
        expect(cubeFaceCoordinates(direction, uv)).not.toBe(face)
        projectToCubeFace(face, direction, uv)
        expect(uv.x).toBeCloseTo(s, 12)
        expect(uv.y).toBeCloseTo(t, 12)
      }
    }
  })

  it('центр каждой грани — её нормаль', () => {
    const expected = [
      new Vector3(1, 0, 0),
      new Vector3(-1, 0, 0),
      new Vector3(0, 1, 0),
      new Vector3(0, -1, 0),
      new Vector3(0, 0, 1),
      new Vector3(0, 0, -1)
    ]
    for (let face = 0; face < CUBE_FACES; face++) {
      const dir = cubeFaceDirection(face, 0, 0, new Vector3())
      expect(dir.distanceTo(expected[face])).toBeLessThan(1e-12)
    }
  })

  it('направления нормализованы по всей грани', () => {
    for (let face = 0; face < CUBE_FACES; face++) {
      for (let a = -1; a <= 1; a += 0.25) {
        for (let b = -1; b <= 1; b += 0.25) {
          expect(cubeFaceDirection(face, a, b, new Vector3()).length()).toBeCloseTo(1, 12)
        }
      }
    }
  })

  it('равноугольность: три равных шага по s дают три равных угла', () => {
    // у наивного normalize углы к краю грани сжимаются; equal-angle делает их равными
    const d0 = cubeFaceDirection(4, 0, 0, new Vector3())
    const d1 = cubeFaceDirection(4, 1 / 3, 0, new Vector3())
    const d2 = cubeFaceDirection(4, 2 / 3, 0, new Vector3())
    const d3 = cubeFaceDirection(4, 1, 0, new Vector3())

    const a1 = d0.angleTo(d1)
    const a2 = d1.angleTo(d2)
    const a3 = d2.angleTo(d3)
    expect(a2).toBeCloseTo(a1, 10)
    expect(a3).toBeCloseTo(a1, 10)
    // полный угол от центра до края грани — ровно π/4
    expect(d0.angleTo(d3)).toBeCloseTo(Math.PI / 4, 10)
  })

  it('кросс-граневое ребро: смежные грани дают одну и ту же точку', () => {
    // ребро +Z(s=1)/+X(s=-1): точка куба (1, t', 1) с обеих сторон
    for (let t = -1; t <= 1; t += 0.5) {
      const fromZ = cubeFaceDirection(4, 1, t, new Vector3())
      const fromX = cubeFaceDirection(0, -1, t, new Vector3())
      expect(fromZ.distanceTo(fromX)).toBeLessThan(1e-12)
    }
  })

  it('константа каркаса: сегментов 64 (65×65 вершин)', () => {
    expect(TERRAIN_PATCH_SEGMENTS).toBe(64)
  })
})
