/** Periodic R8 jitter for both the shadow march and the sparse cloud march. */
export const CLOUD_JITTER_SIZE = 64
const side = CLOUD_JITTER_SIZE
const area = side * side
const volume = area * side
const bayerCycle = 16 * area
const xMask = side - 1
const yMask = (side - 1) * side
const timeMask = volume - 1
let mask: Uint8Array | undefined

function* generateMask(): Generator<void, Uint8Array> {
  const values = new Uint8Array(volume)
  let seed = 0x4a757069
  for (let i = 0; i < volume; i++) {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    values[i] = seed & 255
    if ((i + 1) % (4 * area) === 0) yield
  }

  // Shape the spectrum independently in each XY slice and along time. A shadow
  // texel is sampled every frame, a given 4×4 Bayer position only every 16th.
  // Give each neighborhood the same weight. Wrap all three axes at the tile edge.
  const filtered = new Uint16Array(volume)
  const histogram = new Uint32Array(18 * 255 + 1)
  for (let pass = 0; pass < 3; pass++) {
    histogram.fill(0)
    for (let i = 0; i < volume; i++) {
      const row = i & ~xMask
      const column = i & ~yMask
      const spatial =
        values[row | ((i - 1) & xMask)] +
        values[row | ((i + 1) & xMask)] +
        values[column | ((i - side) & yMask)] +
        values[column | ((i + side) & yMask)]
      const consecutive = values[(i - area) & timeMask] + values[(i + area) & timeMask]
      const revisits = values[(i - bayerCycle) & timeMask] + values[(i + bayerCycle) & timeMask]
      // Shift the signed response into [0, 18 * 255] for a linear-time rank transform.
      const score = 12 * 255 + 6 * values[i] - spatial - 2 * (consecutive + revisits)
      filtered[i] = score
      histogram[score]++
      if ((i + 1) % area === 0) yield
    }
    // Restore uniform ray offsets without clipping the tails or biasing equal scores.
    let below = 0
    for (let score = 0; score < histogram.length; score++) {
      const count = histogram[score]
      histogram[score] = Math.floor(((below + count / 2) * 256) / volume)
      below += count
    }
    for (let i = 0; i < volume; i++) {
      values[i] = histogram[filtered[i]]
      if ((i + 1) % (4 * area) === 0) yield
    }
  }
  return values
}

/** Yield bounded work to the scene loader. Only publish a complete mask. */
export function* prepareCloudJitter(): Generator<void> {
  if (!mask) mask = yield* generateMask()
}

export function createCloudJitter(): Uint8Array {
  // Standalone labs can create a texture without the scene's asynchronous loader.
  if (!mask) {
    const steps = generateMask()
    let step = steps.next()
    while (!step.done) step = steps.next()
    mask = step.value
  }
  return mask.slice()
}
