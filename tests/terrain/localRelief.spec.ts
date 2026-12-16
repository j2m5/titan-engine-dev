import { describe, expect, it, vi } from 'vitest'
import { BufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicMaterial, Object3D, ShaderMaterial, Vector2, Vector3 } from 'three'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { TerrainHeightField, CLEARANCE_MARGIN_METERS } from '@/core/terrain/TerrainHeightField'
import { MIDBAND_DEFAULTS } from '@/core/terrain/midbandParams'
import {
  coverageReady,
  forEachWantedDescendant,
  nodeKeyOf,
  selectTerrainNodes,
  terrainNodeKey
} from '@/core/terrain/terrainQuadtreeSelect'
import { allocatePatchArrays, buildTerrainPatchArrays } from '@/core/terrain/terrainPatchGeometry'
import { cubeFaceDirection } from '@/core/terrain/cubeSphere'
import { detailWrapFor } from '@/core/terrain/detailWrap'
import { ResidentTerrainFloor } from '@/core/terrain/ResidentTerrainFloor'
import { TerrainBoulders } from '@/core/terrain/TerrainBoulders'
import { boulderObstaclesFor } from '@/core/terrain/TerrainBoulderObstacles'

const unit = toThreeJSUnits(0.001)
const ground = (radiusKm: number, active = true) =>
  new TerrainHeightField({ width: 16, height: 8, minMeters: 0, maxMeters: 0, data: new Uint16Array(128) }, radiusKm, {
    ...MIDBAND_DEFAULTS,
    midbandStrength: 0,
    bedrockStrength: 0.3,
    landform: active ? 'aeolian' : 'none',
    landformSeed: 8
  })

