import { BufferAttribute, BufferGeometry } from 'three'

// One disk covers the visible spherical cap. A denser centre resolves individual
// swells. Rings extend beyond the geometric horizon even between two spokes.
const RINGS = 208
const SPOKES = 312
const SPACING = 7

export function gridAltitudeLimit(radiusMeters: number): number {
  return Math.min(1800, radiusMeters * 0.015)
}

export function createWaterGrid(radiusMeters: number): BufferGeometry {
  const count = 1 + RINGS * SPOKES
  const positions = new Float32Array(count * 3)
  const indices = new Uint16Array((2 * RINGS - 1) * SPOKES * 3)
  const reach = 1.12 * Math.sqrt(2 * radiusMeters * gridAltitudeLimit(radiusMeters))
  const rate = Math.log1p(reach / SPACING) / RINGS
  const angle = 2 * Math.PI / SPOKES
  let cursor = 0

  // Store tangent coordinates in metres (x,z) and the sampling interval (y).
  // Outer geometry first so nearer crests composite over the background.
  positions[1] = Math.expm1(rate) * SPACING
  for (let ring = RINGS; ring > 0; --ring) {
    const radius = Math.expm1(rate * ring) * SPACING
    const pitch = Math.max(radius * angle, rate * (radius + SPACING))
    const offset = 1 + (ring - 1) * SPOKES
    for (let i = 0; i < SPOKES; ++i) {
      const current = offset + i
      const next = offset + (i + 1) % SPOKES
      positions[current * 3] = radius * Math.cos(i * angle)
      positions[current * 3 + 1] = pitch
      positions[current * 3 + 2] = radius * Math.sin(i * angle)
      indices[cursor++] = ring === 1 ? 0 : current - SPOKES
      indices[cursor++] = current
      indices[cursor++] = next
      if (ring > 1) {
        indices[cursor++] = current - SPOKES
        indices[cursor++] = next
        indices[cursor++] = next - SPOKES
      }
    }
  }

  const geometry = new BufferGeometry()
  const position = new BufferAttribute(positions, 3)
  geometry.setAttribute('position', position)
  // Same program/VAO layout as the remote patches. The disk takes its centre
  // from per-body uniforms, so no additional attribute buffers are needed.
  geometry.setAttribute('patchCenter', position)
  geometry.setAttribute('detailOrigin', position)
  geometry.setIndex(new BufferAttribute(indices, 1))
  return geometry
}
