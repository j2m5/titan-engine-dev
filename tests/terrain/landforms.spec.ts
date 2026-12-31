import { describe, expect, it } from 'vitest'
import { Vector2, Vector3 } from 'three'
import { Actor } from '@/core/models/Actor'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { TerrainHeightField, CLEARANCE_MARGIN_METERS, terrainHeightFieldFor } from '@/core/terrain/TerrainHeightField'
import { midbandParamsOf, type MidbandParams } from '@/core/terrain/midbandParams'
import { BEDROCK_STEP_RADIANS, cubeFaceDirection } from '@/core/terrain/cubeSphere'
import { allocatePatchArrays, buildPatchIndex, buildTerrainPatchArrays } from '@/core/terrain/terrainPatchGeometry'
import { detailWrapFor } from '@/core/terrain/detailWrap'
import { buildNearTileHeights } from '@/core/terrain/nearTileBake'
import { LandformField } from '@/core/terrain/landformField'

const map = { width: 16, height: 8, minMeters: 0, maxMeters: 0, data: new Uint16Array(128) }
const radius = 1736
const radiusMeters = radius * 1000
const unit = toThreeJSUnits(0.001)
const ground = (landform: MidbandParams['landform'], overrides: Partial<MidbandParams> = {}) =>
  terrainHeightFieldFor(map, radius, {
    ...midbandParamsOf(Actor.find(19)!),
    midbandStrength: 0,
    landform,
    ...overrides
  })

const dir = (x: number, y: number) => new Vector3(1, y / radiusMeters, -x / radiusMeters).normalize()
const sample = () => ({ heightMeters: 0, tiltE: 0, tiltN: 0, envelope: 0, octaveWeightSum: 0 })
const profiles = [
  'impact', 'aeolian', 'volcanic', 'eroded',
  'ice-ridges', 'ice-plains', 'ice-faults', 'ice-craters', 'ice-grooves', 'ice-pits'
] as const
const floor = (f: TerrainHeightField, d: Vector3) =>
  f.surfaceRadiusUnits(d) + unit * (f.sagMeters(d) + CLEARANCE_MARGIN_METERS)

