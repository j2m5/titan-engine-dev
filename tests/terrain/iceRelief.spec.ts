import { Vector3 } from 'three'
import { describe, it, expect } from 'vitest'
import { Actor } from '@/core/models/Actor'
import { BEDROCK_STEP_RADIANS } from '@/core/terrain/cubeSphere'
import { IceRelief, iceRegion } from '@/core/terrain/iceRelief'
import { LandformField, impactSeeds, landformAxis } from '@/core/terrain/landformField'
import { midbandParamsOf } from '@/core/terrain/midbandParams'
import type { IceLandform } from '@/core/terrain/landformProfiles'

const radius = 1561000
const step = radius * BEDROCK_STEP_RADIANS
const profiles: IceLandform[] = ['ice-ridges', 'ice-plains', 'ice-faults', 'ice-craters', 'ice-grooves', 'ice-pits']

function field(landform: IceLandform, landformSeed = 21) {
  return new LandformField({ ...midbandParamsOf(Actor.find(21)!), landform, landformSeed }, radius, step)
}

const scratch = () => ({ heightMeters: 0, tiltE: 0, tiltN: 0, envelope: 0, octaveWeightSum: 0 })

/** Cross the main family perpendicularly. Remove fine ice chips as on approach. */
function transect(profile: IceLandform) {
  const forms = field(profile)
  const direction = landformAxis(21)
  const up = direction.clone().cross(new Vector3(0, 1, 0)).normalize()
  const v = new Vector3()
  const row: number[] = []
  for (let i = 0; i < 8192; ++i) {
    const a = i * BEDROCK_STEP_RADIANS
    v.copy(up).multiplyScalar(Math.cos(a)).addScaledVector(direction, Math.sin(a))
    const sample = scratch()
    forms.addSample(v, 0, 0, step * 6, sample, false, 0, 0, 0, 0)
    row.push(sample.heightMeters)
  }
  return row
}

