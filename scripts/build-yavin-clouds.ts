import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import sharp from 'sharp'
import { createYavinCloudCoverage, YAVIN_CLOUD_PATH, YAVIN_CLOUD_SEED } from './lib/yavinCloudCoverage'

import { parseHeightMap } from '../src/core/terrain/heightMapFormat'

// Fixed recipe: npm run build:yavin-clouds. Generation is never imported by the renderer.
const heightData = await readFile('storage/images/textures/planets/StarWars/yavin/iv/yavin4_height.raw')
const terrain = parseHeightMap(
  heightData.buffer.slice(heightData.byteOffset, heightData.byteOffset + heightData.byteLength)
)
const { data, width, height } = createYavinCloudCoverage(terrain)
const output = path.join('storage/images/textures', YAVIN_CLOUD_PATH)
await mkdir(path.dirname(output), { recursive: true })
const png = await sharp(data, { raw: { width, height, channels: 1 } })
  .toColourspace('b-w')
  .png({ compressionLevel: 9 })
  .toBuffer()
await writeFile(output, png)
console.log(
  JSON.stringify({
    output,
    width,
    height,
    seed: YAVIN_CLOUD_SEED,
    bytes: png.length,
    sha256: createHash('sha256').update(png).digest('hex')
  })
)
