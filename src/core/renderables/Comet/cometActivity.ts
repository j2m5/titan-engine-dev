import { MathUtils, Vector3 } from 'three'
import { AU } from '@/core/constants'
import type { KeplerianModel } from '@/core/libs/KeplerianModel'
import type { CometProfile } from './cometProfile'

export interface TailFrame {
  /** Оси в инерциальной системе сцены, без суточного вращения ядра. */
  antiSun: Vector3
  normal: Vector3
  /** Центры от головы к концу хвоста в км относительно ядра, от мелкой пыли к крупной. */
  dust: Vector3[][]
}

export function activityAt(orbit: KeplerianModel, profile: CometProfile, epoch: number, luminosity: number): number {
  if (!(luminosity > 0) || profile.activity === 0) return 0
  const distance = orbit.getStateByEpoch(epoch - profile.lagDays).position.length()
  const effective = distance / Math.sqrt(luminosity)
  const active = 1 - MathUtils.smoothstep(effective, profile.activationAu * 0.3, profile.activationAu)
  return profile.activity * active / (1 + effective * effective)
}

// β — относительное ускорение от давления света. Тяжёлые зёрна движутся
// медленнее. Возраст видимой части каждого потока задан в общих шагах.
const grains = [
  { beta: 0.82, steps: 14 },
  { beta: 0.35, steps: 20 },
  { beta: 0.16, steps: 24 }
]

export function tailAt(orbit: KeplerianModel, profile: CometProfile, epoch: number): TailFrame {
  const sample = orbit.createPositionSampler()
  const position = sample(epoch, new Vector3())
  const radius = position.length()
  const antiSun = position.normalize()
  const normal = orbit.getNormalVector()
  const muKm = orbit.mu * AU
  const dust = grains.map(() => [new Vector3()])

  // Оценка по L = β μ t² / (2 r²). Ограничиваем давность истории при слабом нагреве.
  const fineDays = radius * Math.sqrt(2 * profile.dustLengthKm / (grains[0].beta * muKm))
  const step = Math.min(fineDays / grains[0].steps, 90 / grains[grains.length - 1].steps)
  const offset = new Vector3()
  const past = new Vector3()
  for (let i = 1; i <= grains[grains.length - 1].steps; i++) {
    // Первое приближение относительного движения: суммируем τ a(t−τ) dτ
    // вдоль орбиты ядра. Одной истории достаточно для всех размеров пыли.
    const age = (i - 0.5) * step
    sample(epoch - age, past)
    offset.addScaledVector(past, muKm * age * step / Math.max(1e-18, past.length() ** 3))
    for (let g = 0; g < grains.length; g++) {
      if (i <= grains[g].steps) dust[g].push(offset.clone().multiplyScalar(grains[g].beta))
    }
  }
  return { antiSun, normal, dust }
}
