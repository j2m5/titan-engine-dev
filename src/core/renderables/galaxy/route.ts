import { MathUtils, Vector3 } from 'three'

/** Seconds, cylindrical radius and height (kpc), azimuth, depression, bearing
 * relative to the centre, roll, vertical FOV (degrees), relative exposure. */
type Key = [number, number, number, number, number, number, number, number, number]

const track: Key[] = [
  [0, 0.05, 37.4, 112, 89.924, 0, -13, 50, 1.1],
  [5, 14.5, 31, 98, 65.1, 0, -7, 50, 1.11],
  [11, 24.8, 13.2, 72, 30.5, 1.5, 12, 50, 1.09],
  [15, 26.8, 4.23, 58, 10.8, 0, 9, 50, 0.99],
  [20, 25.8, 0.425, 45, 1.1, 0, -6, 50, 0.91],
  [23, 23.5, 1.97, 32, 5.25, 1.2, -11, 50, 1],
  [28, 16.3, 4.04, 13, 16.3, 5, -11, 52, 0.97],
  [33, 10.41, 2.25, 1.1, 18.9, 13, -12, 56, 0.82],
  [37, 9.21, 0.82, -1.7, 8.2, 18, -8, 62, 0.89],
  [41, 8.65, 0.25, -2.1, 3.8, 27, 3, 68, 0.99],
  [45, 8.32, 0.104, -0.91, 2.3, 18, 1, 71, 1.12],
  [50, 8.15, 0.016, 0, 0.112, 0, -11, 74, 1.16],
  [54, 8.19, 0.041, 0.44, 1.36, 20, -7, 73, 1.16],
  [60, 8.36, 0.117, 2.3, 1.86, 69, 12, 67, 1.24],
  [64, 8.36, 0.137, 4.7, 3.8, 81, 8, 66, 1.24],
  [68, 8.308, 0.148, 6.774, 4.9, 91, -1, 65, 1.19],
  [72, 8.324, 0.156, 9.21, 9, 92, -8, 64, 1.16],
  [76, 8.31, 0.113, 10.05, 2.1, 97, -11, 62, 1.18],
  [80, 8.306, 0.107, 10.34, 0.4, 100, -9, 62, 1.2],
  [85, 8.31, 0.132, 10.63, 11.93, 98, -2, 64, 1.19],
  [90, 8.365, 0.128, 10.621, 10, 78, 7, 67, 1.19]
]

export const tourDuration = track[track.length - 1][0]

export const tourStops = [
  { time: 0, name: 'Face-on', caption: 'Above the galactic disk' },
  { time: 11, name: 'Spiral', caption: 'The bar and spiral arms' },
  { time: 20, name: 'Edge-on', caption: 'The dust lane' },
  { time: 33, name: 'Descent', caption: 'Approaching the galactic plane' },
  { time: 50, name: 'Sun', caption: 'The solar neighbourhood' },
  { time: 60, name: 'Local Arm', caption: 'Along the Local Arm' },
  { time: 85, name: 'Cluster', caption: 'A young star cluster' }
] as const

const pole = new Vector3(0, 0, 1)

/** A right/up/forward frame. The disk is in XY, the Sun is on +Y. */
export class GalaxyView {
  readonly eye = new Vector3()
  readonly right = new Vector3()
  readonly up = new Vector3()
  readonly forward = new Vector3()
  lens = 1
  exposure = 1

  fittedLens(aspect: number): number {
    // Keep the entire distant disk in portrait. Retain the local FOV inside the arms.
    const distance = MathUtils.clamp((this.eye.length() - 8) / 16, 0, 1)
    return this.lens * (1 + distance * Math.max(0, 1.38 / aspect - 1))
  }

  rotate(yaw: number, pitch: number, roll: number): void {
    this.forward.applyAxisAngle(this.up, -yaw)
    this.right.crossVectors(this.forward, this.up).normalize()
    this.forward.applyAxisAngle(this.right, pitch).normalize()
    this.right.applyAxisAngle(this.forward, -roll)
    this.up.crossVectors(this.right, this.forward).normalize()
  }
}

// Monotone cubic Hermite interpolation. Zero slope at each reversal prevents
// undershooting the plane and overshooting the close approach to a cluster.
const slopes = track.map((key, index) => key.map((value, channel) => {
  const prev = track[index - 1]
  const next = track[index + 1]
  if (!prev || !next) return 0
  const left = (value - prev[channel]) / (key[0] - prev[0])
  const right = (next[channel] - value) / (next[0] - key[0])
  return left * right <= 0 ? 0 : 2 * left * right / (left + right)
}))

export function sampleTour(seconds: number, view = new GalaxyView()): GalaxyView {
  const t = MathUtils.clamp(seconds, 0, tourDuration)
  let i = 0
  while (i + 2 < track.length && track[i + 1][0] < t) i++
  const a = track[i]
  const b = track[i + 1]
  const dt = b[0] - a[0]
  const x = (t - a[0]) / dt
  const value = (channel: number): number =>
    a[channel] + (b[channel] - a[channel]) * x * x * (3 - 2 * x) +
    dt * x * (1 - x) * ((1 - x) * slopes[i][channel] - x * slopes[i + 1][channel])

  const radius = value(1)
  const azimuth = value(3) * MathUtils.DEG2RAD
  const depression = value(4) * MathUtils.DEG2RAD
  const bearing = value(5) * MathUtils.DEG2RAD - azimuth
  const horizontal = Math.cos(depression)
  view.eye.set(radius * Math.sin(azimuth), radius * Math.cos(azimuth), value(2))
  view.forward.set(Math.sin(bearing) * horizontal, -Math.cos(bearing) * horizontal, -Math.sin(depression))
  view.right.crossVectors(view.forward, pole).normalize().applyAxisAngle(view.forward, -value(6) * MathUtils.DEG2RAD)
  view.up.crossVectors(view.right, view.forward)
  view.lens = 2 * Math.tan(value(7) * MathUtils.DEG2RAD / 2)
  view.exposure = value(8)
  return view
}
