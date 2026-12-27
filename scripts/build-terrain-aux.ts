import process from 'node:process'
import { readFile, writeFile } from 'node:fs/promises'
import { parseHeightMap } from '@/core/terrain/heightMapFormat'
import { buildTerrainAux } from '@/core/terrain/terrainAuxBuilder'
import { terrainAuxPathFor } from '@/core/terrain/terrainAuxFormat'
import { encodeTerrainAux } from './lib/terrainAuxEncode'
import { argument } from './lib/cliArguments'

/**
 * Сборка компаньона карты высот: `<карта>.raw` → `<карта>.aux` (контейнер
 * 'TEHA', см. `src/core/terrain/terrainAuxFormat.ts`).
 *
 * Заранее готовит сетку клиренса и пирамиды узлов, чтобы при подлёте
 * не сканировать всю карту на главном потоке. Скрипт и запасной путь
 * TerrainHeightField используют один buildTerrainAux без радиуса тела
 * и процедурных слоёв. Для пересборки достаточно файла .raw.
 *
 * Запуск: npm run build:terrain-aux -- --in <файл .raw> [--out <файл .aux>]
 * Без --out путь выводится из входного тем же правилом, что в рантайме
 * (`terrainAuxPathFor`), — чтобы файл лёг туда, где его будут искать.
 */
const input: string | undefined = argument('in')

if (!input) {
  console.error('Нужен --in <файл .raw>')
  process.exit(1)
}

const output: string = argument('out') ?? terrainAuxPathFor(input)

const raw = await readFile(input)
const map = parseHeightMap(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer)

const startedAt = Date.now()
const encoded = encodeTerrainAux(buildTerrainAux(map), map)

await writeFile(output, encoded)

console.log(
  `[ok] ${input} (${map.width}×${map.height}) → ${output}: ` +
    `${(encoded.byteLength / 1024 / 1024).toFixed(2)} МиБ, ${Date.now() - startedAt} мс счёта снято с рантайма`
)
