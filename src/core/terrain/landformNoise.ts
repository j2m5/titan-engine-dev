import type { Vector3 } from 'three'
import { boulderRandom as random } from './boulderScatter'

export const smooth = (t: number) => t * t * (3 - 2 * t)
export const derivative = (t: number) => 6 * t * (1 - t)
export const mix = (a: number, b: number, t: number) => a + (b - a) * t

/** C1 value noise with an analytic gradient. Values are in [-1,1] and each partial is bounded by 3. */
export function fieldNoise(x: number, y: number, z: number, seed: number, gradient: Vector3): number {
  const i = Math.floor(x),
    j = Math.floor(y),
    k = Math.floor(z)
  const u = x - i,
    v = y - j,
    w = z - k,
    a = smooth(u),
    b = smooth(v),
    c = smooth(w)
  const x0 = seed ^ Math.imul(i, 73856093),
    x1 = seed ^ Math.imul(i + 1, 73856093)
  const y0 = Math.imul(j, 19349663),
    y1 = Math.imul(j + 1, 19349663)
  const z0 = Math.imul(k, 83492791),
    z1 = Math.imul(k + 1, 83492791)
  const a0 = random(x0 ^ y0 ^ z0),
    a1 = random(x1 ^ y0 ^ z0),
    b0 = random(x0 ^ y1 ^ z0),
    b1 = random(x1 ^ y1 ^ z0)
  const c0 = random(x0 ^ y0 ^ z1),
    c1 = random(x1 ^ y0 ^ z1),
    d0 = random(x0 ^ y1 ^ z1),
    d1 = random(x1 ^ y1 ^ z1)
  const ax = mix(a0, a1, a),
    bx = mix(b0, b1, a),
    cx = mix(c0, c1, a),
    dx = mix(d0, d1, a)
  const low = mix(ax, bx, b),
    high = mix(cx, dx, b)
  gradient.set(
    2 * derivative(u) * mix(mix(a1 - a0, b1 - b0, b), mix(c1 - c0, d1 - d0, b), c),
    2 * derivative(v) * mix(bx - ax, dx - cx, c),
    2 * derivative(w) * (high - low)
  )
  return 2 * mix(low, high, c) - 1
}
