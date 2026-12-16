import { describe, expect, it, vi } from 'vitest'
import {
  BufferAttribute,
  InstancedMesh,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  Object3D,
  PerspectiveCamera,
  ShaderMaterial,
  Texture,
  Uniform,
  Vector3,
  type WebGLRenderer,
  WebGLRenderTarget
} from 'three'
import { TerrainBoulderMaterial } from '@/core/materials/TerrainBoulderMaterial'
import { createBoulderGeometry } from '@/core/terrain/boulderGeometry'
import { BOULDER_CAPACITY, TerrainBoulders } from '@/core/terrain/TerrainBoulders'
import { TerrainHeightField } from '@/core/terrain/TerrainHeightField'
import { MIDBAND_DEFAULTS } from '@/core/terrain/midbandParams'
import { boulderObstaclesFor } from '@/core/terrain/TerrainBoulderObstacles'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import type { TerrainSurfacePatch } from '@/core/terrain/TerrainPatchGroup'

it('shares streamed surface uniforms and follows define additions and removals', () => {
  const parent = new ShaderMaterial({
    uniforms: { diffuseMap: new Uniform(null) },
    defines: { USE_SLOPE: true, USE_TERRAIN_DETAIL: true }
  })
  const material = new TerrainBoulderMaterial(parent)
  expect(material.fragmentShader).toBe(parent.fragmentShader)
  expect(material.uniforms.diffuseMap).toBe(parent.uniforms.diffuseMap)
  expect(material.defines.USE_SLOPE).toBeUndefined()
  expect(material.defines.USE_TERRAIN_DETAIL).toBe(true)
  parent.uniforms.diffuseMap.value = new Texture()
  parent.defines.USE_SUN_TINT = true
  material.sync(parent)
  expect(material.uniforms.diffuseMap.value).toBe(parent.uniforms.diffuseMap.value)
  expect(material.defines.USE_SUN_TINT).toBe(true)
  delete parent.defines.USE_TERRAIN_DETAIL
  material.sync(parent)
  expect(material.defines.USE_TERRAIN_DETAIL).toBeUndefined()
  material.dispose()
  expect(parent.uniforms.diffuseMap.value).toBeInstanceOf(Texture)
  parent.uniforms.diffuseMap.value.dispose()
  parent.dispose()
})

