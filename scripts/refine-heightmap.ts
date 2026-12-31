import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseHeightMap, type HeightMapData } from '@/core/terrain/heightMapFormat'
import { argument } from './lib/cliArguments'
import { decodeHeightMeters } from './lib/enhanceHeightMap'
import { loadDownsampledGreyscale } from './lib/greyscaleRaster'
import { encodeHeightMap, normalizeToUint16, resolveHeightRange } from './lib/heightMapEncode'
import { readGeoTiffInt16 } from './lib/geoTiffInt16'
import { fillMagellanVoids } from './lib/magellanTerrain'
import { refitHimalayas } from './lib/himalayaTerrain'
import { refineSurveyedTerrain } from './lib/surveyedTerrain'

// DEM после build:heightmap без дополнительного усиления. Для Венеры
// читаем исходный GeoTIFF напрямую, чтобы не потерять маску NODATA.
const body = argument('body')
const input = argument('in')
const output = argument('out')
const nodes = argument('nodes')
const bump = argument('bump')
const radii = { mercury: 2_440_000, venus: 6_051_800, moon: 1_735_970, ceres: 469_700 }

function surveyed(name: string): name is keyof typeof radii {
  return Object.prototype.hasOwnProperty.call(radii, name)
}

if (!input || !output || !body || (body !== 'earth' && !surveyed(body))) {
  throw new Error('Нужны --body mercury|venus|moon|ceres|earth --in <DEM.raw или Magellan.tif> --out <height.raw> [--bump <растр>] [--nodes <ETOPO1.tif>]')
}
if ([input, nodes, bump].some(file => file && path.resolve(file) === path.resolve(output))) {
  throw new Error('Для результата нужен отдельный файл')
}
if (nodes && body !== 'earth') throw new Error('--nodes нужен только для Земли')
if (!!bump !== (body === 'mercury' || body === 'venus')) throw new Error('--bump нужен только для Меркурия и Венеры')

function readMap(raw: Buffer) {
  return parseHeightMap(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer)
}

const bytes = await readFile(input)
let result: HeightMapData
if (body === 'earth') {
  if (!nodes) throw new Error('Для Земли нужен --nodes <ETOPO1.tif>')
  result = refitHimalayas(readMap(bytes), readGeoTiffInt16(await readFile(nodes)))
} else {
  const map = body === 'venus' ? readGeoTiffInt16(bytes) : readMap(bytes)
  const { width, height } = map
  const base = 'nodata' in map ? fillMagellanVoids(map) : decodeHeightMeters(map)
  const photo = bump ? await loadDownsampledGreyscale(bump, width) : undefined
  const refined = refineSurveyedTerrain(body, base, width, height, radii[body], photo?.luminance)
  const meters = Float32Array.from(refined)
  const { minMeters, maxMeters } = resolveHeightRange(meters)
  const data = normalizeToUint16(meters, minMeters, maxMeters)
  result = { width, height, minMeters, maxMeters, data }
}

await writeFile(output, encodeHeightMap(result))
console.log(`${body} · ${result.width}×${result.height} · ${result.minMeters}…${result.maxMeters} м · ${output}`)