describe('ice landforms in the shared physical surface', () => {
  it('fades ice craters that sit on the shell boundary within float precision', () => {
    // At this Callisto pixel one WebGL implementation rounded a centre
    // inside the shell and drew an entire bowl missing from the mesh.
    const relief = new IceRelief('ice-craters', 23)
    const up = new Vector3(0.25 - 12.5 / 512, 1 + 1.5 / 512, -1 + 14 / 512).normalize()
    const k = 1 / (BEDROCK_STEP_RADIANS * relief.bands[1][0])
    const axis = landformAxis(23, 1)
    const seeds = impactSeeds(23)
    const g = new Vector3()
    for (const rounding of [-0.00015, 0, 0.00015]) {
      const value = relief.sample(up, 1, k + rounding, seeds[1], seeds[2], axis, g)
      expect(Math.abs(value)).toBeLessThan(0.00001)
      expect(g.length()).toBeLessThan(0.0001)
    }
  })

  it('distinguishes ice histories even on bodies sharing a radius, map and seed', () => {
    const rows = profiles.map(transect)
    for (let i = 0; i < rows.length; i++) {
      for (let j = 0; j < i; j++) {
        const difference = rows[i].reduce((sum, h, k) => sum + Math.abs(h - rows[j][k]), 0)
        expect(difference / rows[i].length, profiles[i] + ' / ' + profiles[j]).toBeGreaterThan(1)
      }
    }
  })

  it('lets the two sides of an old Europa ridge weather independently', () => {
    const relief = new IceRelief('ice-ridges', 21)
    const axis = landformAxis(21)
    const root = axis.clone().cross(new Vector3(0, 1, 0)).normalize()
    const seeds = impactSeeds(21)
    const k = 1 / (BEDROCK_STEP_RADIANS * relief.bands[0][0])
    const dir = new Vector3(), gradient = new Vector3()
    const crests: number[] = []
    let pairs = 0, weathered = 0
    // Cross individual ridge pairs at 96 samples per spacing. Skip
    // distant neighbours and traces that have faded almost completely.
    for (let i = -5000; i <= 5000; i++) {
      const t = i / (96 * k)
      dir.copy(root).multiplyScalar(Math.cos(t)).addScaledVector(axis, Math.sin(t))
      crests.push(relief.sample(dir, 0, k, seeds[0], seeds[2], axis, gradient))
    }
    let previous = -100
    for (let i = 1; i < crests.length - 1; i++) {
      const h = crests[i]
      if (h < 0.003 || h <= crests[i - 1] || h < crests[i + 1]) continue
      if (i - previous >= 6 && i - previous < 22) {
        ++pairs
        if (Math.abs(h - crests[previous]) > 0.2 * Math.max(h, crests[previous])) ++weathered
      }
      previous = i
    }
    expect(pairs).toBeGreaterThan(30)
    expect(weathered / pairs).toBeGreaterThan(0.25)
  })

  it('leaves bright ridges in pairs on Europa, each enclosing a distinct lower trough', () => {
    const row = transect('ice-ridges')
    let pairs = 0
    for (let i = 17; i < row.length - 17; ++i) {
      if (row[i] > row[i - 1] || row[i] >= row[i + 1]) continue
      const left = Math.max(...row.slice(i - 17, i - 5))
      const right = Math.max(...row.slice(i + 6, i + 18))
      if (Math.min(left, right) > Math.max(26, row[i] + 30)) pairs++
    }
    expect(pairs).toBeGreaterThan(12)
    expect(row.filter((h) => Math.abs(h) < 3).length).toBeGreaterThan(row.length / 4)
  })

  it('incises deep fault floors and groups many smaller parallel grooves between quiet plains', () => {
    const faults = transect('ice-faults')
    const grooves = transect('ice-grooves')
    expect(Math.min(...faults)).toBeLessThan(-65)
    const peaks = (row: number[]) =>
      row.filter((h, i) => h > 10 && h >= row[i + 1] && h > row[i - 1]).length
    expect(peaks(grooves)).toBeGreaterThan(2 * peaks(faults))
    expect(grooves.filter((h) => Math.abs(h) < 1).length).toBeGreaterThan(1000)
  })

  it.each(['ice-ridges', 'ice-faults', 'ice-grooves'] as const)(
    '%s has quiet provinces separating sets of fractures', (profile) => {
      const row = transect(profile)
      let width = 0, longest = 0
      for (const height of row) {
        width = Math.abs(height) < 1 ? width + 1 : 0
        longest = Math.max(longest, width)
      }
      expect(longest).toBeGreaterThan(490)
    }
  )

  it.each([
    [151, 'ice-grooves', 0.26], [157, 'ice-grooves', 0.36], [69, 'ice-grooves', 0.41]
  ] as const)('limits the steepest exposed furrows on %i without erasing them', (id, profile, limit) => {
    const relief = new IceRelief(profile, id)
    const axis = landformAxis(id)
    const north = axis.clone().cross(new Vector3(0, 1, 0)).normalize()
    const seeds = impactSeeds(id)
    const k = 1 / (BEDROCK_STEP_RADIANS * relief.bands[0][0])
    const up = new Vector3(), gradient = new Vector3()
    const slopes = []
    for (let i = -5000; i < 5000; i++) {
      const t = i / (96 * k)
      up.copy(north).multiplyScalar(Math.cos(t)).addScaledVector(axis, Math.sin(t))
      relief.sample(up, 0, k, seeds[0], seeds[2], axis, gradient)
      slopes.push(gradient.projectOnPlane(up).length())
    }
    slopes.sort((a, b) => a - b)
    expect(slopes[9950]).toBeGreaterThan(0.08)
    expect(slopes[9950]).toBeLessThan(limit)
  })

  it.each([153, 159])('intermixes long stretches of refrozen ice with fault walls on %i', id => {
    const relief = new IceRelief('ice-faults', id)
    const seeds = impactSeeds(id)
    const axis = landformAxis(id)
    const k = 1 / (BEDROCK_STEP_RADIANS * relief.bands[0][0])
    const up = new Vector3(), gradient = new Vector3()
    let broken = 0, walls = 0
    for (let i = 0; i < 8192; ++i) {
      const y = (i + 0.5) / 4096 - 1
      const r = Math.sqrt(1 - y * y)
      up.set(Math.cos(2.4 * i) * r, y, Math.sin(2.4 * i) * r)
      const h = relief.sample(up, 0, k, seeds[0], seeds[2], axis, gradient)
      if (Math.abs(h) > 0.0001) broken++
      if (Math.abs(h) > 0.01) walls++
    }
    expect(broken / 8192).toBeLessThan(0.19)
    expect(walls).toBeGreaterThan(50)
  })

  it('applies regional terrain only to its own body and ice history', () => {
    expect(iceRegion('ice-faults', 25)).not.toBe(0)
    expect(iceRegion('ice-faults', 37)).not.toBe(iceRegion('ice-faults', 25))
    expect(iceRegion('ice-faults', 153)).toBe(0)
    expect(iceRegion('ice-pits', 25)).toBe(0)
    expect(iceRegion('ice-plains', 17)).toBe(0)
  })

  it('attenuates the same two families of grooves over the old dark crust of Ganymede', () => {
    const mapped = new IceRelief('ice-grooves', 22)
    const control = new IceRelief('ice-grooves', 0)
    const seeds = impactSeeds(22)
    const d = new Vector3(), g = new Vector3()
    // Hold the groove axes, spacing, seeds and map slope fixed. Compare
    // energy in the physical surface against the unmasked profile.
    for (const band of [0, 1]) {
      const k = 1 / (BEDROCK_STEP_RADIANS * mapped.bands[band][0])
      const axis = landformAxis(22, band)
      const ratio = (lat: number, lon: number) => {
        let local = 0, unmasked = 0
        for (let i = 0; i < 2048; ++i) {
          const phi = (lat + 1.8 * Math.sin(2.4 * i)) * Math.PI / 180
          const lambda = (lon - 2 + i / 512) * Math.PI / 180
          d.set(-Math.cos(phi) * Math.cos(lambda), Math.sin(phi), Math.cos(phi) * Math.sin(lambda))
          local += mapped.sample(d, band, k, seeds[band], seeds[2], axis, g) ** 2
          unmasked += control.sample(d, band, k, seeds[band], seeds[2], axis, g) ** 2
        }
        expect(unmasked).toBeGreaterThan(0)
        return Math.sqrt(local / unmasked)
      }
      expect(ratio(60.7, 61.14)).toBeCloseTo(1, 5)
      expect(ratio(36, 40)).toBeLessThan(0.2)
      expect(ratio(11, 269)).toBeLessThan(0.12)
      expect(ratio(16, 307)).toBeGreaterThan(0.5)
    }
  })

  it('concentrates fault relief near the south pole of Enceladus and in Charon’s canyon belt', () => {
    function roughness(id: number, lat: number) {
      const relief = new IceRelief('ice-faults', id)
      const seeds = impactSeeds(id), axis = landformAxis(id)
      const k = 1 / (BEDROCK_STEP_RADIANS * relief.bands[0][0])
      const g = new Vector3(), d = new Vector3()
      let sum = 0
      for (let i = 0; i < 8192; ++i) {
        const a = i * 2.399963, b = (lat + 6 * (2 * i / 8192 - 1)) * Math.PI / 180
        d.set(Math.cos(a) * Math.cos(b), Math.sin(b), Math.sin(a) * Math.cos(b))
        sum += Math.abs(relief.sample(d, 0, k, seeds[0], seeds[2], axis, g))
      }
      return sum / 8192
    }
    expect(roughness(25, -78)).toBeGreaterThan(4 * roughness(25, 0))
    expect(roughness(37, 0)).toBeGreaterThan(4 * roughness(37, -48))
  })

  it('splits the plates at Conamara without copying that landmark onto Veyra', () => {
    const europa = new IceRelief('ice-ridges', 21)
    const veyra = new IceRelief('ice-ridges', 156)
    const k = 1 / (BEDROCK_STEP_RADIANS * europa.bands[1][0])
    // Even with the *same* random sequence and axes, the local footprint
    // must only affect the region on the map it belongs to.
    const axis = landformAxis(21, 1)
    const seeds = impactSeeds(21)
    const dir = new Vector3(), gradient = new Vector3()
    const delta = (longitude: number) => {
      let sum = 0
      const lon = longitude * Math.PI / 180
      for (let i = 0; i < 2048; ++i) {
        const lat = (8.5 + 2.4 * i / 2048) * Math.PI / 180
        dir.set(-Math.cos(lon) * Math.cos(lat), Math.sin(lat), Math.sin(lon) * Math.cos(lat))
        const get = (ice: IceRelief) => ice.sample(dir, 1, k, seeds[1], seeds[2], axis, gradient)
        sum += Math.abs(get(europa) - get(veyra))
      }
      return sum * radius / k / 2048
    }
    expect(delta(87.3)).toBeGreaterThan(10)
    expect(delta(81)).toBe(0)
    expect(delta(-87.3)).toBe(0)
  })

  it('keeps low relief across Conamara’s floes between the steep broken edges', () => {
    const ice = new IceRelief('ice-ridges', 21)
    const axis = landformAxis(21, 1)
    const seeds = impactSeeds(21)
    const k = 1 / (BEDROCK_STEP_RADIANS * ice.bands[1][0])
    let gentle = 0, edges = 0, peak = 0
    const d = new Vector3(), g = new Vector3()
    // 38 km across. A grid of level polygons only has appreciable slopes at the seams.
    for (let i = 0; i < 4096; ++i) {
      const lat = (9.7 + 1.4 * (Math.floor(i / 64) / 64 - 0.5)) * Math.PI / 180
      const lon = (87.3 + 1.4 * ((i % 64) / 64 - 0.5)) * Math.PI / 180
      d.set(-Math.cos(lon) * Math.cos(lat), Math.sin(lat), Math.sin(lon) * Math.cos(lat))
      const h = ice.sample(d, 1, k, seeds[1], seeds[2], axis, g)
      peak = Math.max(peak, Math.abs(h))
      const slope = g.addScaledVector(d, -d.dot(g)).length()
      if (slope > 0.007 && slope < 0.08) gentle++
      if (slope >= 0.08) edges++
    }
    expect(gentle / 4096).toBeGreaterThan(0.33)
    expect(edges / 4096).toBeGreaterThan(0.03)
    expect(peak).toBeLessThan(ice.bands[1][2])
  })

  it('breaks Sputnik’s margin into steep-edged slabs without roughening its floor', () => {
    const relief = new IceRelief('ice-plains', 14)
    const axis = landformAxis(14, 1)
    const seeds = impactSeeds(14)
    const k = 1 / (BEDROCK_STEP_RADIANS * relief.bands[1][0])
    const up = new Vector3(), gradient = new Vector3()
    const slopes = (degrees: number) => {
      const row = []
      const lon = degrees * Math.PI / 180
      for (let i = 0; i < 2048; ++i) {
        const lat = (12 + 4 * i / 2048) * Math.PI / 180
        up.set(-Math.cos(lon) * Math.cos(lat), Math.sin(lat), Math.sin(lon) * Math.cos(lat))
        relief.sample(up, 1, k, seeds[1], seeds[2], axis, gradient)
        row.push(gradient.projectOnPlane(up).length())
      }
      return row
    }
    const margin = slopes(160.4), floor = slopes(178.69)
    const scarps = (row: number[]) => row.filter((v) => v > 0.13).length
    expect(scarps(margin)).toBeGreaterThan(100)
    expect(scarps(margin)).toBeGreaterThan(4 * scarps(floor))
    expect(margin.filter((v) => v < 0.018).length).toBeGreaterThan(750)
  })

  it.each([
    { profile: 'ice-ridges', id: 21, lat: 9.7, lon: 86.0 },
    { profile: 'ice-plains', id: 14, lat: 14, lon: 160.4 },
    { profile: 'ice-plains', id: 16, lat: 34, lon: -26 },
    { profile: 'ice-pits', id: 36, lat: -20, lon: 278 },
    { profile: 'ice-faults', id: 25, lat: -69, lon: 218 },
    { profile: 'ice-faults', id: 26, lat: -7, lon: 159 },
    { profile: 'ice-faults', id: 27, lat: -8, lon: 240 },
    { profile: 'ice-faults', id: 32, lat: -32, lon: 150 },
    { profile: 'ice-faults', id: 34, lat: -24, lon: 155 },
    { profile: 'ice-faults', id: 37, lat: 11, lon: 83 },
    { profile: 'ice-faults', id: 37, lat: 15, lon: 128 },
    { profile: 'ice-grooves', id: 22, lat: 41, lon: 63 },
    { profile: 'ice-grooves', id: 31, lat: -19, lon: 165 }
  ] as const)('matches both tangent slopes through the regional blend for $profile on $id', ({ profile, id, lat, lon }) => {
    const relief = new IceRelief(profile, id)
    const axis = landformAxis(id, 1)
    const seeds = impactSeeds(id)
    const k = 1 / (BEDROCK_STEP_RADIANS * relief.bands[1][0])
    const dir = new Vector3(), east = new Vector3(), north = new Vector3()
    const g = new Vector3(), delta = new Vector3(), tmp = new Vector3()
    const epsilon = 1e-6
    let worst = 0
    // Cross both steep walls and the smooth region boundary. A gradient
    // of the unmasked heights alone misses the varying slab weight.
    for (let i = 0; i < 1024; ++i) {
      const phi = (lat + 2.3 * Math.sin(2.4 * i)) * Math.PI / 180
      const lambda = (lon - 2 + i / 256) * Math.PI / 180
      dir.set(-Math.cos(phi) * Math.cos(lambda), Math.sin(phi), Math.cos(phi) * Math.sin(lambda))
      east.set(Math.sin(lambda), 0, Math.cos(lambda))
      north.crossVectors(dir, east)
      relief.sample(dir, 1, k, seeds[1], seeds[2], axis, g)
      for (const tangent of [east, north]) {
        const sample = (h: number) => {
          delta.copy(dir).addScaledVector(tangent, h / k).normalize()
          return relief.sample(delta, 1, k, seeds[1], seeds[2], axis, tmp)
        }
        const slope = (sample(epsilon) - sample(-epsilon)) / (2 * epsilon)
        worst = Math.max(worst, Math.abs(slope - g.dot(tangent)))
      }
    }
    expect(worst).toBeLessThan(0.0001)
  })

  it('avoids a regular lattice of dimples on Triton during descent', () => {
    const f = field('ice-pits', 36)
    const period = 162 * BEDROCK_STEP_RADIANS
    const d = new Vector3()
    let x = 0, y = 0, weight = 0
    // Fourier component at the cell frequency, averaged over 400 cells.
    for (let i = 0; i < 200; ++i) {
      for (let j = 0; j < 200; ++j) {
        d.y = (i - 100) * period / 10
        d.z = (j - 100) * period / 10
        d.x = Math.sqrt(1 - d.y ** 2 - d.z ** 2)
        const sample = scratch()
        f.addSample(d, 0, 0, step * 8, sample, false, 0, 0, 0, 0)
        x += sample.heightMeters * Math.cos((2 * Math.PI * d.z) / period)
        y += sample.heightMeters * Math.sin((2 * Math.PI * d.z) / period)
        weight += Math.abs(sample.heightMeters)
      }
    }
    expect(Math.hypot(x, y) / weight).toBeLessThan(0.10)
  })

  it('localises the large polygons to the Sputnik basin on Pluto, keeping the opposite hemisphere rough', () => {
    const pluto = field('ice-plains', 14)
    const relief = (sign: number) => {
      const row = []
      for (let i = -1500; i < 1500; ++i) {
        const d = new Vector3(sign, 0.317, i * BEDROCK_STEP_RADIANS * 5).normalize()
        const sample = scratch()
        pluto.addSample(d, 0, 0, step * 12, sample, false, 0, 0, 0, 0)
        row.push(sample.heightMeters)
      }
      return Math.max(...row) - Math.min(...row)
    }
    expect(relief(1)).toBeGreaterThan(30)
    expect(relief(-1)).toBeLessThan(1)
    expect(pluto.heightMeters(new Vector3(-1, 0, 0), 0, 0.45)).not.toBe(0)
  })

  it.each(profiles)('%s keeps gradients and swept bounds consistent across slopes and shorelines', (profile) => {
    const f = new LandformField(
      { ...midbandParamsOf(Actor.find(14)!), landform: profile, waterLevelMeters: 0 },
      radius,
      step
    )
    let error = 0
    for (let i = 1; i < 900; ++i) {
      const y = 2 * i / 900 - 1, t = 2.399963 * i, r = Math.sqrt(1 - y * y)
      const d = new Vector3(r * Math.cos(t), y, r * Math.sin(t))
      const east = new Vector3(d.z, 0, -d.x).normalize()
      const v = (s: number) => d.clone().addScaledVector(east, s / radius).normalize()
      const h = (0.25 + (i % 23) / 8) * f.maxAmplitudeMeters
      const slope = 0.017 * (i % 20)
      const height = (s: number) => f.heightMeters(v(s), h + s * 0.12, slope + s * 0.0008)
      const sample = scratch()
      f.addSample(d, h, slope, step, sample, true, 0.12, 0, 0.0008, 0)
      error = Math.max(error, Math.abs((height(0.01) - height(-0.01)) / 0.02 - sample.tiltE))
      const upper = f.upperMeters(d, 3 / radius, { min: h - 1, max: h + 1 }, { min: slope - 0.005, max: slope + 0.005 })
      expect(height(3)).toBeLessThanOrEqual(upper + 1e-8)
      expect(Math.abs(height(0))).toBeLessThanOrEqual(f.maxAmplitudeMeters)
    }
    expect(error).toBeLessThan(0.001)
  })
})
