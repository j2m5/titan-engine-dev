import { BufferAttribute, BufferGeometry, IcosahedronGeometry, Vector3 } from 'three'
import { SeededRandom } from '@/core/renderables/DetailedRingStreamingSystem/SeededRandom'
import { buildArchetypeGeometry } from '@/core/renderables/DetailedRingStreamingSystem/archetypes/ArchetypeGeometry'
import { ArchetypeShape, generateArchetypeParams } from '@/core/renderables/DetailedRingStreamingSystem/archetypes/ArchetypeShape'
import { buildCloseupGeometry } from '@/core/renderables/DetailedRingStreamingSystem/AsteroidCloseupGeometry'

function facePair() {
  const mesh = new BufferGeometry()
  mesh.setAttribute('position', new BufferAttribute(new Float32Array([
    0, 0, 2, 1, 0, 2, 0, 1, 2, 1, 1, 2
  ]), 3))
  mesh.setAttribute('normal', new BufferAttribute(new Float32Array([
    0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1
  ]), 3))
  mesh.setAttribute('surfaceData', new BufferAttribute(new Float32Array([
    0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0
  ]), 4))
  mesh.setIndex([0, 1, 2, 1, 3, 2])
  return mesh
}

it('shares the new edge vertices, preserves the coarse surface and interpolates its masks', () => {
  const base = facePair()
  const mesh = buildCloseupGeometry(base, 2)!
  const position = mesh.getAttribute('position')
  const normal = mesh.getAttribute('normal')
  const mask = mesh.getAttribute('surfaceData')
  const index = mesh.getIndex()!
  expect(position.count).toBe(25)
  expect(index.count).toBe(2 * 16 * 3)
  expect(mask.count).toBe(position.count)
  for (let i = 0; i < position.count; i++) {
    expect(position.getZ(i)).toBe(2)
    expect(normal.getZ(i)).toBe(1)
    expect(mask.getX(i)).toBe(position.getX(i))
    expect(mask.getY(i)).toBe(position.getY(i))
    expect(mask.getZ(i)).toBe(2)
  }
  for (let i = 0; i < index.count; i += 3) {
    const [a, b, c] = [0, 1, 2].map(j => new Vector3().fromBufferAttribute(position, index.getX(i + j)))
    expect(b.sub(a).cross(c.sub(a)).z).toBe(1 / 16)
  }
  expect(base.getIndex()!.count).toBe(6)
  expect(base.getAttribute('surfaceData').getZ(1)).toBe(0)
})

it('anchors a bounded, repeatable scree field to welded vertices on both sides of the surface', () => {
  const shape = new ArchetypeShape(generateArchetypeParams(new SeededRandom(17), 'fragment'))
  const source = buildArchetypeGeometry(shape, 7, 1)
  const mesh = buildCloseupGeometry(source, 1)!
  const offsets = mesh.getAttribute('scree')
  expect(offsets).toBeDefined()
  expect(offsets.array).toEqual(buildCloseupGeometry(source, 1)!.getAttribute('scree').array)
  const points = mesh.getAttribute('position')
  const anchors = new Set<string>()
  const rocks = new Map<string, number[]>()
  for (let i = 0; i < points.count; i++) {
    const key = [points.getX(i), points.getY(i), points.getZ(i)].join(',')
    if (!offsets.getW(i)) {
      anchors.add(key)
      continue
    }
    const heights = rocks.get(key) ?? []
    heights.push(offsets.getZ(i))
    rocks.set(key, heights)
  }
  expect(rocks.size).toBeGreaterThan(100)
  expect(mesh.getIndex()!.count / 3).toBeLessThan(41_000)
  for (const [anchor, heights] of rocks) {
    expect(anchors.has(anchor)).toBe(true)
    expect(Math.max(...heights)).toBeGreaterThan(0)
    expect(Math.min(...heights)).toBeLessThan(0)
  }
})

it('reuses topology only for matching faces and keeps output buffers independent', () => {
  const first = facePair()
  const a = buildCloseupGeometry(first, 1)!
  a.getAttribute('position').setX(0, 27)
  a.getAttribute('scree').setW(0, 1)
  a.getIndex()!.setX(0, 1)

  const next = facePair().translate(5, 0, 0)
  const b = buildCloseupGeometry(next, 2)!
  expect(b.getIndex()!.getX(0)).toBe(0)
  expect(b.getAttribute('position').getX(0)).toBe(5)
  expect(b.getAttribute('surfaceData').getZ(1)).toBe(2)
  expect(b.getAttribute('scree').getW(0)).toBe(0)
  next.setIndex([2, 1, 0, 2, 3, 1])
  const c = buildCloseupGeometry(next, 2)!
  expect(c.getIndex()!.getX(0)).toBe(2)
  expect(c.getAttribute('position').getY(4)).toBe(0.5)
})

it('rejects invalid faces before narrowing their vertex indices to 16 bits', () => {
  const mesh = facePair()
  mesh.setIndex([1, 65536, 2])
  expect(buildCloseupGeometry(mesh, 1)).toBeNull()
  mesh.setIndex([1, 0, 2, 3])
  expect(buildCloseupGeometry(mesh, 1)).toBeNull()
})

it('leaves incompatible and oversized replacement geometry on the original stream', () => {
  expect(buildCloseupGeometry(new IcosahedronGeometry(1, 1), 1)).toBeNull()
  const base = facePair()
  base.setIndex(new BufferAttribute(new Uint16Array(3 * 50000), 1))
  expect(buildCloseupGeometry(base, 1)).toBeNull()
})
