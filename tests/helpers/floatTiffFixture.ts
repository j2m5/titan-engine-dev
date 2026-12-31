/**
 * Собирает минимальный classic TIFF (strip-based, uncompressed) вручную,
 * байт в байт — тем же форматом, что и реальный DEM Энцелада (Schenk 2024):
 * SampleFormat=3, BitsPerSample=32, RowsPerStrip=1..N. Тестовый хелпер.
 */
export function buildFloatTiff(opts: {
  le: boolean
  rows: number[][]
  imageHeight?: number
  rowsPerStrip?: number
  bitsPerSample?: number
  sampleFormat?: number | 'absent'
  gdalMetadata?: string
  gdalNodata?: string
}): Buffer {
  const { le, rows } = opts
  const height = rows.length
  const width = rows[0].length
  const rowsPerStrip = opts.rowsPerStrip ?? height
  const sampleBytes = 4
  const numStrips = Math.ceil(height / rowsPerStrip)

  const w16 = (buf: Buffer, v: number, o: number): void => {
    if (le) buf.writeUInt16LE(v, o)
    else buf.writeUInt16BE(v, o)
  }
  const w32 = (buf: Buffer, v: number, o: number): void => {
    if (le) buf.writeUInt32LE(v, o)
    else buf.writeUInt32BE(v, o)
  }
  const wf32 = (buf: Buffer, v: number, o: number): void => {
    if (le) buf.writeFloatLE(v, o)
    else buf.writeFloatBE(v, o)
  }

  const stripBuffers: Buffer[] = []

  for (let s = 0; s < numStrips; s++) {
    const rowStart = s * rowsPerStrip
    const rowsInStrip = Math.min(rowsPerStrip, height - rowStart)
    const buf = Buffer.alloc(rowsInStrip * width * sampleBytes)

    for (let r = 0; r < rowsInStrip; r++) {
      for (let x = 0; x < width; x++) wf32(buf, rows[rowStart + r][x], (r * width + x) * sampleBytes)
    }
    stripBuffers.push(buf)
  }

  type Field = { tag: number; type: 3 | 4 | 2; values?: number[]; text?: string }
  const fields: Field[] = [
    { tag: 256, type: 3, values: [width] },
    { tag: 257, type: 3, values: [opts.imageHeight ?? height] },
    { tag: 258, type: 3, values: [opts.bitsPerSample ?? 32] },
    { tag: 259, type: 3, values: [1] },
    { tag: 273, type: 4, values: stripBuffers.map(() => 0) }, // StripOffsets — патчится ниже
    { tag: 278, type: 3, values: [rowsPerStrip] },
    { tag: 279, type: 4, values: stripBuffers.map(b => b.length) }
  ]

  const sampleFormat = opts.sampleFormat ?? 3

  if (sampleFormat !== 'absent') fields.push({ tag: 339, type: 3, values: [sampleFormat] })
  if (opts.gdalMetadata !== undefined) fields.push({ tag: 42112, type: 2, text: opts.gdalMetadata })
  if (opts.gdalNodata !== undefined) fields.push({ tag: 42113, type: 2, text: opts.gdalNodata })

  fields.sort((a, b) => a.tag - b.tag)

  const entriesStart = 10
  const nextIfdOffsetPos = entriesStart + fields.length * 12
  let cursor = nextIfdOffsetPos + 4

  const externalOffsets = new Map<number, number>()

  fields.forEach((f, i) => {
    const totalBytes = f.type === 2 ? Buffer.byteLength(f.text!, 'latin1') + 1 : f.values!.length * (f.type === 3 ? 2 : 4)

    if (totalBytes > 4) {
      externalOffsets.set(i, cursor)
      cursor += totalBytes
    }
  })

  // StripOffsets известны только после того, как определено начало пиксельных данных.
  const stripOffsetsValues: number[] = []

  for (const buf of stripBuffers) {
    stripOffsetsValues.push(cursor)
    cursor += buf.length
  }
  fields[fields.findIndex(f => f.tag === 273)].values = stripOffsetsValues

  const out = Buffer.alloc(cursor)

  out.write(le ? 'II' : 'MM', 0, 'ascii')
  w16(out, 42, 2)
  w32(out, 8, 4)
  w16(out, fields.length, 8)

  fields.forEach((f, i) => {
    const entryOff = entriesStart + i * 12

    w16(out, f.tag, entryOff)
    w16(out, f.type, entryOff + 2)
    w32(out, f.type === 2 ? Buffer.byteLength(f.text!, 'latin1') + 1 : f.values!.length, entryOff + 4)

    const valueFieldOff = entryOff + 8
    const external = externalOffsets.get(i)

    if (external !== undefined) {
      w32(out, external, valueFieldOff)

      if (f.type === 2) {
        out.write(f.text!, external, 'latin1')
        out.writeUInt8(0, external + Buffer.byteLength(f.text!, 'latin1'))
      } else {
        f.values!.forEach((v, vi) => {
          if (f.type === 3) w16(out, v, external + vi * 2)
          else w32(out, v, external + vi * 4)
        })
      }
    } else if (f.type === 2) {
      out.write(f.text!, valueFieldOff, 'latin1')
    } else if (f.type === 3) {
      // SHORT инлайн — левый край 4-байтного поля, независимо от byte order.
      w16(out, f.values![0], valueFieldOff)
    } else {
      w32(out, f.values![0], valueFieldOff)
    }
  })

  w32(out, 0, nextIfdOffsetPos)
  stripBuffers.forEach((buf, i) => buf.copy(out, stripOffsetsValues[i]))

  return out
}
