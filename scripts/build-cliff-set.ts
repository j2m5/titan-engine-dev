import { createHash } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { argument } from './lib/cliArguments'
import { measureDetailStats } from './lib/detailTextureStats'

// Poly Haven 2K scans, CC0. Checksums match the publisher's original files.
// npm run build:cliff-set -- --src <originals> [--set cliff_side|dark_rock] [--out <directory>]
const src = argument('src')
if (!src) throw new Error('Нужен --src <каталог исходных файлов 2K>')
const out = argument('out') ?? 'storage/images/textures/terrain'
const set = argument('set') ?? 'cliff_side'
if (set !== 'cliff_side' && set !== 'dark_rock') throw new Error(`Unknown cliff scan: ${set}`)
const inputs = [
  { kind: 'diff', suffix: 'diff_2k.jpg', cliff_side: '6d129836144e271b30071281241e237d', dark_rock: '980167324d1d407197227619a80cfb71' },
  { kind: 'nor', suffix: 'nor_gl_2k.png', cliff_side: 'aa0ef88ce6aa5c31e0f32d3c2ae72675', dark_rock: '118ea02faebe8cf4c4799b9a1655d48d' },
  { kind: 'arm', suffix: 'arm_2k.jpg', cliff_side: '124bf28fe0bb3733901c7d4bfcf7a13d', dark_rock: '43de6d1bf42e0fabd6aa69fa75d4976c' }
] as const

// Validate all sources before writing any runtime map. MD5 matches the publisher's file manifest.
const sources = await Promise.all(inputs.map(async input => {
  const source = `${set}_${input.suffix}`
  const data = await readFile(join(src, source))
  if (createHash('md5').update(data).digest('hex') !== input[set]) throw new Error(`Не совпал checksum ${source}`)
  const metadata = await sharp(data).metadata()
  if (metadata.width !== 2048 || metadata.height !== 2048) throw new Error(`Ожидалась карта 2048²: ${source}`)
  return { kind: input.kind, data }
}))
await mkdir(out, { recursive: true })
for (const { data, kind } of sources) {
  await sharp(data).webp(kind === 'nor' ? { lossless: true } : { quality: 90 }).toFile(join(out, `${set}_${kind}.webp`))
}
const diffuse = await measureDetailStats(join(out, `${set}_diff.webp`))
const arm = await measureDetailStats(join(out, `${set}_arm.webp`))
console.log({ out, meanLum: diffuse.meanLum, meanAo: arm.meanAo })
