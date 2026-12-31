import { Vector2, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { proceduralSurfaceUniforms, surfaceParams } from '@/core/materials/proceduralSurfaceUniforms'
import { Actor } from '@/core/models/Actor'
import { BEDROCK_STEP_RADIANS, cubeFaceCoordinates } from '@/core/terrain/cubeSphere'
import { detailWrapFor } from '@/core/terrain/detailWrap'
import { LandformField } from '@/core/terrain/landformField'
import { midbandCacheKey, midbandParamsOf, resolveMidbandParams } from '@/core/terrain/midbandParams'
import { basinBands, sampleBasins } from '@/core/terrain/proceduralBasins'
import { terrainDataOf } from '@/core/terrain/terrainClassPresets'
import { TerrainHeightField } from '@/core/terrain/TerrainHeightField'
import { allocatePatchArrays, buildTerrainPatchArrays } from '@/core/terrain/terrainPatchGeometry'

const radius = 1740000
const step = radius * BEDROCK_STEP_RADIANS
const sample = () => ({ heightMeters: 0, tiltE: 0, tiltN: 0, envelope: 0, octaveWeightSum: 0 })

function direction(i: number) {
  const y = (i + 0.5) / 2048 - 1
  const r = Math.sqrt(1 - y * y)
  return new Vector3(r * Math.cos(i * 2.4), y, r * Math.sin(i * 2.4))
}

describe('procedural basins', () => {
  it('distinguishes different seeds sharing the same elevation map and rendering owner', () => {
    const data = terrainDataOf(Actor.find(93)!)
    const params = (seed: number) => resolveMidbandParams({
      ...data, proceduralSurface: { ...data.proceduralSurface, seed }
    }, 'clone', 93)
    expect(midbandCacheKey(params(931))).not.toEqual(midbandCacheKey(params(932)))
    expect(midbandCacheKey(params(931))).toEqual(midbandCacheKey(midbandParamsOf(Actor.find(93)!)))
    expect(params(0).basinSeed).toBe(0)
    expect(() => params(0.5)).toThrow(/clone.*seed/)
  })

  it('retains the big impacts but renews more of the small craters on younger surfaces', () => {
    const actor = Actor.find(93)!
    const data = terrainDataOf(actor)
    const crust = (surfaceAge: number) => {
      const proceduralSurface = { ...data.proceduralSurface!, surfaceAge }
      const params = resolveMidbandParams({ ...data, proceduralSurface }, 'clone', 93)
      const bands = basinBands(params.basinSeed!, params.landform, params.surfaceAge)
      const uniforms = proceduralSurfaceUniforms(surfaceParams(actor, proceduralSurface))
      expect(uniforms.uBasinBands.value.map(b => b.z)).toEqual(bands.map(b => b.density))
      return { bands, key: midbandCacheKey(params) }
    }
    const young = crust(0.08), old = crust(0.91)
    expect(young.key).not.toEqual(old.key)
    expect(young.bands[0]).toEqual(old.bands[0])
    expect(old.bands[4].density).toBeGreaterThan(2 * young.bands[4].density)
    expect(old.bands[4].density).toBeLessThanOrEqual(1)
    expect(crust(0.5).bands).toEqual(basinBands(931, 'impact'))
  })

  it('adds broad depressions and raised rims only to the 33 synthetic surfaces', () => {
    let count = 0
    for (const actor of Actor.all().all()) {
      const data = terrainDataOf(actor)
      const params = midbandParamsOf(actor)
      if (!data.proceduralSurface) {
        expect(params.basinSeed).toBeUndefined()
        continue
      }
      count++
      const field = new LandformField(params, radius, step)
      let low = 0, high = 0
      for (let i = 0; i < 4096; ++i) {
        const s = sample()
        field.addSample(direction(i), 0, 0, 16 * step, s, false, 0, 0, 0, 0)
        low = Math.min(low, s.heightMeters)
        high = Math.max(high, s.heightMeters)
      }
      const name = actor.getAttribute('name')
      expect(low, name).toBeLessThan(-15)
      expect(high, name).toBeGreaterThan(4)
    }
    expect(count).toBe(33)
  })

  it('retains the central peak of a fresh large basin and softens a neighbouring old one', () => {
    const bands = basinBands(931, 'impact').slice(0, 1)
    const sum = new Vector3(), gradient = new Vector3()
    const sample = (d: Vector3) => sampleBasins(bands, d, 0, gradient, sum)
    function transect(up: Vector3, r: number) {
      const across = new Vector3(1, 0.5, -0.4).projectOnPlane(up).normalize()
      const at = (q: number) => sample(up.clone().addScaledVector(across, q * r).normalize())
      const floor = at(0.28)
      const delta = 1e-7
      const left = at(0.63 - delta / r), right = at(0.63 + delta / r)
      const ray = up.clone().addScaledVector(across, 0.63 * r)
      const length = ray.length()
      sample(ray.normalize())
      const slope = sum.dot(across.clone().projectOnPlane(ray)) / length
      expect(slope).toBeCloseTo((right - left) / (2 * delta), 5)
      const crest = at(1)
      return { peak: (at(0) - floor) / -floor, slope, crest, depth: -floor / r }
    }
    // Two fixed coordinates on the first Korriban moon. Both are clear
    // of other impacts in this band. Thrash the tile cache between visits.
    const fresh = new Vector3(0.423393861, 0.466440495, 0.776640781).normalize()
    const old = new Vector3(0.158863629, -0.587722179, 0.793312667).normalize()
    const a = transect(fresh, 0.06773928)
    for (let i = 0; i < 4096; ++i) sample(direction(i))
    const b = transect(old, 0.05416515)
    expect(transect(fresh, 0.06773928)).toEqual(a)
    expect(a.peak).toBeGreaterThan(0.17)
    expect(b.peak).toBeLessThan(0.06)
    expect(a.depth).toBeGreaterThan(b.depth * 2)
    expect(a.crest).toBeGreaterThan(b.crest)
  })

  it('keeps the light and dark deposits of local relief even on the floor of a large basin', () => {
    const data = { width: 16, height: 8, minMeters: 0, maxMeters: 0, data: new Uint16Array(128) }
    const params = midbandParamsOf(Actor.find(93)!)
    const local = new TerrainHeightField(data, radius / 1000, { ...params, basinSeed: undefined })
    const field = new TerrainHeightField(data, radius / 1000, params)
    const up = new Vector3(0.42339386, 0.46644049, 0.77664078).normalize()
    const uv = new Vector2()
    const face = cubeFaceCoordinates(up, uv)
    // Orbital shading carries the basin itself. Only the small structures
    // should contribute to the patch's normalised midShade and its parent.
    expect(field.heightMeters(up)).toBeLessThan(local.heightMeters(up) - 300)
    const patch = (f: TerrainHeightField) => {
      const a = allocatePatchArrays(64, true)
      const x = Math.floor((uv.x + 1) * 512), y = Math.floor((uv.y + 1) * 512)
      buildTerrainPatchArrays(f, face, x, y, 10, 64, 0, detailWrapFor(undefined), a, true)
      return a
    }
    const a = patch(field), b = patch(local)
    const maxDiff = (a: Float32Array, b: Float32Array) => a.reduce((r, v, i) => Math.max(r, Math.abs(v - b[i])), 0)
    expect(maxDiff(a.midShades!, b.midShades!)).toBeLessThan(1e-6)
    expect(maxDiff(a.morph!.midShades, b.morph!.midShades)).toBeLessThan(1e-6)
  })

  it('bounds overlapping basins and keeps sparse impacts out of the worst-case LOD estimate', () => {
    for (const id of [93, 150, 151, 152, 156, 161]) {
      const params = midbandParamsOf(Actor.find(id)!)
      const local = new LandformField({ ...params, basinSeed: undefined }, radius, step)
      const field = new LandformField(params, radius, step)
      expect(field.maxAmplitudeMeters - local.maxAmplitudeMeters).toBeLessThan(0.001 * radius)
      let previous = 0
      for (let i = 0; i < 13; ++i) {
        const spacing = step * 2 ** i
        const localError = local.residualAmplitudeMeters(spacing) * local.selectionWeight
        expect(local.selectionErrorMeters(spacing)).toBeCloseTo(localError, 9)
        const extra = field.selectionErrorMeters(spacing) - localError
        expect(extra).toBeGreaterThanOrEqual(previous - 1e-8)
        expect(extra).toBeLessThanOrEqual(0.00031 * radius)
        expect(extra).toBeLessThanOrEqual(field.residualAmplitudeMeters(spacing) + 1e-8)
        previous = extra
      }
      expect(previous).toBeGreaterThan(0)
    }
  })

  it('keeps filtered mesh samples within the residual and reproduces the gradient of the filtered mesh', () => {
    const field = new LandformField(midbandParamsOf(Actor.find(93)!), radius, step)
    let slopes = 0
    for (let i = 0; i < 4096; ++i) {
      const d = direction(i)
      const s = sample()
      const spacing = step * 32
      const value = (p: Vector3) => {
        const out = sample()
        field.addSample(p, 0, 0, spacing, out, true, 0, 0, 0, 0)
        return out
      }
      const coarse = value(d)
      field.addSample(d, 0, 0, 0, s, true, 0, 0, 0, 0)
      expect(s.heightMeters).toBeCloseTo(field.heightMeters(d, 0, 0), 6)
      expect(Math.abs(s.heightMeters - coarse.heightMeters)).toBeLessThanOrEqual(field.residualAmplitudeMeters(spacing) + 1e-6)
      expect(Math.abs(s.heightMeters)).toBeLessThanOrEqual(field.maxAmplitudeMeters)
      if (Math.abs(coarse.tiltN) + Math.abs(coarse.tiltE) < 0.01) continue
      const east = new Vector3(d.z, 0, -d.x).normalize()
      const north = d.clone().cross(east)
      const diff = (axis: Vector3) => {
        const h = (m: number) => value(d.clone().addScaledVector(axis, m / radius).normalize()).heightMeters
        return (h(0.01) - h(-0.01)) / 0.02
      }
      expect(coarse.tiltE).toBeCloseTo(diff(east), 5)
      expect(coarse.tiltN).toBeCloseTo(diff(north), 5)
      ++slopes
    }
    expect(slopes).toBeGreaterThan(30)
  })
})
