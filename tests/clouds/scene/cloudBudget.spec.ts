import { readFileSync } from 'node:fs'
import { it, expect } from 'vitest'
import { compareCloudCost, compareCloudReports, type CloudReport } from './cloudBudget'
import { summarizeGpuSamples } from './benchmarkTiming'

it('tracks p95 independently from the median', () => {
  const before = { p50: 10, p95: 20, bytes: 0 }
  const after = { p50: 10.5, p95: 21.2, bytes: 16 * 1024 ** 2 }
  expect(compareCloudCost('low', before, after).exceeded).toEqual(['p95'])
  expect(compareCloudCost('high', before, after).exceeded).toEqual([])
  expect(compareCloudCost('high', before, { ...after, bytes: after.bytes + 1 }).exceeded).toEqual(['bytes'])
  expect(compareCloudCost('medium', before, { ...after, p95: 21 }).exceeded).toEqual([])
  expect(compareCloudCost('high', before, { ...before, p50: 11.51 }).exceeded).toEqual(['p50'])
  expect(() => compareCloudCost('low', before, { ...after, p95: NaN })).toThrow()
})

function report(): CloudReport {
  const samples = Array.from({ length: 64 }, (_, i) => ({ frame: i, ms: 10 }))
  const frame = {
    id: 'earth-medium-inside',
    stage: 'frame',
    samples,
    ...summarizeGpuSamples(samples, 64),
    disjoint: false
  }
  return {
    status: 'complete',
    options: {
      body: 'earth',
      samples: 64,
      repeats: 2,
      qualities: ['medium'],
      views: ['inside'],
      width: 1920,
      height: 1080
    },
    environment: { gpu: 'AMD', userAgent: 'Chrome', dpr: 1, viewport: [1920, 1080] },
    webglErrors: [],
    cases: [
      {
        id: frame.id,
        quality: 'medium',
        actorId: 7,
        view: 'inside',
        normal: [1, 0, 0],
        altitudeKm: 2,
        pitchDegrees: 8,
        currentSize: [300, 200],
        historySize: [1200, 800],
        weather: { width: 2048, height: 1024, sha256: 'old' },
        cloudConfig: { layers: [{ pattern: { map: { resourceId: 26 } } }] },
        state: { camera: [1, 2, 3], quaternion: [0, 0, 0, 1], drawingBuffer: [1920, 1080], bytes: 4000 }
      }
    ],
    intervals: [
      { ...frame, repeat: 1 },
      { ...frame, repeat: 2 }
    ]
  }
}

it('matches repetitions even after reordering and allows new packed channels', () => {
  const candidate = report()
  candidate.intervals.reverse()
  candidate.cases[0].weather.sha256 = 'new'
  candidate.cases[0].cloudConfig.layers.push({ pattern: { map: { resourceId: 26 } } })
  expect(compareCloudReports(report(), candidate).map((r) => r.repeat)).toEqual([1, 2])
})
it('rejects disjoint, incomplete, unpaired or incompatible runs', () => {
  const invalidate: ((r: CloudReport) => void)[] = [
    (r) => r.intervals.pop(),
    (r) => (r.intervals[0].repeat = 2),
    (r) => r.intervals[0].samples.pop(),
    (r) => (r.intervals[0].disjoint = true),
    (r) => (r.environment.gpu = 'other'),
    (r) => (r.cases[0].cloudConfig.layers[0].pattern.map = { resourceId: 32 }),
    (r) => r.cases[0].currentSize[0]++,
    (r) => r.cases[0].state.camera[2]++
  ]
  for (const change of invalidate) {
    const other = report()
    change(other)
    expect(() => compareCloudReports(report(), other)).toThrow()
  }
})
const { CLOUD_BEFORE, CLOUD_AFTER } = process.env
it.runIf(CLOUD_BEFORE || CLOUD_AFTER)('checks the paired hardware measurements', () => {
  if (!CLOUD_BEFORE || !CLOUD_AFTER) throw new Error('Specify both CLOUD_BEFORE and CLOUD_AFTER')
  const rows = compareCloudReports(
    JSON.parse(readFileSync(CLOUD_BEFORE, 'utf8')),
    JSON.parse(readFileSync(CLOUD_AFTER, 'utf8'))
  )
  console.table(
    rows.map(({ id, repeat, before, after, exceeded }) => ({
      id,
      repeat,
      p50Before: before.p50,
      p50After: after.p50,
      p95Before: before.p95,
      p95After: after.p95,
      bytesDelta: after.bytes - before.bytes,
      over: exceeded.join(', ')
    }))
  )
  expect(rows.length).toBeGreaterThan(0)
})
