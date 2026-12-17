import type { PerspectiveCamera } from 'three'
import type { CloudView } from '@/labs/jupiter-clouds/CloudFlight'
export function applyEarthCloudView(camera: PerspectiveCamera, view: CloudView, radius: number): void {
  const height = { orbit: 20000000, approach: 110000, above: 12000, inside: 6000, below: 2000 }[view]
  const down = view === 'orbit' || view === 'approach'
  camera.position.set(0, 0, height)
  camera.up.set(0, down ? 1 : 0, down ? 0 : 1)
  if (down) camera.lookAt(0, 0, -radius)
  else camera.lookAt(10000, 0, height + (view === 'above' ? -5000 : 1000))
  camera.updateMatrixWorld()
}
type FormPose = { u: number; v: number; altitudeKm: number; pitchDeg: number }
export const earthFormViews: Readonly<Record<'A' | 'B' | 'V' | 'G' | 'clear' | 'overcast', FormPose>> = {
  A: { u: 0.94189, v: 0.69434, altitudeKm: 4.7, pitchDeg: -15 },
  B: { u: 0.85596, v: 0.76855, altitudeKm: 4.5, pitchDeg: -23 },
  V: { u: 0.73877, v: 0.75684, altitudeKm: 6, pitchDeg: 24 },
  G: { u: 0.08057, v: 0.22949, altitudeKm: 6, pitchDeg: 0 },
  clear: { u: 0.45752, v: 0.45605, altitudeKm: 6, pitchDeg: -15 },
  overcast: { u: 0.56885, v: 0.51855, altitudeKm: 6, pitchDeg: -30 }
}