describe('bounded boulder geometry and lifecycle', () => {
  it('reveals opaque cliff slabs from their attachments and keeps the collision hull on the rendered surface', () => {
    const unit = toThreeJSUnits(0.001),
      host = new Object3D(),
      actor = {},
      parent = new ShaderMaterial()
    const field = new TerrainHeightField(
      { width: 8, height: 4, minMeters: 0, maxMeters: 0, data: new Uint16Array(32) },
      3390
    )
    vi.spyOn(field, 'bedrockLedgeCoverage').mockReturnValue(1)
    const geometry = new InstancedBufferGeometry()
    const positions = new Float32Array(65 * 65 * 3)
    for (let y = 0; y <= 64; y++)
      for (let x = 0; x <= 64; x++)
        positions.set([x * 40 * unit, (32 - y) * 40 * unit, -y * 40 * unit], 3 * (y * 65 + x))
    geometry.setAttribute('position', new BufferAttribute(positions, 3))
    geometry.computeBoundingSphere()
    const mesh = new Mesh(geometry, parent)
    mesh.position.y = toThreeJSUnits(3390)
    const patch: TerrainSurfacePatch = {
      address: { face: 2, level: field.maxDetailLevel, i: 511, j: 511 },
      handle: { mesh, geometry },
      morph: 0,
      target: 0
    }
    const camera = mesh.position.clone().add(new Vector3(1250, 80, -1250).multiplyScalar(unit))
    const layer = new TerrainBoulders(host, actor, field, parent, 1)
    const obstacles = boulderObstaclesFor(actor)!
    const matrix = new Matrix4(),
      point = new Vector3()
    const sample = (elapsed: number) => {
      layer.update([patch], camera, elapsed)
      const sizes: number[] = []
      for (const item of host.children[0].children) {
        if (!(item instanceof InstancedMesh)) continue
        const state = item.geometry.getAttribute('boulderState')
        for (let i = 0; i < item.count; ++i) {
          expect(state.getX(i)).toBe(1)
          item.getMatrixAt(i, matrix)
          const center = new Vector3().setFromMatrixPosition(matrix).add(item.parent!.position)
          sizes.push(matrix.getMaxScaleOnAxis() / unit)
          const hull = obstacles.ledges.find(({ planes }) => planes.every((p) => p.distanceToPoint(center) < 0))
          expect(hull).toBeDefined()
          const positions = item.geometry.getAttribute('position')
          for (let j = 0; j < positions.count; j += 137) {
            point.fromBufferAttribute(positions, j).applyMatrix4(matrix).add(item.parent!.position)
            expect(
              obstacles.ledges.some(({ planes }) => planes.every((p) => p.distanceToPoint(point) < 0.0002 * unit))
            ).toBe(true)
          }
        }
      }
      expect(sizes.length).toBe(obstacles.ledges.length)
      return sizes
    }
    try {
      for (let frame = 0; frame < 8; ++frame) layer.update([patch], camera, 0)
      const emerging = sample(0.275)
      const settled = sample(1)
      expect(settled.length).toBeGreaterThan(20)
      expect(Math.max(...settled)).toBeGreaterThan(20)
      expect(Math.max(...emerging) * 2).toBeCloseTo(Math.max(...settled), 4)
      // Even at rest the outer edge of the budget has a sub-minimum shelf.
      expect(Math.min(...settled)).toBeLessThan(16 * 0.72)
    } finally {
      layer.dispose()
      geometry.dispose()
      parent.dispose()
    }
  })

  it('keeps smaller broken fragments in groups beside their parent and gives priority to big rocks at a distance', () => {
    const unit = toThreeJSUnits(0.001),
      host = new Object3D(),
      actor = {},
      parent = new ShaderMaterial()
    const field = new TerrainHeightField(
      { width: 8, height: 4, minMeters: 0, maxMeters: 0, data: new Uint16Array(32) },
      3390,
      { ...MIDBAND_DEFAULTS, landform: 'aeolian', bedrockStrength: 0.35 }
    )
    vi.spyOn(field, 'debrisCoverage').mockReturnValue(0.7)
    const geometry = new InstancedBufferGeometry()
    const positions = new Float32Array(65 * 65 * 3)
    for (let y = 0; y <= 64; y++)
      for (let x = 0; x <= 64; x++) positions.set([x * 20 * unit, 0, -y * 20 * unit], 3 * (y * 65 + x))
    geometry.setAttribute('position', new BufferAttribute(positions, 3))
    geometry.computeBoundingSphere()
    const mesh = new Mesh(geometry, parent)
    mesh.position.y = toThreeJSUnits(3390)
    const patch: TerrainSurfacePatch = {
      address: { face: 2, level: field.maxDetailLevel, i: 511, j: 511 },
      handle: { mesh, geometry },
      morph: 0,
      target: 0
    }
    const camera = mesh.position.clone().add(new Vector3(640, 18, -640).multiplyScalar(unit))
    const layer = new TerrainBoulders(host, actor, field, parent, 1)
    const stones = () => boulderObstaclesFor(actor)!.spheres
    try {
      for (let frame = 0; frame < 40; frame++) layer.update([patch], camera, frame / 30)
      const group = host.children[0]
      let clipped = 0
      const matrix = new Matrix4()
      for (const item of group.children) {
        if (!(item instanceof InstancedMesh) || item.count === 0) continue
        if (item.material.name === 'Boulder contact') {
          expect(item.renderOrder).toBe(1)
          continue
        }
        expect(item.renderOrder).toBe(2)
        const state = item.geometry.getAttribute('boulderState')
        expect(state.itemSize).toBe(3)
        for (let i = 0; i < item.count; ++i) {
          item.getMatrixAt(i, matrix)
          // Local y = -burial is exactly the flat supporting triangle.
          const y = group.position.y + matrix.elements[13] - matrix.elements[5] * state.getZ(i)
          expect(Math.abs(y - mesh.position.y) / unit).toBeLessThan(0.001)
          clipped++
        }
      }
      expect(clipped).toBe(stones().length)
      const fragments = stones().filter((s) => s.radius < 2.45 * unit)
      const blocks = stones().filter((s) => s.radius >= 2.45 * unit)
      expect(fragments.length).toBeGreaterThan(30)
      expect(stones().length).toBeLessThanOrEqual(BOULDER_CAPACITY)
      for (const fragment of fragments) {
        expect(fragment.center.y).toBeGreaterThan(mesh.position.y)
        expect(fragment.center.y).toBeLessThan(mesh.position.y + 0.12 * unit)
        expect(blocks.some((b) => b.center.distanceTo(fragment.center) < 6 * unit)).toBe(true)
      }
      camera.y += 670 * unit
      layer.update([patch], camera, 1.5)
      expect(stones().length).toBeGreaterThan(100)
      expect(stones().every((s) => s.radius >= 2.45 * unit)).toBe(true)
    } finally {
      layer.dispose()
      geometry.dispose()
      parent.dispose()
    }
  })

  it('fills all four sides of a patch junction first and fades before the instance budget cuts off', () => {
    const unit = toThreeJSUnits(0.001),
      host = new Object3D(),
      actor = {},
      parent = new ShaderMaterial()
    const field = new TerrainHeightField(
      { width: 8, height: 4, minMeters: 0, maxMeters: 0, data: new Uint16Array(32) },
      3390
    )
    vi.spyOn(field, 'bedrockTalusCoverage').mockReturnValue(1)
    const geometry = new InstancedBufferGeometry()
    const positions = new Float32Array(65 * 65 * 3)
    for (let y = 0; y <= 64; y++)
      for (let x = 0; x <= 64; x++) positions.set([x * 40 * unit, 0, -y * 40 * unit], 3 * (y * 65 + x))
    geometry.setAttribute('position', new BufferAttribute(positions, 3))
    geometry.computeBoundingSphere()
    const patches: TerrainSurfacePatch[] = []
    for (const i of [511, 512])
      for (const j of [511, 512]) {
        const mesh = new Mesh(geometry, parent)
        mesh.position.set((i - 512) * 2560 * unit, toThreeJSUnits(3390), (512 - j) * 2560 * unit)
        patches.push({ address: { face: 2, level: 10, i, j }, handle: { mesh, geometry }, morph: 0, target: 0 })
      }
    const camera = new Vector3(0, toThreeJSUnits(3390) + 60 * unit, 0)
    const layer = new TerrainBoulders(host, actor, field, parent, 2)
    const obstacles = boulderObstaclesFor(actor)!
    try {
      layer.update(patches, camera, 0)
      const close = obstacles.spheres.filter((s) => s.center.distanceTo(camera) < 250 * unit)
      expect(new Set(close.map((s) => Number(s.center.x > 0) + 2 * Number(s.center.z > 0))).size).toBe(4)
      for (let frame = 1; frame < 88; ++frame) layer.update(patches, camera, frame / 30)
      expect(layer.count).toBe(BOULDER_CAPACITY)
      let faded = 0,
        solid = 0
      for (const item of host.children[0].children) {
        if (!(item instanceof InstancedMesh) || item.count === 0) continue
        const state = item.geometry.getAttribute('boulderState')
        for (let i = 0; i < item.count; ++i) {
          if (state.getX(i) < 0.1) faded++
          if (state.getX(i) === 1) solid++
        }
      }
      expect(faded).toBeGreaterThan(10)
      expect(solid).toBeGreaterThan(BOULDER_CAPACITY)
    } finally {
      layer.dispose()
      geometry.dispose()
      parent.dispose()
    }
  })

  it('prepares the first rock draw during approach, once per loaded shader, and restores the active target', () => {
    const host = new Object3D(),
      camera = new PerspectiveCamera()
    const parent = new ShaderMaterial({ defines: { USE_TERRAIN_DETAIL: 1 }, uniforms: { uSteepGate: new Uniform(0) } })
    const field = new TerrainHeightField(
      { width: 8, height: 4, minMeters: 0, maxMeters: 0, data: new Uint16Array(32) },
      3390
    )
    const previous = new WebGLRenderTarget(4, 4)
    const renderer = {
      extensions: { has: vi.fn().mockReturnValue(true) },
      getRenderTarget: () => previous,
      getActiveCubeFace: () => 3,
      getActiveMipmapLevel: () => 2,
      setRenderTarget: vi.fn(),
      compile: vi.fn()
    }
    const layer = new TerrainBoulders(host, {}, field, parent, 1, renderer as unknown as WebGLRenderer)
    const fly = (km: number) => layer.update([], new Vector3(toThreeJSUnits(3390 + km), 0, 0), 0, camera)
    try {
      fly(85)
      parent.uniforms.uSteepGate.value = 1
      fly(1400)
      expect(renderer.compile).not.toHaveBeenCalled()
      fly(85)
      fly(65)
      expect(renderer.compile).toHaveBeenCalledExactlyOnceWith(host.children[0], camera)
      expect(renderer.setRenderTarget).toHaveBeenLastCalledWith(previous, 3, 2)
      expect(layer.count).toBe(0)
      parent.defines.USE_REGOLITH = true
      parent.needsUpdate = true
      fly(55)
      expect(renderer.compile).toHaveBeenCalledTimes(2)
      renderer.extensions.has.mockReturnValue(false)
      parent.defines.USE_SUN_TINT = true
      parent.needsUpdate = true
      fly(35)
      expect(renderer.compile).toHaveBeenCalledTimes(2)
      layer.dispose()
      fly(20)
      expect(renderer.compile).toHaveBeenCalledTimes(2)
    } finally {
      layer.dispose()
      parent.dispose()
      previous.dispose()
    }
  })

  it('keeps placement deterministic through eviction and suppresses morphing or hidden patches', () => {
    const unit = toThreeJSUnits(0.001),
      host = new Object3D(),
      actor = {},
      parent = new ShaderMaterial()
    const field = new TerrainHeightField(
      { width: 8, height: 4, minMeters: 0, maxMeters: 0, data: new Uint16Array(32) },
      3390
    )
    vi.spyOn(field, 'bedrockTalusCoverage').mockReturnValue(1)
    const geometry = new InstancedBufferGeometry(),
      positions = new Float32Array(65 * 65 * 3)
    for (let y = 0; y <= 64; y++)
      for (let x = 0; x <= 64; x++) positions.set([x * 40 * unit, 0, -y * 40 * unit], 3 * (y * 65 + x))
    geometry.setAttribute('position', new BufferAttribute(positions, 3))
    geometry.computeBoundingSphere()
    const mesh = new Mesh(geometry, parent)
    mesh.position.set(0, toThreeJSUnits(3390), 0)
    const patch: TerrainSurfacePatch = {
      address: { face: 2, level: 10, i: 511, j: 511 },
      handle: { mesh, geometry },
      morph: 0,
      target: 0
    }
    const camera = mesh.position.clone().add(new Vector3(1280, 200, -1280).multiplyScalar(unit))
    const layer = new TerrainBoulders(host, actor, field, parent, 1)
    const update = (p: TerrainSurfacePatch, offset: number) => {
      for (let frame = 0; frame < 40; frame++) layer.update([p], camera, offset + frame / 60)
    }
    update(patch, 0)
    const first = boulderObstaclesFor(actor)!.spheres.map((s) => s.center.toArray())
    expect(first.length).toBeGreaterThan(100)
    expect(first.length).toBeLessThanOrEqual(2048)
    // A group reserves the full capacity for each shape. Upload only its own active prefix.
    for (const item of host.children[0].children) {
      if (!(item instanceof InstancedMesh) || item.count === 0) continue
      for (const attribute of [item.instanceMatrix, item.geometry.getAttribute('boulderState')]) {
        expect(attribute.updateRanges).toEqual([{ start: 0, count: attribute.itemSize * item.count }])
      }
    }
    layer.update([{ ...patch, morph: 0.5 }], camera, 1)
    expect(layer.count).toBe(0)
    expect(boulderObstaclesFor(actor)!.spheres).toHaveLength(0)
    layer.hide()
    update(patch, 2)
    expect(boulderObstaclesFor(actor)!.spheres.map((s) => s.center.toArray())).toEqual(first)
    mesh.visible = false
    layer.update([patch], camera, 3)
    expect(layer.count).toBe(0)
    layer.dispose()
    geometry.dispose()
    parent.dispose()
  })
  it('puts faceted ice blocks on a glacial field with the same four instance draws', () => {
    const host = new Object3D(), parent = new ShaderMaterial()
    const field = new TerrainHeightField(
      { width: 8, height: 4, minMeters: 0, maxMeters: 0, data: new Uint16Array(32) },
      1561,
      { ...MIDBAND_DEFAULTS, landform: 'ice-ridges', bedrockStrength: 0.25 }
    )
    const layer = new TerrainBoulders(host, {}, field, parent, 1)
    try {
      const meshes = host.children[0].children.slice(0, 4) as InstancedMesh[]
      expect(meshes).toHaveLength(4)
      for (let i = 0; i < meshes.length; i++) {
        const rock = createBoulderGeometry(i), ice = createBoulderGeometry(i, true)
        const points = meshes[i].geometry.getAttribute('position').array
        expect(points).toEqual(ice.getAttribute('position').array)
        expect(points).not.toEqual(rock.getAttribute('position').array)
        expect(ice.getIndex()!.count).toBe(rock.getIndex()!.count)
        ice.dispose()
        rock.dispose()
      }
    } finally {
      layer.dispose()
      parent.dispose()
    }
  })

  it.each([false, true])('makes four watertight shapes inside the proxy radius (ice %s)', (ice) => {
    const shapes = Array.from({ length: 4 }, (_, i) => createBoulderGeometry(i, ice))
    expect(new Set(shapes.map((g) => JSON.stringify(Array.from(g.getAttribute('position').array)))).size).toBe(4)
    for (const geometry of shapes) {
      const p = geometry.getAttribute('position'),
        n = geometry.getAttribute('normal')
      for (let i = 0; i < p.count; i++) {
        const v = new Vector3().fromBufferAttribute(p, i),
          normal = new Vector3().fromBufferAttribute(n, i)
        expect(v.length()).toBeLessThanOrEqual(1.5)
        expect(normal.length()).toBeCloseTo(1)
        expect(v.dot(normal)).toBeGreaterThan(0)
      }
      geometry.dispose()
    }
  })
  it.each([false, true])('joins faces and varies the silhouette from slabs to blocks (ice %s)', (ice) => {
    const heights: number[] = []
    for (let variant = 0; variant < 4; ++variant) {
      const shape = createBoulderGeometry(variant, ice)
      try {
        const points = shape.getAttribute('position')
        const indices = shape.getIndex()
        expect(indices).not.toBeNull()
        expect(points.count).toBeLessThan(240) // previous unindexed 80-face mesh
        const edges = new Map<number, number>()
        const a = new Vector3(),
          b = new Vector3(),
          c = new Vector3()
        for (let i = 0; i < indices!.count; i += 3) {
          a.fromBufferAttribute(points, indices!.getX(i))
          b.fromBufferAttribute(points, indices!.getX(i + 1))
          c.fromBufferAttribute(points, indices!.getX(i + 2))
          expect(b.sub(a).cross(c.sub(a)).dot(a)).toBeGreaterThan(1e-5)
          for (let j = 0; j < 3; j++) {
            const from = indices!.getX(i + j)
            const to = indices!.getX(i + ((j + 1) % 3))
            const edge = from * points.count + to
            edges.set(edge, (edges.get(edge) ?? 0) + 1)
          }
        }
        // Every edge has exactly one reverse, with the same endpoint normals.
        expect(edges.size).toBe(indices!.count)
        for (const edge of edges.keys()) {
          if (!edges.has((edge % points.count) * points.count + Math.floor(edge / points.count)))
            throw new Error('Open boulder mesh')
        }
        shape.computeBoundingBox()
        const { min, max } = shape.boundingBox!
        expect(min.y).toBeLessThan(-0.2)
        expect(max.y).toBeGreaterThan(0.25)
        heights.push(max.y / Math.max(max.x - min.x, max.z - min.z))
      } finally {
        shape.dispose()
      }
    }
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(0.18)
  })

  it('releases collision registration and meshes with the layer', () => {
    const host = new Object3D(),
      actor = {},
      parent = new ShaderMaterial()
    const field = new TerrainHeightField(
      { width: 8, height: 4, minMeters: 0, maxMeters: 0, data: new Uint16Array(32) },
      3390
    )
    const layer = new TerrainBoulders(host, actor, field, parent, 1)
    expect(boulderObstaclesFor(actor)).toBeDefined()
    expect(host.children.length).toBe(1)
    layer.hide()
    expect(boulderObstaclesFor(actor)?.spheres).toHaveLength(0)
    layer.dispose()
    expect(boulderObstaclesFor(actor)).toBeUndefined()
    expect(host.children).toHaveLength(0)
    parent.dispose()
  })
})
