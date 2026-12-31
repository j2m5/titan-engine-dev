import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { Vector3 } from 'three'
import { Actor } from '@/core/models/Actor'
import { parseHeightMap } from '@/core/terrain/heightMapFormat'
import { heightPathOf } from '@/core/terrain/heightPath'
import { midbandParamsOf } from '@/core/terrain/midbandParams'
import { basinBands, basinCentres } from '@/core/terrain/proceduralBasins'
import { parseTerrainAux, terrainAuxMismatch, terrainAuxPathFor } from '@/core/terrain/terrainAuxFormat'
import { TerrainHeightField } from '@/core/terrain/TerrainHeightField'
import { RenderingObjects } from '../storage/database/renderingObjects'
import { BASIN_RAYS, measureBasinRim } from './lib/basinMetrics'
import { basinArguments } from './lib/cliArguments'

// npm run measure:basins -- [--only sable] [--dir каталог-пробной-сборки] [--json]
// Измеряем на загруженной карте, а не на несжатом промежуточном поле.
// Пересекающиеся и почти стёртые кольца требуют осмотра, поэтому знак
// среднего перепада сам по себе не считается ошибкой сборки.
const { only, dir: directory, json } = basinArguments()

async function binary(file: string) {
  const data = await readFile(file)
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
}

async function measure(actor: Actor, file: string) {
  const radiusKm = actor.physicalObject?.getAttribute('radius')
  const params = midbandParamsOf(actor)
  if (!radiusKm || radiusKm <= 0 || params.basinSeed === undefined) throw new Error(`Проверьте параметры тела для ${file}`)
  const map = parseHeightMap(await binary(file))
  const aux = parseTerrainAux(await binary(terrainAuxPathFor(file)))
  const mismatch = terrainAuxMismatch(aux, map)
  if (mismatch) throw new Error(`${file} — ${mismatch}`)
  map.aux = aux
  const field = new TerrainHeightField(map, radiusKm, params)
  const background = new TerrainHeightField(map, radiusKm, { ...params, basinSeed: undefined })
  const band = basinBands(params.basinSeed, params.landform, params.surfaceAge)[0]
  const results = []
  for (const basin of basinCentres(band, new Vector3())) {
    const centre = new Vector3(basin.x, basin.y, basin.z).normalize()
    const angle = basin.radius / band.frequency
    const { rimMeters, raysAbove } = measureBasinRim(centre, angle, p => field.heightMeters(p))
    const base = measureBasinRim(centre, angle, p => background.heightMeters(p))
    const addedMeters = rimMeters - base.rimMeters
    if (!Number.isFinite(addedMeters)) throw new Error(`Некорректная высота в ${file}`)
    results.push({
      latitude: Math.asin(centre.y) * 180 / Math.PI,
      longitude: Math.atan2(centre.z, -centre.x) * 180 / Math.PI,
      radiusMeters: radiusKm * 1000 * angle,
      rimMeters, addedMeters, raysAbove
    })
  }
  const visible = results.filter(r => r.addedMeters > 0)
  const strong = visible.filter(r => r.addedMeters > 0.00045 * radiusKm * 1000)
  const summary = {
    world: actor.getAttribute('name'),
    candidates: results.length,
    positive: visible.length,
    inverted: visible.filter(r => r.rimMeters <= 0).length,
    strong: strong.length,
    invertedStrong: strong.filter(r => r.rimMeters <= 0).length
  }
  return { summary, rays: BASIN_RAYS, results }
}

const reports = []
for (const { actorId, data } of RenderingObjects) {
  if (!data?.proceduralSurface) continue
  const actor = Actor.find(actorId)
  const height = actor && heightPathOf(actor)
  if (!actor || !height) throw new Error(`Для actorId ${actorId} нет карты высот`)
  if (only && path.basename(height, '_height.raw') !== only) continue
  const file = directory ? path.join(directory, path.basename(height)) : path.join('storage/images/textures', height)
  reports.push(await measure(actor, file))
}
if (!reports.length) throw new Error(`Процедурное тело ${only} не найдено`)
if (json) console.log(JSON.stringify(reports))
else console.table(reports.map(report => report.summary))