describe('local refinement for low flight', () => {
  it('filters the abrupt side change at ridgeline crests for shading without rounding the geometry', () => {
    const f = new TerrainHeightField(
      { width: 16, height: 8, minMeters: 0, maxMeters: 0, data: new Uint16Array(128) },
      3390,
      { ...MIDBAND_DEFAULTS, midbandFlat: 1, bedrockStrength: 0.3, landform: 'aeolian', landformSeed: 8 }
    )
    const fresh = () => ({ heightMeters: 0, tiltE: 0, tiltN: 0, envelope: 0, octaveWeightSum: 0, mapSlopeScale: 0 })
    const raw = fresh(),
      shaded = fresh(),
      parent = fresh(),
      standalone = fresh(),
      dir = new Vector3(),
      uv = new Vector2()
    let jump = 0,
      filtered = 0,
      energy = 0,
      shadedEnergy = 0
    for (let i = 0; i <= 1600; i++) {
      dir.set(1, 0.013, (5 * i) / 3390000).normalize()
      f.dirToUv(dir, uv)
      const last = raw.tiltE,
        lastFiltered = shaded.tiltE
      f.midbandSample(dir, uv.x, uv.y, 0, raw, f.vertexStepMeters(10))
      f.midbandSample(dir, uv.x, uv.y, 0, shaded, f.vertexStepMeters(10), true, f.vertexStepMeters(9), parent, true)
      f.midbandSample(dir, uv.x, uv.y, 0, standalone, f.vertexStepMeters(9), true, -1, null, true)
      expect(parent).toEqual(standalone)
      expect(shaded.heightMeters).toBe(raw.heightMeters)
      energy += raw.tiltE ** 2
      shadedEnergy += shaded.tiltE ** 2
      if (i === 0) continue
      jump = Math.max(jump, Math.abs(raw.tiltE - last))
      filtered = Math.max(filtered, Math.abs(shaded.tiltE - lastFiltered))
    }
    expect(jump).toBeGreaterThan(0.1)
    expect(filtered).toBeLessThan(0.28 * jump)
    expect(shadedEnergy).toBeGreaterThan(0.55 * energy)
  })

  it('distinguishes all high bits of cells across faces and levels, even on L12', () => {
    const keys = new Set<number>()
    for (let face = 0; face < 6; face++) {
      for (let level = 9; level <= 12; level++) {
        const n = 1 << level
        for (let i = 0; i < n; i += 512)
          for (let j = 0; j < n; j += 512) {
            const key = nodeKeyOf(face, level, i, j)
            expect(key).toBeGreaterThanOrEqual(0)
            expect(keys.has(key)).toBe(false)
            keys.add(key)
          }
      }
    }
  })

  it('refines a visible region by at most two near levels on a rapid descent', () => {
    const field = ground(3390)
    // All four sides of a patch corner need refinement. A distant branch
    // must not delay the finer mesh under the camera.
    for (const [level, next] of [
      [1, 3],
      [3, 5],
      [5, 7],
      [7, 9],
      [8, 10],
      [10, 12],
      [12, 12]
    ]) {
      const shown = new Set<number>()
      for (const i of [-1, 0])
        for (const j of [-1, 0]) {
          shown.add(nodeKeyOf(0, level, 2 ** (level - 1) + i, 2 ** (level - 1) + j))
        }
      const { leaves } = selectTerrainNodes({
        field,
        frustumLocal: null,
        cameraLocal: new Vector3(toThreeJSUnits(3390.05), 0, 0),
        splitPixels: 6,
        mergeFactor: 0.7,
        currentlySplit: new Set(),
        isPatchVisible: (key) => shown.has(key),
        fovYRadians: 0.87,
        screenHeight: 900
      })
      const under = leaves.filter((a) => a.face === 0 && a.i === 2 ** (a.level - 1) && a.j === a.i)
      expect(under.map((a) => a.level)).toEqual([next])
      expect(leaves.reduce((sum, a) => sum + 4 ** -a.level, 0)).toBe(6)
    }
  })

  it('requires all four children before releasing their L11 parent', () => {
    const parent = { face: 4, level: 11, i: 1850, j: 1507 }
    const children = Array.from({ length: 4 }, (_, k) => ({
      face: 4,
      level: 12,
      i: parent.i * 2 + (k & 1),
      j: parent.j * 2 + (k >> 1)
    }))
    const wanted = new Map(children.map((c) => [terrainNodeKey(c), c]))
    const ready = new Set([...wanted.keys()].slice(0, 3))
    expect(coverageReady(parent, wanted, (k) => ready.has(k))).toBe(false)
    ready.add(terrainNodeKey(children[3]))
    expect(coverageReady(parent, wanted, (k) => ready.has(k))).toBe(true)
    const shown = new Set<number>()
    forEachWantedDescendant(parent, wanted, (key) => shown.add(key))
    expect(shown).toEqual(ready)
  })

  it.each([
    [3390, 12],
    [1736, 11],
    [470, 10],
    [6371, 12]
  ])('refines only within reach on radius %i km', (radius, deepest) => {
    const field = ground(radius)
    const select = (height: number) =>
      selectTerrainNodes({
        field,
        frustumLocal: null,
        cameraLocal: new Vector3(toThreeJSUnits(radius) + height * unit, 0, 0),
        splitPixels: 6,
        mergeFactor: 0.7,
        currentlySplit: new Set(),
        fovYRadians: 0.87,
        screenHeight: 900
      }).leaves
    const near = select(180)
    expect(Math.max(...near.map((n) => n.level))).toBe(deepest)
    expect(near.filter((n) => n.level > 10).length).toBeLessThan(112)
    expect(Math.max(...select(25000).map((n) => n.level))).toBeLessThanOrEqual(10)
    expect(ground(radius, false).maxDetailLevel).toBe(10)
  })

  it.each([11, 12])('evaluates a shared vertex only once when both levels resolve the full field on L%i', (level) => {
    const f = ground(3390)
    const samples = vi.spyOn(f.bedrock!.landforms!, 'addSample')
    const a = allocatePatchArrays(64, true)
    buildTerrainPatchArrays(f, 0, 813, 123, level, 64, 0, detailWrapFor(undefined), a, true)
    // One point for the RTC centre, then the 65 × 65 grid.
    expect(samples).toHaveBeenCalledTimes(65 * 65 + 1)
    let midEdge = 0
    for (let y = 0; y <= 64; y += 2)
      for (let x = 0; x <= 64; x++) {
        const k = y * 65 + x
        if (x % 2 === 0) {
          expect(a.morph!.midShades[2 * k]).toBe(a.midShades![2 * k])
          expect(a.morph!.midTilts[3 * k]).toBe(a.midTilts![3 * k])
          expect(a.morph!.midTilts[3 * k + 1]).toBe(a.midTilts![3 * k + 1])
        } else midEdge = Math.max(midEdge, Math.abs(a.morph!.midShades[2 * k] - a.midShades![2 * k]))
      }
    expect(midEdge).toBeGreaterThan(1e-4)
  })

  it('uses the settled L10 floor while waiting for L12 without placing fallback rocks', () => {
    const field = ground(3390)
    const parent = new ShaderMaterial()
    const owner = {}
    const layer = new TerrainBoulders(new Object3D(), owner, field, parent, 1)
    const floor = boulderObstaclesFor(owner)!.floor
    const a = allocatePatchArrays(64, true)
    const { center } = buildTerrainPatchArrays(field, 0, 511, 511, 10, 64, 0, detailWrapFor(undefined), a, true)
    const geometry = new InstancedBufferGeometry().setAttribute('position', new BufferAttribute(a.positions, 3))
    geometry.computeBoundingSphere()
    const mesh = new Mesh(geometry, parent)
    mesh.position.copy(center)
    const patch = { address: { face: 0, level: 10, i: 511, j: 511 }, handle: { mesh, geometry }, morph: 0, target: 0 as const }
    const eye = center.clone().multiplyScalar(1 + 35 * unit / center.length())
    try {
      expect(field.maxDetailLevel).toBe(12)
      for (let frame = 0; frame < 16; ++frame) layer.update([patch], eye, frame)
      expect(floor.radiusAt(eye)).toBeDefined()
      expect(layer.count).toBe(0)
      layer.update([{ ...patch, morph: 0.2 }], eye, 17)
      expect(floor.radiusAt(eye)).toBeUndefined()
    } finally {
      layer.dispose()
      geometry.dispose()
      parent.dispose()
    }
  })

  it.each([10, 11, 12])('matches the actual triangles for a camera on level %i', (level) => {
    const f = ground(3390),
      n = 2 ** level
    const i = n / 2 + 131,
      j = n / 2 + (level === 10 ? 311 : 622)
    const a = allocatePatchArrays(64, true)
    const { center } = buildTerrainPatchArrays(f, 0, i, j, level, 64, 0, detailWrapFor(undefined), a, true)
    const geometry = new InstancedBufferGeometry().setAttribute('position', new BufferAttribute(a.positions, 3))
    const mesh = new Mesh(geometry, new MeshBasicMaterial())
    mesh.position.copy(center)
    const floor = new ResidentTerrainFloor(f.maxDetailLevel)
    floor.add({ address: { face: 0, level, i, j }, handle: { mesh, geometry }, morph: 0, target: 0 })
    try {
      const vertex = (k: number) => new Vector3().fromArray(a.positions, k * 3).add(center)
      for (let y = 1; y < 63; y += 7)
        for (let x = 1; x < 63; x += 7) {
          const k = y * 65 + x
          const p = vertex(k)
            .add(vertex(k + 1))
            .add(vertex(k + 66))
            .multiplyScalar(1 / 3)
          const d = p.clone().normalize()
          const actual = floor.radiusAt(d)!
          expect(actual).toBeDefined()
          expect((actual - p.length()) / unit).toBeCloseTo(CLEARANCE_MARGIN_METERS, 3)
          const safe = f.surfaceRadiusUnits(d) + (CLEARANCE_MARGIN_METERS + f.sagMeters(d)) * unit
          expect((safe - actual) / unit).toBeGreaterThan(-0.02)
          expect(f.collisionRadiusUpperBoundUnits(d, d)).toBeGreaterThanOrEqual(safe)
          expect((f.collisionRadiusUpperBoundUnits(d, d) - safe) / unit).toBeLessThan(0.01)
        }
      const d = cubeFaceDirection(0, (2 * (i + 0.2)) / n - 1, (2 * (j + 0.1)) / n - 1, new Vector3())
      const groundRadius = floor.radiusAt(d)!
      const hit = floor.sweep(
        d.clone().multiplyScalar(groundRadius + 15 * unit),
        d.clone().multiplyScalar(groundRadius - 15 * unit),
        new Vector3()
      )
      expect(hit).toBeCloseTo(0.5, 5)
    } finally {
      geometry.dispose()
      mesh.material.dispose()
    }
  })
})
