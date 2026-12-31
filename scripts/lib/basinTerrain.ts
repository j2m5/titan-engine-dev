import { Vector3 } from 'three'
import { basinCentres, type BasinBands } from '@/core/terrain/proceduralBasins'
import { smooth } from '@/core/terrain/landformNoise'

/** Iterate only rows and longitude spans intersecting a spherical cap.
 * A cap crossing the meridian or enclosing a pole is still a single patch.
 * The weight is the width of one texel along its parallel, in equatorial texels. */
function visitCap(
  width: number, height: number, centre: Vector3, radius: number,
  visit: (index: number, distance: number, weight: number) => void
) {
  const theta = Math.acos(centre.y)
  const phi = Math.atan2(centre.z, -centre.x)
  const limit = 1.1 * radius
  const cosLimit = Math.cos(limit)
  const sinTheta = Math.sin(theta)
  const step = 2 * Math.PI / width
  const first = Math.max(0, Math.ceil((theta - limit) * height / Math.PI - 0.5))
  const last = Math.min(height - 1, Math.floor((theta + limit) * height / Math.PI - 0.5))
  for (let y = first; y <= last; y++) {
    const row = (y + 0.5) * Math.PI / height
    const weight = Math.sin(row)
    const base = centre.y * Math.cos(row)
    const scale = weight * sinTheta
    const span = scale <= base - cosLimit ? Math.PI : Math.acos(Math.min(1, (cosLimit - base) / scale))
    const left = Math.ceil((phi - span) / step - 0.5)
    const right = Math.min(left + width - 1, Math.floor((phi + span) / step - 0.5))
    for (let x = left; x <= right; x++) {
      const cosArc = base + scale * Math.cos((x + 0.5) * step - phi)
      const distance = Math.sqrt(Math.max(0, 2 - 2 * cosArc)) / radius
      visit(y * width + (x + width) % width, distance, weight)
    }
  }
}

const bowl = (r: number) => 1 - smooth(Math.max(0, Math.min(1, (r - 0.34) / 0.76)))

/** Remove excess long-wave relief beneath large impacts, leaving the actual
 * crater, peak and ejecta to sampleBasins. Measure both the obstruction and
 * the response of the smooth correction on the same rings. This preserves
 * existing depressions, regional tilt and small-scale relief. */
export function settleBasins(
  heights: Float64Array, width: number, height: number, radiusMeters: number, bands: BasinBands
) {
  const centre = new Vector3()
  const scratch = new Vector3()
  for (const band of bands.slice(0, 2)) {
    for (const c of basinCentres(band, scratch)) {
      const radius = c.radius / band.frequency
      if (radius * width < 2 * Math.PI * 2.2) continue
      centre.set(c.x, c.y, c.z).normalize()
      let centreHeight = 0, core = 0
      let inner = 0, outer = 0, inside = 0, outside = 0, floor = 0, rim = 0
      visitCap(width, height, centre, radius, (index, r, w) => {
        if (r < 0.19) {
          core += w
          centreHeight += w * heights[index]
        } else if (r >= 0.3 && r <= 0.66) {
          inside += w
          inner += w * heights[index]
          floor += w * bowl(r)
        } else if (r >= 0.88 && r <= 1.08) {
          outside += w
          outer += w * heights[index]
          rim += w * bowl(r)
        }
      })
      if (!inside || !outside) continue
      const depth = radiusMeters * radius * band.gain * c.depth
      const crest = outer / outside
      const excess = inner / inside - crest - 0.15 * depth
      const amount = Math.max(0, excess) / (floor / inside - rim / outside)
      // A sharp pre-existing summit can survive even with a clear floor.
      // Compare just the core to the rim before adding the rebound peak.
      const dome = core ? Math.max(0, centreHeight / core - amount - crest - 0.13 * depth) : 0
      if (!amount && !dome) continue
      // The vanishing tail at the shell boundary must not excavate a crater.
      const keep = smooth(Math.min(1, c.depth / 0.045))
      visitCap(width, height, centre, radius, (index, r) => {
        const summit = 1 - smooth(Math.max(0, Math.min(1, (r - 0.15) / 0.59)))
        heights[index] -= keep * (amount * bowl(r) + dome * summit)
      })
    }
  }
}

/** Older steps are broken by large young impacts. Redistribute only the
 * height of the raised blocks within each footprint. The mean is weighted
 * by the exact taper used for the displacement, so even a plateau cut by a
 * basin retains its average height. Other relief and small craters survive. */
export function breakScarps(
  steps: Float32Array, width: number, height: number, band: BasinBands[number]
) {
  const centre = new Vector3()
  const scratch = new Vector3()
  const cover = (r: number) => 1 - smooth(Math.max(0, Math.min(1, (r - 0.4) / 0.7)))
  for (const c of basinCentres(band, scratch)) {
    if (c.depth <= 0.05) continue
    const strength = 0.91 * smooth(Math.min(1, (c.depth - 0.05) / 0.10))
    // The undamaged apron starts at 1.65 crater radii (1.1 times this cap).
    const radius = 1.5 * c.radius / band.frequency
    centre.set(c.x, c.y, c.z).normalize()
    let sum = 0, area = 0
    visitCap(width, height, centre, radius, (index, r, w) => {
      const weight = cover(r) * w
      area += weight
      sum += steps[index] * weight
    })
    if (!area) continue
    const mean = sum / area
    visitCap(width, height, centre, radius, (index, r) => {
      steps[index] += (mean - steps[index]) * strength * cover(r)
    })
  }
}