describe('landforms below the DEM resolution', () => {
  it.each([62, 73])('rounds exposed rock on %i and keeps its plains and analytic normals', id => {
    const actor = Actor.find(id)!
    const params = midbandParamsOf(actor)
    const radius = actor.physicalObject!.getAttribute('radius')! * 1000
    const step = radius * BEDROCK_STEP_RADIANS
    const intact = new LandformField({ ...params, scarpWeathering: 0 }, radius, step)
    const worn = new LandformField(params, radius, step)
    let before = 0, after = 0, error = 0
    for (let i = 0; i < 2048; i++) {
      const p = new Vector3(1, Math.sin(i) * 0.6, Math.cos(i * 0.73)).normalize()
      const a = sample(), b = sample()
      for (const [f, out] of [[intact, a], [worn, b]] as const) {
        f.addSample(p, 0, 0.32, 0, out, true, 0, 0, 0, 0)
      }
      before += a.tiltE ** 2 + a.tiltN ** 2
      after += b.tiltE ** 2 + b.tiltN ** 2
      const east = new Vector3(p.z, 0, -p.x).normalize()
      const height = (dx: number) => worn.heightMeters(p.clone().addScaledVector(east, dx / radius).normalize(), 0, 0.32)
      error = Math.max(error, Math.abs(b.tiltE - (height(0.01) - height(-0.01)) / 0.02))
      if (i < 100) expect(worn.heightMeters(p, 0, 0)).toEqual(intact.heightMeters(p, 0, 0))
    }
    expect(after / before).toBeLessThan(0.35)
    expect(after / before).toBeGreaterThan(0.025)
    expect(error).toBeLessThan(0.001)
  })

  it('aligns long dunes east to west on Titan, leaving the polar seas unchanged', () => {
    const radius = 2_575_000, step = radius * BEDROCK_STEP_RADIANS
    const params = midbandParamsOf(Actor.find(29)!)
    expect(params.landform).toBe('aeolian')
    const field = new LandformField(params, radius, step)
    let along = 0, across = 0, crest = -Infinity, trough = Infinity, error = 0
    const d = new Vector3()
    // Isolate the longest wave. Every shorter octave is below Nyquist at this spacing.
    const read = (x: number, y: number) => {
      const t = sample()
      d.set(1, y / radius, -x / radius).normalize()
      field.addSample(d, 0, 0, 5 * step, t, true, 0, 0, 0, 0)
      return t
    }
    for (let i = 0; i < 2048; ++i) {
      const x = 17000 * Math.sin(i), y = 16 * (i - 1024)
      const point = read(x, y)
      along += Math.abs(point.tiltE)
      across += Math.abs(point.tiltN)
      crest = Math.max(crest, point.heightMeters)
      trough = Math.min(trough, point.heightMeters)
      const slope = (read(x, y + 0.1).heightMeters - read(x, y - 0.1).heightMeters) / 0.2
      error = Math.max(error, Math.abs(point.tiltN - slope))
    }
    // A profile spanning one whole wavelength still has bare flats between ergs.
    let bare = 0, dunes = 0
    for (let i = 0; i < 512; ++i) {
      const longitude = i * Math.PI / 256
      let peak = 0
      for (let j = -8; j <= 8; ++j) {
        const samplePoint = sample()
        d.set(Math.cos(longitude), j * 200 / radius, Math.sin(longitude)).normalize()
        field.addSample(d, 0, 0, 5 * step, samplePoint, false, 0, 0, 0, 0)
        peak = Math.max(peak, Math.abs(samplePoint.heightMeters))
      }
      if (peak < 7) bare++
      if (peak > 35) dunes++
    }
    expect(bare).toBeGreaterThan(25)
    expect(dunes).toBeGreaterThan(128)
    expect(across).toBeGreaterThan(5 * along)
    expect(crest - trough).toBeGreaterThan(78)
    expect(crest - trough).toBeLessThan(150)
    expect(error).toBeLessThan(0.0001)
    expect(Math.abs(field.heightMeters(new Vector3(0, 1, 0), -3400, 0))).toBe(0)
  })

  it.each(profiles)('%s places sub-kilometre relief in the mesh below the L9 cutoff', (profile) => {
    const f = ground(profile)
    const forms = f.bedrock!.landforms!
    const filtered = sample()
    let peak = 0,
      rms = 0
    for (let k = 0; k < 1200; ++k) {
      const d = dir(k * 23, 0.17 * k * 23)
      filtered.heightMeters = 0
      forms.addSample(d, 0, 0, f.vertexStepMeters(9), filtered, false, 0, 0, 0, 0)
      const h = Math.abs(forms.heightMeters(d, 0, 0) - filtered.heightMeters)
      peak = Math.max(peak, h)
      rms += (h * h) / 1200
    }
    expect(peak).toBeGreaterThan(3)
    expect(Math.sqrt(rms)).toBeGreaterThan(1)
    expect(peak).toBeLessThanOrEqual(forms.residualAmplitudeMeters(f.vertexStepMeters(9)))
    expect(forms.residualAmplitudeMeters(f.vertexStepMeters(10))).toBe(0)
  })

  it.each(profiles)(
    '%s keeps enough SSE for typical relief without extending the largest possible peak to every node',
    (profile) => {
      const f = ground(profile),
        base = ground('none')
      const added = f.nodeGeometricErrorMeters(0, 4, 0, 0) - base.nodeGeometricErrorMeters(0, 4, 0, 0)
      const bound = f.geometricErrorMeters(4) - base.geometricErrorMeters(4)
      expect(bound).toBeCloseTo(f.bedrock!.landforms!.maxAmplitudeMeters)
      expect(added).toBeLessThan(bound * (profile === 'impact' ? 0.45 : 0.95))
      for (const slope of [0, 0.5]) {
        const heights = Array.from({ length: 4096 }, (_, i) => {
          const y = (2 * i + 1) / 4096 - 1
          const r = Math.sqrt(1 - y * y),
            phi = 2.399963 * i
          const d = new Vector3(r * Math.cos(phi), y, r * Math.sin(phi))
          return Math.abs(f.bedrock!.landforms!.heightMeters(d, 0, slope))
        }).sort((a, b) => a - b)
        expect(heights[Math.floor(heights.length * 0.98)]).toBeLessThan(added)
      }
      let previous = Infinity
      for (let level = 1; level <= 10; ++level) {
        const error = f.nodeGeometricErrorMeters(0, level, 0, 0)
        expect(error).toBeLessThanOrEqual(previous)
        previous = error
      }
      expect(previous).toBeCloseTo(f.geometricErrorMeters(10))
    }
  )

  it('replaces bowls on steep airless walls with broken rock and scales continuously to zero', () => {
    const params = midbandParamsOf(Actor.find(19)!)
    const full = new LandformField(params, radiusMeters, 42)
    const weak = new LandformField({ ...params, bedrockStrength: 0.001 }, radiusMeters, 42)
    const heights: number[] = []
    for (let x = 0; x < 6400; x += 16) {
      const direction = dir(x, 58)
      const h = full.heightMeters(direction, 0, 0.8)
      const derivative =
        (full.heightMeters(dir(x + 0.01, 58), 0, 0.8) - full.heightMeters(dir(x - 0.01, 58), 0, 0.8)) / 0.02
      const output = sample()
      full.addSample(direction, 0, 0.8, 0, output, true, 0, 0, 0, 0)
      expect(output.tiltE).toBeCloseTo(derivative, 3)
      expect(Math.abs(weak.heightMeters(direction, 0, 0.8))).toBeLessThan(0.9)
      heights.push(h)
    }
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(20)
    expect(weak.maxAmplitudeMeters).toBeLessThan(full.maxAmplitudeMeters * 0.01)
  })

  it('scatters debris in patches, favors ejecta over quiet flats and avoids flooded ground', () => {
    const coverage = (profile: MidbandParams['landform'], waterLevelMeters: number | null = null) => {
      const field = ground(profile, { waterLevelMeters })
      const result = Array.from({ length: 2000 }, (_, i) => {
        const d = dir((i - 1000) * 32, 0)
        const weight = field.debrisCoverage(d, 0.02)
        return { weight, h: field.heightMeters(d) }
      })
      return result
    }
    const lunar = coverage('impact')
    const average = (values: typeof lunar) => values.reduce((sum, item) => sum + item.weight, 0) / values.length
    const flat = average(lunar.filter((item) => item.h === 0))
    expect(average(lunar.filter((item) => item.h > 6))).toBeGreaterThan(flat * 1.5)
    expect(flat).toBeGreaterThan(0.02)
    expect(average(coverage('aeolian'))).toBeLessThan(average(coverage('volcanic')))
    expect(average(coverage('eroded', 2))).toBe(0)
    expect(average(coverage('none'))).toBe(0)
    for (const profile of profiles) {
      const values = coverage(profile).map((v) => v.weight)
      expect(Math.min(...values)).toBeGreaterThanOrEqual(0)
      expect(Math.max(...values)).toBeLessThanOrEqual(1)
      expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(0.25)
    }
  })

  it('leaves broad regolith plains between groups of craters in each hemisphere', () => {
    const forms = ground('impact').bedrock!.landforms!
    const d = new Vector3()
    for (const sign of [-1, 1]) {
      const samples = 10000
      let quiet = 0,
        rims = 0,
        bowls = 0
      for (let k = 0; k < samples; ++k) {
        const y = (sign * (k + 0.5)) / samples
        const r = Math.sqrt(1 - y * y),
          phi = k * 2.399963
        const h = forms.heightMeters(d.set(r * Math.cos(phi), y, r * Math.sin(phi)), 0, 0)
        if (h === 0) quiet++
        if (h > 4) rims++
        if (h < -8) bowls++
      }
      expect(quiet / samples).toBeGreaterThan(0.63)
      expect(quiet / samples).toBeLessThan(0.83)
      expect(rims / samples).toBeGreaterThan(0.035)
      expect(bowls / samples).toBeGreaterThan(0.024)
    }
  })

  it('cuts isolated bowls with a raised rim on a featureless plain and leaves quiet ground between them', () => {
    const f = ground('impact')
    const row = Array.from({ length: 2401 }, (_, x) => f.heightMeters(dir((x - 1200) * 25, 0)))
    const min = Math.min(...row)
    expect(min).toBeLessThan(-45)
    const at = row.indexOf(min)
    expect(Math.max(...row.slice(Math.max(0, at - 55), at))).toBeGreaterThan(5)
    expect(Math.max(...row.slice(at, at + 55))).toBeGreaterThan(5)
    expect(row.filter((h) => h === 0).length).toBeGreaterThan(row.length / 4)
    expect(Math.max(...row)).toBeLessThan(80)
  })

  it.each(profiles)(
    '%s follows the body, leaves coasts intact and contributes to the actual near shadow map',
    (profile) => {
      const f = ground(profile),
        g = ground(profile, { landformSeed: 5 })
      const wet = ground(profile, { waterLevelMeters: 0 })
      const sea = ground(profile, { waterLevelMeters: 10 })
      const tile = buildNearTileHeights(f, {
        center: [1, 0, 0],
        east: [0, 0, -1],
        north: [0, 1, 0],
        texels: 96,
        texelMeters: 80
      })
      expect(Math.max(...tile) - Math.min(...tile)).toBeGreaterThan(12)
      let diff = 0
      for (let i = -120; i < 120; i++) {
        const d = dir(i * 83, i * 19)
        const h = f.heightMeters(d)
        diff += Math.abs(h - g.heightMeters(d))
        expect(f.heightMeters(d)).toBe(h)
        expect(wet.heightMeters(d)).toBe(0)
        expect(sea.heightMeters(d)).toBe(0)
        expect(Math.abs(h)).toBeLessThanOrEqual(f.midbandMaxAmplitudeMeters)
      }
      expect(diff).toBeGreaterThan(100)
    }
  )

  it.each(profiles)(
    '%s has a matching gradient, converges to the canonical field and fades on coarse terrain',
    (profile) => {
      const f = ground(profile),
        uv = new Vector2(),
        tilt = new Vector2()
      let count = 0,
        maxGradientError = 0
      for (let i = 0; i < 320; i++) {
        const d = dir(i * 35, -i * 13)
        f.dirToUv(d, uv)
        const child = sample(),
          parent = sample()
        f.midbandSample(d, uv.x, uv.y, 0, child, f.vertexStepMeters(10), true, f.vertexStepMeters(9), parent)
        expect(child.heightMeters).toBeCloseTo(f.heightMeters(d), 6)
        const prev = f.midbandSample(d, uv.x, uv.y, 0, sample(), f.vertexStepMeters(9))
        expect(parent).toEqual(prev)
        expect(f.midbandSample(d, uv.x, uv.y, 0, sample(), f.vertexStepMeters(3)).heightMeters).toBe(0)
        if (Math.abs(child.heightMeters) < 0.1) continue
        count++
        const e = new Vector3(d.z, 0, -d.x).normalize()
        const n = new Vector3().crossVectors(d, e)
        const derivative = (v: Vector3) =>
          (f.heightMeters(
            d
              .clone()
              .addScaledVector(v, 0.05 / radiusMeters)
              .normalize()
          ) -
            f.heightMeters(
              d
                .clone()
                .addScaledVector(v, -0.05 / radiusMeters)
                .normalize()
            )) /
          0.1
        f.midbandTilt(d, tilt)
        maxGradientError = Math.max(
          maxGradientError,
          Math.abs(tilt.x - derivative(e)),
          Math.abs(tilt.y - derivative(n))
        )
      }
      expect(count).toBeGreaterThan(10)
      expect(maxGradientError).toBeLessThan(0.002)
    }
  )

  it('certifies short camera moves across crater cells without charging a planet-wide peak at every metre', () => {
    const f = ground('impact')
    const step = f.vertexStepMeters(f.maxDetailLevel)
    // Includes cell corners shared by the two meshes. An eight-metre
    // segment above flat regolith must not need centimetre subdivision.
    for (let i = -64; i <= 64; ++i) {
      const x = step * i,
        y = step * (i % 7)
      const a = dir(x - 3.2, y + 2.4),
        b = dir(x + 3.2, y - 2.4)
      const upper = f.collisionRadiusUpperBoundUnits(a, b)
      const center = floor(f, a.clone().add(b).normalize())
      expect((upper - center) / unit).toBeLessThan(14)
      for (let k = 0; k <= 16; k++) {
        const d = a
          .clone()
          .lerp(b, k / 16)
          .normalize()
        expect(floor(f, d)).toBeLessThanOrEqual(upper)
      }
    }
  })

  it.each(profiles)('%s is continuous at the cube seam, and short sweeps bound the signed floor tightly', (profile) => {
    const f = ground(profile)
    for (let i = -25; i <= 25; i++) {
      const d = cubeFaceDirection(0, -1, i / 39, new Vector3())
      const other = cubeFaceDirection(4, 1, i / 39, new Vector3())
      expect(f.heightMeters(d)).toBeCloseTo(f.heightMeters(other), 5)
      const a = i % 2 ? d : dir(i * 737, 72)
      const b = a
        .clone()
        .add(new Vector3(0, 0.00015, 0.00009))
        .normalize()
      const bound = f.collisionRadiusUpperBoundUnits(a, b)
      for (let k = 0; k <= 16; k++)
        expect(
          floor(
            f,
            a
              .clone()
              .lerp(b, k / 16)
              .normalize()
          )
        ).toBeLessThanOrEqual(bound)
      const tight = f.collisionRadiusUpperBoundUnits(a, a)
      expect(tight).toBeGreaterThanOrEqual(floor(f, a))
      expect((tight - floor(f, a)) / unit).toBeLessThan(0.02)
    }
  })

  it.each(profiles)('%s keeps the collision floor above settled triangle interiors', (profile) => {
    const f = ground(profile),
      arrays = allocatePatchArrays(64, true),
      index = buildPatchIndex(64).array
    const { center } = buildTerrainPatchArrays(f, 0, 512, 512, 10, 64, 0, detailWrapFor(undefined), arrays, true)
    const vertex = (i: number) => new Vector3().fromArray(arrays.positions, i * 3).add(center)
    let highest = -Infinity,
      lowest = Infinity
    for (let i = 0; i < 64 * 64 * 6; i += 9) {
      const p = vertex(index[i])
        .add(vertex(index[i + 1]))
        .add(vertex(index[i + 2]))
        .multiplyScalar(1 / 3)
      const h = p.length() / unit - radiusMeters
      highest = Math.max(highest, h)
      lowest = Math.min(lowest, h)
      expect(p.length()).toBeLessThanOrEqual(floor(f, p.normalize()))
    }
    expect(highest - lowest).toBeGreaterThan(5)
  })
})
