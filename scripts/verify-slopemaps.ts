import path from 'node:path'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { parseHeightMap } from '@/core/terrain/heightMapFormat'
import { resolveWaterCaps, type WaterCaps } from '@/core/terrain/waterRegions'
import { measureWaterArea } from './lib/waterLevelMeasure'
import sharp from 'sharp'
import { RenderingObjects } from '../storage/database/renderingObjects'
import { Resources } from '../storage/database/resources'
import { ActorResource } from '../storage/database/actorResource'
import { countInvalidRegionalSlopes, countZeroedLandTexels } from './lib/slopeMapVerify'

const TEXTURES_ROOT = 'storage/images/textures'

type Job = { actorId: number; slopePath: string; heightPath?: string; level: number; caps?: WaterCaps }

function slopeJobsWithWater(): Job[] {
  const jobs: Job[] = []

  for (const ro of RenderingObjects) {
    const data = ro.data
    if (typeof data?.waterLevelMeters !== 'number') continue

    const resourceIds = ActorResource.filter((link) => link.actorId === ro.actorId).map((link) => link.resourceId)
    const slope = Resources.find((r) => resourceIds.includes(r.id) && r.resourceType === 'slope')
    if (!slope) continue
    const height = Resources.find((r) => resourceIds.includes(r.id) && r.resourceType === 'height')
    jobs.push({
      actorId: ro.actorId, slopePath: slope.path, heightPath: height?.path, level: data.waterLevelMeters,
      caps: resolveWaterCaps(data.waterRegions, `actorId ${ro.actorId}`)
    })
  }

  return jobs
}

let broken = 0

for (const job of slopeJobsWithWater()) {
  const file = path.join(TEXTURES_ROOT, job.slopePath)

  if (!existsSync(file)) {
    console.log(`[skip] actorId ${job.actorId}: нет файла ${file}`)
    continue
  }

  const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true })

  if (job.caps) {
    // Здесь глубина зависит от положения на сфере. Проверяем сами исходные
    // высоты и целостность RGB на всей карте, включая впадины за пределами озёр.
    if (!job.heightPath) throw new Error(`У actorId ${job.actorId} нет карты высот для озёр`)
    const raw = await readFile(path.join(TEXTURES_ROOT, job.heightPath))
    const map = parseHeightMap(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer)
    if (map.width !== info.width || map.height !== info.height) {
      throw new Error(`Размеры карт высот и уклонов не совпадают у ${file}`)
    }
    const invalid = countInvalidRegionalSlopes(data, info.channels)
    const area = measureWaterArea(map, { levelMeters: job.level }, job.caps)
    if (invalid || !area.wetTexels) {
      console.error(`[FAIL] actorId ${job.actorId}: ${file} — повреждённых уклонов ${invalid}, текселей озёр ${area.wetTexels}`)
      broken++
    } else {
      console.log(`[ok] actorId ${job.actorId}: ${file} — уклоны целы, озёра занимают ${area.percent.toFixed(4)}% поверхности`)
    }
    continue
  }

  // Число каналов проверяется ДО подсчёта: у глобального океана карта без альфы —
  // уже провал, а countZeroedLandTexels принимает только 3|4 (проверка
  // сужает number до 4, каста не нужно).
  if (info.channels !== 4) {
    console.error(`[FAIL] actorId ${job.actorId}: ${file} — ${info.channels} канала, у тела с водой ожидается 4 (канал A = глубина)`)
    broken++
    continue
  }

  const { land, zeroed } = countZeroedLandTexels(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), info.channels)

  if (zeroed > 0) {
    console.error(`[FAIL] actorId ${job.actorId}: ${file} — RGB=0 у ${zeroed} из ${land} текселей суши (карта собрана без exact: true)`)
    broken++
  } else {
    console.log(`[ok] actorId ${job.actorId}: ${file} — ${land} текселей суши, обнулённых 0`)
  }
}

if (broken > 0) {
  console.error(`СТОП: битых slope-карт ${broken}`)
  process.exit(1)
}
