import { ImprovedNoise } from 'three/examples/jsm/math/ImprovedNoise.js'
import type { HeightMapData } from '../../src/core/terrain/heightMapFormat'

export const YAVIN_CLOUD_SEED = 0x59415634
export const YAVIN_CLOUD_PATH = 'planets/StarWars/yavin/iv/yavin4_coverage.png'

const noise = new ImprovedNoise()
const water = -667.2
const ox = YAVIN_CLOUD_SEED & 255
const oy = (YAVIN_CLOUD_SEED >>> 8) & 255
const oz = YAVIN_CLOUD_SEED >>> 16
const clamp = (x: number) => Math.max(0, Math.min(1, x))

// Sample the same north-first rows as TEHM. Heights below the water line
// cannot lift clouds. Use a fixed angular baseline regardless of output size.
export function createYavinCloudCoverage(map: HeightMapData, width = 2048) {
  if (
    !Number.isInteger(width) ||
    width < 4 ||
    width % 2 ||
    map.width < 2 ||
    map.height < 2 ||
    map.data.length !== map.width * map.height ||
    !(map.minMeters < map.maxMeters)
  )
    throw new Error('Invalid Yavin height field or output dimensions')
  const height = width / 2
  const data = new Uint8Array(width * height)
  const meters = (i: number, j: number) =>
    Math.max(
      water,
      map.minMeters +
        ((map.maxMeters - map.minMeters) *
          map.data[Math.max(0, Math.min(map.height - 1, j)) * map.width + ((i + map.width) % map.width)]) /
          65535
    )
  const step = Math.max(1, Math.round(map.width / 384))
  for (let j = 0; j < height; j++) {
    const lat = Math.PI * (0.5 - j / (height - 1)),
      y = Math.sin(lat),
      r = Math.cos(lat)
    const v = Math.floor(((j + 0.5) * map.height) / height)
    for (let i = 0; i < width; i++) {
      const lng = ((i + 0.5) * 2 * Math.PI) / width
      const x = r * Math.cos(lng),
        z = r * Math.sin(lng)
      const u = Math.floor(((i + 0.5) * map.width) / width)
      const slope = Math.hypot(meters(u + step, v) - meters(u - step, v), meters(u, v + step) - meters(u, v - step))
      const lift = 0.36 * clamp(slope / 2200) * clamp(r * 8)
      // Advect the short scales along the large curved fronts, without a UV seam.
      const bend = noise.noise(ox + 2 * x, oy + 2 * y, oz + 2 * z)
      const a = x + 0.13 * bend,
        b = y - 0.18 * bend
      const front = noise.noise(ox + 4 * a, oy + 4 * b, oz + 4 * z)
      const cells = noise.noise(ox + 13 * a, oy + 13 * b, oz + 13 * z)
      const wisps = noise.noise(ox + 42 * a, oy + 42 * b, oz + 42 * z)
      const t = clamp(0.39 + front * 0.79 + cells * 0.62 + wisps * 0.29 + lift)
      data[j * width + i] = Math.round(255 * t * t * (3 - 2 * t))
    }
  }
  return { width, height, data }
}
