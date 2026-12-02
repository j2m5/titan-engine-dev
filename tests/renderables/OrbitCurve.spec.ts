import { describe, expect, it, vi } from 'vitest'
import { Quaternion, Vector3 } from 'three'
import { Orbit } from '@/core/models/Orbit'
import { Actor } from '@/core/models/Actor'
import { KeplerianModel } from '@/core/libs/KeplerianModel'
import { OrbitCurve } from '@/core/renderables/utils/OrbitCurve'

describe('OrbitCurve', () => {
  it('samples eccentric anomaly in AU with exact closure and the supplied target', () => {
    const curve = new OrbitCurve(new Orbit({ semiMajorAxis: 2, eccentricity: 0.5 }))
    const target = new Vector3()
    expect(curve.closed).toBe(true)
    expect(curve.pointAt(0, target)).toBe(target)
    expect(target.toArray()).toEqual([1, 0, 0])
    const quarter = curve.pointAt(0.25, target)
    expect(quarter.x).toBeCloseTo(-1, 12)
    expect(quarter.y).toBeCloseTo(0, 12)
    expect(quarter.z).toBeCloseTo(-Math.sqrt(3), 12)
    expect(curve.pointAt(1, target).toArray()).toEqual([1, 0, 0])
  })

  it.each([1.5, 1 + Number.EPSILON, 1e100])('keeps the e=%s hyperbola open, symmetric and bounded', (e) => {
    const curve = new OrbitCurve(new Orbit({ semiMajorAxis: -2, eccentricity: e }))
    expect(curve.closed).toBe(false)
    const first = curve.pointAt(0, new Vector3())
    const last = curve.pointAt(1, new Vector3())
    expect(last.length() / (100 * Math.max(2, 2 * (e - 1)))).toBeCloseTo(1, 12)
    expect(first.x).toBe(last.x)
    expect(first.z).toBe(-last.z)
    expect(first.distanceTo(last)).toBeGreaterThan(0)
    expect(curve.pointAt(0.5, new Vector3()).toArray()).toEqual([2 * (e - 1), 0, 0])
  })

  it('retains the tiny periapsis of a nearly parabolic ellipse', () => {
    const e = 1 - Number.EPSILON
    const curve = new OrbitCurve(new Orbit({ semiMajorAxis: 2, eccentricity: e }))
    expect(curve.pointAt(0, new Vector3()).x).toBe(2 * Number.EPSILON)
    const point = curve.pointAt(1e-10, new Vector3())
    expect(Number.isFinite(point.length())).toBe(true)
    expect(point.x).toBeLessThan(2 * Number.EPSILON)
  })

  it('matches geometry values across model instances and ignores phase and period', () => {
    const orbit = new Orbit({ semiMajorAxis: 2, eccentricity: 0.5 })
    const curve = new OrbitCurve(orbit)
    expect(
      curve.matches(new Orbit({ ...orbit.attributes, id: 99, epoch: 42, period: 42, meanAnomalyAtEpoch: 42 }))
    ).toBe(true)
    for (const key of ['semiMajorAxis', 'eccentricity', 'inclination', 'ascendingNode', 'argOfPeriapsis'] as const) {
      expect(curve.matches(new Orbit({ ...orbit.attributes, [key]: 3 }))).toBe(false)
    }
    orbit.setAttribute('semiMajorAxis', 4)
    expect(curve.matches(orbit)).toBe(false)
    expect(curve.pointAt(0, new Vector3()).x).toBe(1)
  })

  it('uses the physical orbital frame without reading the model while sampling', () => {
    const orbit = new Orbit({
      semiMajorAxis: 2,
      eccentricity: 0.5,
      inclination: 30,
      ascendingNode: 40,
      argOfPeriapsis: 50
    })
    const curve = new OrbitCurve(orbit)
    const model = new KeplerianModel({ orbit } as Actor)
    const expected = new Vector3(1, 0, 0)
      .applyQuaternion(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), (50 * Math.PI) / 180))
      .applyQuaternion(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), (30 * Math.PI) / 180))
      .applyQuaternion(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), (40 * Math.PI) / 180))
      .applyQuaternion(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2))
    expect(curve.pointAt(0, new Vector3()).distanceTo(expected)).toBeLessThan(1e-14)
    expect(new Vector3(1, 0, 0).applyQuaternion(model.getOrbitalFrameQuaternion()).distanceTo(expected)).toBeLessThan(
      1e-14
    )
    const reads = vi.spyOn(orbit, 'getAttribute')
    curve.pointAt(0.4, new Vector3())
    expect(reads).not.toHaveBeenCalled()
    reads.mockRestore()
    orbit.setAttribute('inclination', 70)
    expect(
      new Vector3(1, 0, 0).applyQuaternion(model.getOrbitalFrameQuaternion()).distanceTo(expected)
    ).toBeGreaterThan(0.1)
  })
})
