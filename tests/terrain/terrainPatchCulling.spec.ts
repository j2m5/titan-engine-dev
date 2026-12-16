import { describe, expect, it, vi } from 'vitest'
import { type BufferAttribute, type Mesh, MeshBasicMaterial, PerspectiveCamera, Vector3, type WebGLRenderer } from 'three'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import type { UpdateContext } from '@/core/UpdateContext'
import { TERRAIN_PATCH_SEGMENTS as N } from '@/core/terrain/cubeSphere'
import { TerrainHeightField } from '@/core/terrain/TerrainHeightField'
import { TerrainPatchGroup } from '@/core/terrain/TerrainPatchGroup'
import { MIDBAND_DEFAULTS } from '@/core/terrain/midbandParams'
import { ringGridIndex } from '@/core/terrain/terrainPatchGeometry'
import * as quadtree from '@/core/terrain/terrainQuadtreeSelect'
import { addressOf, fullyCovered, patchMeshes } from './coverageHelpers'
import { updateTerrainFrame } from '../helpers/updateTerrainFrame'

const meter = toThreeJSUnits(0.001)
const grid = (N + 1) ** 2

class Surface extends TerrainPatchGroup {
  constructor() {
    const field = new TerrainHeightField(
      { width: 16, height: 8, minMeters: 0, maxMeters: 0, data: new Uint16Array(128) },
      1737.4,
      { ...MIDBAND_DEFAULTS, midbandStrength: 0, bedrockStrength: 0.3, landform: 'impact', landformSeed: 11 }
    )
    const renderer = { domElement: { height: 900 } } as WebGLRenderer
    super(field, new MeshBasicMaterial(), renderer, 35, undefined, undefined, () => 0, undefined, true)
  }
}

function position(mesh: Mesh): BufferAttribute {
  return mesh.geometry.getAttribute('position') as BufferAttribute
}

function depth(mesh: Mesh, k: number): number {
  const edge = new Vector3().fromBufferAttribute(position(mesh), ringGridIndex(k, N))
  const skirt = new Vector3().fromBufferAttribute(position(mesh), grid + k)
  return edge.distanceTo(skirt) / meter
}

function scene() {
  const group = new Surface()
  const camera = new PerspectiveCamera(50, 1, 1e-6, 1e9)
  camera.position.set(toThreeJSUnits(1737.5), 0, 0)
  const ctx = { delta: 0.016, epoch: 0, elapsed: 0, camera } as UpdateContext
  const roots = patchMeshes(group).map((mesh) => ({ ...addressOf(mesh), sse: 1, visible: true }))
  const select = vi.spyOn(quadtree, 'selectTerrainNodes').mockReturnValue({ leaves: roots, split: new Set() })

  return {
    camera,
    group,
    frame: () => updateTerrainFrame(group, ctx),
    upload: () => patchMeshes(group).forEach((mesh) => position(mesh).onUploadCallback()),
    split: () => {
      const leaves = roots.flatMap((a) =>
        a.face === 0 && a.i === 1 && a.j === 0
          ? [0, 1, 2, 3].map((k) => ({ ...a, level: 2, i: 2 + (k & 1), j: k >> 1 }))
          : [a]
      )
      select.mockReturnValue({ leaves, split: new Set() })
    },
    close: () => {
      select.mockRestore()
      group.dispose()
    }
  }
}

describe('terrain beyond the horizon and below the visible mesh', () => {
  it('keeps global coverage, uploads every new slot and re-enables it after crossing the planet', () => {
    const { frame, upload, group, camera, close } = scene()
    try {
      const side = (face: number) => patchMeshes(group).filter((mesh) => addressOf(mesh).face === face)
      const submitted = (face: number) => side(face).filter((mesh) => mesh.layers.test(camera.layers)).length
      frame()
      expect(submitted(1)).toBe(4)
      upload()
      frame()
      expect(submitted(0)).toBe(4)
      expect(submitted(1)).toBe(0)
      expect(fullyCovered(group)).toBe(true)
      camera.position.negate()
      frame()
      expect(submitted(0)).toBe(0)
      expect(submitted(1)).toBe(4)
      camera.position.set(0, 0, 0)
      frame()
      expect(submitted(0)).toBe(4)
      expect(submitted(1)).toBe(4)
    } finally {
      close()
    }
  })

  it('shortens only settled equal edges, protects corners and restores full depth on a split', () => {
    const { group, frame, upload, split, close } = scene()
    try {
      const mesh = patchMeshes(group).find((p) => {
        const a = addressOf(p)
        return a.face === 0 && a.i === 0 && a.j === 0
      })!
      const a = position(mesh)
      const east = 1.5 * N
      const old = depth(mesh, east)
      const vertices = a.array.slice(0, 3 * grid)
      const corner = depth(mesh, N)
      const outer = depth(mesh, N / 2)
      frame()
      expect(depth(mesh, east)).toBeLessThan(old * 0.75)
      expect(depth(mesh, east)).toBeGreaterThan(0.01)
      expect(depth(mesh, N / 2)).toBe(outer)
      expect(depth(mesh, N)).toBe(corner)
      expect(depth(mesh, 2 * N)).toBeLessThan(old * 0.75)
      expect(a.updateRanges).toHaveLength(0)
      upload()
      const version = a.version
      frame()
      expect(a.version).toBe(version)
      split()
      frame()
      expect(fullyCovered(group)).toBe(true)
      expect(depth(mesh, east)).toBeCloseTo(old, 1)
      expect(depth(mesh, 2.5 * N)).toBeLessThan(old * 0.75)
      expect(a.updateRanges).toEqual([{ start: 3 * grid, count: 12 * N }])
      expect(a.array.slice(0, 3 * grid)).toEqual(vertices)
      const child = patchMeshes(group).find((p) => addressOf(p).level === 2 && addressOf(p).i === 2 && addressOf(p).j === 0)!
      expect(child.visible).toBe(true)
      const initial = depth(child, east)
      for (let i = 0; i < 80; i++) frame()
      expect(depth(child, east)).toBeLessThan(initial * 0.75)
      expect(depth(child, 3.5 * N)).toBeCloseTo(initial, 1)
    } finally {
      close()
    }
  })
})
