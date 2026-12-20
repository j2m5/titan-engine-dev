import { Color, Uniform } from 'three'
import type { WaterRenderingData } from '@/core/terrain/waterProfile'

/** Общее для двух путей представление глубокой воды, где дно уже не видно. */
export function waterColorUniforms(data: WaterRenderingData = {}) {
  return {
    uWaterColor: new Uniform(new Color(data.waterColor ?? 0x0b3d66)),
    // У скользящего края диска сохраняем насыщенный оттенок неба.
    uWaterFresnelTint: new Uniform(new Color(data.waterFresnelTint ?? 0x4a8ac4)),
    uWaterNightFloor: new Uniform(data.waterNightFloor ?? 0.08)
  }
}
