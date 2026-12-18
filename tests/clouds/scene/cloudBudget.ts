import { isDeepStrictEqual } from 'node:util'
import type { CloudQuality } from '@/core/clouds/SceneCloudConfig'
import { summarizeGpuSamples, type GpuSample } from './benchmarkTiming'

export type FrameCost = { p50: number; p95: number; bytes: number }
export function compareCloudCost(quality: CloudQuality, before: FrameCost, after: FrameCost) {
  const multiplier = quality === 'high' ? 1.15 : 1.05
  const exceeded: (keyof FrameCost)[] = []
  for (const cost of [before, after]) {
    if (
      ![cost.p50, cost.p95, cost.bytes].every((v) => Number.isFinite(v) && v >= 0) ||
      !Number.isSafeInteger(cost.bytes)
    )
      throw new Error('Invalid frame cost')
  }
  for (const percentile of ['p50', 'p95'] as const)
    if (after[percentile] > before[percentile] * multiplier) exceeded.push(percentile)
  if (after.bytes - before.bytes > 16 * 1024 ** 2) exceeded.push('bytes')
  return { exceeded }
}

type Source = { map?: { resourceId: number } }
type Case = {
  id: string
  quality: CloudQuality
  actorId: number
  view: string
  normal: number[]
  altitudeKm: number
  pitchDegrees: number
  currentSize: number[]
  historySize: number[]
  weather: { width: number; height: number; sha256: string }
  cloudConfig: { layers: { pattern: Source; color?: Source }[] }
  state: { camera: number[]; quaternion: number[]; drawingBuffer: number[]; projection?: number[]; bytes: number }
}
export type CloudReport = {
  status: string
  options: {
    body: string
    samples: number
    repeats: number
    qualities: CloudQuality[]
    views: string[]
    width: number
    height: number
  }
  environment: { gpu: string; userAgent: string; dpr: number; viewport: number[] }
  webglErrors: unknown[]
  cases: Case[]
  intervals: {
    id: string
    stage: string
    disjoint: boolean
    repeat: number
    samples: GpuSample[]
    gpu: { p50: number; p95: number }
  }[]
}
function comparable(c: Case) {
  const sourceIds = new Set(
    c.cloudConfig.layers
      .flatMap(({ pattern, color }) => [pattern.map?.resourceId, color?.map?.resourceId])
      .filter((id) => id !== undefined)
  )
  const { camera, quaternion, projection, drawingBuffer } = c.state
  return {
    actorId: c.actorId,
    quality: c.quality,
    view: c.view,
    normal: c.normal,
    altitude: c.altitudeKm,
    pitch: c.pitchDegrees,
    current: c.currentSize,
    history: c.historySize,
    weather: [c.weather.width, c.weather.height],
    sourceIds,
    camera,
    quaternion,
    projection,
    drawingBuffer
  }
}
function frames(report: CloudReport) {
  const { options, environment } = report
  if (
    report.status !== 'complete' ||
    report.webglErrors.length ||
    !environment.gpu ||
    !environment.userAgent ||
    environment.dpr !== 1 ||
    !Number.isInteger(options.repeats) ||
    options.repeats < 1
  )
    throw new Error('Incomplete or failed GPU run')
  const costs = new Map<string, { c: Case; repeat: number; cost: FrameCost }>()
  const cases = new Map(report.cases.map((c) => [c.id, c]))
  for (const row of report.intervals) {
    if (row.stage !== 'frame') continue
    const c = cases.get(row.id)
    const key = row.id + '/' + row.repeat
    if (
      !c ||
      row.disjoint !== false ||
      costs.has(key) ||
      row.repeat < 1 ||
      row.repeat > options.repeats ||
      !Number.isInteger(row.repeat) ||
      !options.qualities.includes(c.quality) ||
      !options.views.includes(c.view) ||
      row.id !== [options.body, c.quality, c.view].join('-')
    )
      throw new Error('Invalid interval ' + key)
    const {
      gpu: { p50, p95 }
    } = summarizeGpuSamples(row.samples, options.samples)
    if (p50 !== row.gpu.p50 || p95 !== row.gpu.p95) throw new Error('Invalid percentiles ' + key)
    costs.set(key, { c, repeat: row.repeat, cost: { p50, p95, bytes: c.state.bytes } })
  }
  const expected = options.qualities.length * options.views.length
  if (
    !expected ||
    expected !== cases.size ||
    cases.size !== report.cases.length ||
    costs.size !== expected * options.repeats
  )
    throw new Error('Missing or duplicate frames')
  return costs
}
export function compareCloudReports(before: CloudReport, after: CloudReport) {
  if (!isDeepStrictEqual(before.options, after.options) || !isDeepStrictEqual(before.environment, after.environment))
    throw new Error('Different GPU, browser or measurement options')
  const candidate = frames(after)
  return Array.from(frames(before), ([key, { c, cost, repeat }]) => {
    const pair = candidate.get(key)
    if (!pair || !isDeepStrictEqual(comparable(c), comparable(pair.c)))
      throw new Error('Different pose, source or render size ' + key)
    return { id: c.id, repeat, before: cost, after: pair.cost, ...compareCloudCost(c.quality, cost, pair.cost) }
  })
}
