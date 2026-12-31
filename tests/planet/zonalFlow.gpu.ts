import { Vector4 } from 'three'
import { discMaterialFor } from '@/core/materials/discMaterial'
import { zonalFlowFunctions } from '@/core/materials/shaders/lib/chunks/GiantZonalFlow'
import { createGpuReadback } from '../clouds/earth/gpuTestHarness'

/** Force the two polar rows and both ends of the meridian into the probe. */
export function checkZonalFlow() {
  const gpu = createGpuReadback()
  const changed: number[] = []
  try {
    for (const id of [44, 120, 130]) {
      const flow = discMaterialFor(id)!.bands!.zonalFlow!
      const pixels = gpu.run(`
        vec2 uv = (gl_FragCoord.xy - 0.5) / vec2(256.0, 128.0);
        vec2 p = zonalMapUv(uv);
        float dx = zonalMapUv(uv + vec2(0.001, 0.)).x - p.x;
        float dy = zonalMapUv(uv + vec2(0., 0.001)).y - p.y;
        bool valid = min(dx, dy) > 0.00015 && max(dx, dy) < 0.002;
        valid = valid && min(p.x, p.y) >= -1e-6 && max(p.x, p.y) <= 1.000001;
        if (uv.y == 0.0 || uv.y == 1.0) valid = valid && distance(uv, p) < 1e-6;
        if (uv.x == 0.0) valid = valid && distance(zonalMapUv(vec2(1., uv.y)) - p, vec2(1., 0.)) < 1e-6;
        gl_FragColor = vec4(valid ? 1.0 : 0.0, abs(p.y - uv.y) > 0.02 ? 1.0 : 0.0, 0., 1.);
      `, zonalFlowFunctions, { uZonalFlow: { value: new Vector4(...flow) } }, 257, 129)
      let shifted = 0
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] !== 1) throw new Error(`Invalid zonal coordinates for ${id} at ${i / 4}`)
        shifted += pixels[i + 1]
      }
      if (shifted < 0.2 * 257 * 129) throw new Error(`Inactive flow for ${id}`)
      changed.push(shifted)
    }
    return { changed }
  } finally {
    gpu.dispose()
  }
}
