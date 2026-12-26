import { describe, expect, it, vi } from 'vitest'
import { KeplerianModel } from '@/core/libs/KeplerianModel'
import { Actor } from '@/core/models/Actor'
import { DEFAULT_COMET } from '@/core/renderables/Comet/cometProfile'
import { activityAt, tailAt } from '@/core/renderables/Comet/cometActivity'

const orbit = new KeplerianModel(Actor.find(168)!)
const tp = 2446470.958961021
const at = (jd: number, luminosity = 1) => activityAt(orbit, DEFAULT_COMET, jd, luminosity)

describe('comet activity at simulation time', () => {
  it('peaks after passage, fades on departure and vanishes at aphelion', () => {
    expect(at(tp + 7)).toBeGreaterThan(at(tp))
    expect(at(tp + 25)).toBeGreaterThan(at(tp - 25))
    expect(at(tp + 25)).toBeGreaterThan(at(tp + 90))
    expect(at(tp + 90)).toBeGreaterThan(0)
    expect(at(tp + orbit.period / 2)).toBe(0)
    expect(at(2461401.5)).toBe(0)
  })

  it('applies the host luminosity and stays finite even under extreme lighting', () => {
    expect(at(tp, 0)).toBe(0)
    expect(at(tp, 0.1)).toBeLessThan(at(tp))
    expect(at(tp, 1e15)).toBeCloseTo(1)
    expect(activityAt(orbit, { ...DEFAULT_COMET, activity: 0 }, tp, 1)).toBe(0)
  })

  it('does not depend on frame order or reuse mutable points on a date jump', () => {
    const initial = tailAt(orbit, DEFAULT_COMET, tp)
    const snapshot = structuredClone(initial)
    tailAt(orbit, DEFAULT_COMET, tp + 150)
    expect(structuredClone(initial)).toEqual(snapshot)
    expect(tailAt(orbit, DEFAULT_COMET, tp)).toEqual(initial)
    const next = tailAt(orbit, DEFAULT_COMET, 2474034.220125398)
    expect(next.antiSun.distanceTo(initial.antiSun)).toBeLessThan(1e-6)
  })

  it.each([-80, -25, -0.001, 0, 0.001, 25, 80])('keeps ions antisolar and dust trailing at day %d', days => {
    const date = tp + days
    const { position, velocity } = orbit.getStateByEpoch(date)
    const { antiSun, dust } = tailAt(orbit, DEFAULT_COMET, date)
    expect(antiSun.dot(position.normalize())).toBeCloseTo(1, 8)
    const tangent = velocity.addScaledVector(antiSun, -velocity.dot(antiSun)).normalize()
    expect(dust.length).toBeGreaterThanOrEqual(2)
    for (const curve of dust) {
      expect(curve[0].length()).toBe(0)
      for (const point of curve) expect(point.toArray().every(Number.isFinite)).toBe(true)
      const tip = curve.at(-1)!
      expect(tip.dot(tangent)).toBeLessThan(0)
      expect(tip.angleTo(antiSun)).toBeGreaterThan(curve[1].angleTo(antiSun))
    }
    const fine = dust[0].at(-1)!
    const heavy = dust.at(-1)!.at(-1)!
    expect(fine.angleTo(antiSun)).toBeLessThan(heavy.angleTo(antiSun))
    expect(fine.length()).toBeGreaterThan(1e6)
  })

  it('shares orbital elements across the entire dust history of one frame', () => {
    const actor = Actor.find(168)!
    const reads = vi.spyOn(actor, 'orbit', 'get')
    try {
      const { dust } = tailAt(new KeplerianModel(actor), DEFAULT_COMET, tp)
      expect(dust.at(-1)!.length).toBeGreaterThan(20)
      // One set of elements and a normal, independent of the number of grains and integration steps.
      expect(reads.mock.calls.length).toBeLessThan(16)
    } finally {
      reads.mockRestore()
    }
  })

  it('shorter dust extent selects younger grains with less orbital curvature', () => {
    const short = tailAt(orbit, { ...DEFAULT_COMET, dustLengthKm: 3000000 }, tp)
    const normal = tailAt(orbit, DEFAULT_COMET, tp)
    const tip = normal.dust[0].at(-1)!
    const near = short.dust[0].at(-1)!
    expect(tip.length()).toBeGreaterThan(8e6)
    expect(tip.length()).toBeLessThan(13e6)
    expect(near.length()).toBeLessThan(0.35 * tip.length())
    expect(near.angleTo(short.antiSun)).toBeLessThan(tip.angleTo(normal.antiSun))
  })
})
