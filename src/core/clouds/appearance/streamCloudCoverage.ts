import type { CloudPattern } from '../CloudConfig'
import { compileCloudByteCoverage } from './cloudByteCoverage'
import type { CloudImageTile, createCloudImageTileReader } from './cloudImageTiles'

/** Decode native tiles before area averaging. Destination boundaries use global
 * coordinates; each texel sums source samples in exactly the synchronous order.
 */
export function* streamCloudCoverage(
  reader: ReturnType<typeof createCloudImageTileReader>,
  dw: number,
  dh: number,
  pattern: Extract<CloudPattern, { kind: 'mask' | 'appearance' }>
): Generator<void, Uint8Array> {
  const { width: sw, height: sh } = reader
  const output = new Uint8Array(dw * dh)
  const decode = compileCloudByteCoverage(new Uint8Array(0), pattern, reader.space)
  const bw = sw / dw,
    bh = sh / dh
  const aligned = Number.isInteger(bw) && bw >= 1 && Number.isInteger(bh) && bh >= 1
  // Leave room for the two fractional boundary samples. Integral production
  // maps use full 1024x16 native reads, with several destination rows per tile.
  const columns = Math.max(1, Math.floor((aligned ? 1024 : 1023) / bw))
  const rows = Math.max(1, Math.floor((aligned ? 16 : 15) / bh))
  const overlap = (a: number, b: number, c: number) => Math.max(0, Math.min(b, c + 1) - Math.max(a, c))
  // Whole source blocks make up nearly all production maps. Keep the
  // hot loop outside the resumable generator and visit samples in the
  // original order, including for a reader with negative row stride.
  const reduceAligned = (tile: CloudImageTile, x0: number, x1: number, y0: number, y1: number) => {
    const { bytes, offset, rowStride } = tile
    for (let y = y0; y < y1; y++) {
      const row = offset + (y - y0) * bh * rowStride
      for (let x = x0; x < x1; x++) {
        const first = row + (x - x0) * bw * 4
        let sum = 0
        for (let j = 0; j < bh; j++) {
          const base = first + j * rowStride
          for (let i = 0; i < bw; i++) sum += decode(base + i * 4, bytes)[0]
        }
        output[y * dw + x] = Math.round((255 * sum) / (bw * bh))
      }
    }
  }
  let samples = 0
  for (let dy = 0; dy < dh; dy += rows)
    for (let dx = 0; dx < dw; dx += columns) {
      const endX = Math.min(dw, dx + columns),
        endY = Math.min(dh, dy + rows)
      const left = Math.floor((dx * sw) / dw),
        right = Math.ceil((endX * sw) / dw)
      const top = Math.floor((dy * sh) / dh),
        bottom = Math.ceil((endY * sh) / dh)
      if (right - left <= 1024 && bottom - top <= 16) {
        const tile = reader.read(left, top, right - left, bottom - top)
        yield
        if (aligned) {
          reduceAligned(tile, dx, endX, dy, endY)
          yield
          continue
        }
        for (let y = dy; y < endY; y++)
          for (let x = dx; x < endX; x++) {
            const x0 = (x * sw) / dw,
              x1 = ((x + 1) * sw) / dw,
              y0 = (y * sh) / dh,
              y1 = ((y + 1) * sh) / dh
            let sum = 0,
              area = 0
            for (let sy = Math.floor(y0); sy < Math.ceil(y1); sy++) {
              let at = tile.offset + (sy - top) * tile.rowStride + (Math.floor(x0) - left) * 4
              for (let sx = Math.floor(x0); sx < Math.ceil(x1); sx++, at += 4) {
                const weight = overlap(x0, x1, sx) * overlap(y0, y1, sy)
                sum += decode(at, tile.bytes)[0] * weight
                area += weight
                if (++samples === 256) {
                  samples = 0
                  yield
                }
              }
            }
            output[y * dw + x] = Math.round((255 * sum) / area)
          }
      } else {
        // Even a single destination texel can span more than one native tile.
        // Traverse one source row at a time to preserve floating-point sum order.
        for (let y = dy; y < endY; y++)
          for (let x = dx; x < endX; x++) {
            const x0 = (x * sw) / dw,
              x1 = ((x + 1) * sw) / dw,
              y0 = (y * sh) / dh,
              y1 = ((y + 1) * sh) / dh
            let sum = 0,
              area = 0
            for (let sy = Math.floor(y0); sy < Math.ceil(y1); sy++)
              for (let sx = Math.floor(x0); sx < Math.ceil(x1); ) {
                const count = Math.min(1024, Math.ceil(x1) - sx)
                const tile = reader.read(sx, sy, count, 1)
                yield
                for (let i = 0; i < count; i++, sx++) {
                  const weight = overlap(x0, x1, sx) * overlap(y0, y1, sy)
                  sum += decode(tile.offset + i * 4, tile.bytes)[0] * weight
                  area += weight
                  if (++samples === 256) {
                    samples = 0
                    yield
                  }
                }
              }
            output[y * dw + x] = Math.round((255 * sum) / area)
          }
      }
    }
  return output
}
