import {
  BoxGeometry, DynamicDrawUsage, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute,
  MathUtils, type Quaternion, Vector3
} from 'three'
import { J2000 } from '@/core/constants'
import type { ArchetypeShape } from '../DetailedRingStreamingSystem/archetypes/ArchetypeShape'
import type { TailFrame } from './cometActivity'
import type { CometProfile } from './cometProfile'

// Участки выбросов в системе ядра: направление к устью и относительная мощность.
// Пары близких выходов дают раздельные струи у поверхности и общий веер выше.
const sources = [
  [-0.84, -0.46, -0.28, 1.0], [-0.74, -0.52, -0.38, 0.60], [0.09, -0.75, -0.68, 0.79],
  [0.62, -0.22, -0.8, 0.45], [0.87, -0.42, 0.04, 0.84], [0.93, -0.36, -0.05, 0.44],
  [-0.18, -0.70, 0.68, 0.76], [0.71, 0.02, 0.74, 0.97], [-0.75, -0.10, 0.72, 0.48],
  [0.28, 0.68, -0.76, 0.57], [-0.74, 0.62, 0.43, 0.84], [0.57, 0.76, 0.35, 0.72]
]
const JET_SAMPLES = 49
const ION_SAMPLES = 66
const ION_FIBERS = 14
const DUST_SAMPLES = 34
const DUST_BANDS = 7
const MAX_SAMPLES = (ION_FIBERS + 1) * ION_SAMPLES + DUST_BANDS * DUST_SAMPLES + sources.length * JET_SAMPLES * 3
const STRIDE = 12

/** Один instanced draw. Все координаты относительно ядра в км, время берётся только из симуляции. */
export class CometStreams extends InstancedBufferGeometry {
  private readonly stream = new InstancedInterleavedBuffer(new Float32Array(STRIDE * MAX_SAMPLES), STRIDE, 1)
  private readonly vents
  private readonly origin = new Vector3()
  private readonly oldAxis = new Vector3()
  private readonly axis = new Vector3()
  private readonly lateral = new Vector3()
  private readonly split = new Vector3()
  private readonly tangent = new Vector3()
  private readonly path = Array.from({ length: ION_SAMPLES + 2 }, () => new Vector3())
  private readonly other = new Vector3()

  constructor(shape: ArchetypeShape, private readonly radius: number) {
    super()
    const cube = new BoxGeometry(2, 2, 2)
    this.setIndex(cube.getIndex())
    this.setAttribute('position', cube.getAttribute('position'))
    this.stream.setUsage(DynamicDrawUsage)
    this.setAttribute('centerWidth', new InterleavedBufferAttribute(this.stream, 4, 0))
    this.setAttribute('tangentLength', new InterleavedBufferAttribute(this.stream, 4, 4))
    this.setAttribute('colorAspect', new InterleavedBufferAttribute(this.stream, 4, 8))
    this.instanceCount = 0
    this.vents = sources.map(([x, y, z, power]) => {
      const dir = new Vector3(x, y, z).normalize()
      const origin = dir.clone().multiplyScalar(0.99 * radius * shape.radiusAt(dir.x, dir.y, dir.z))
      // Локальная вертикаль на длинном боку отклоняется от направления из центра.
      const axis = dir.clone().multiply(new Vector3(0.46, 1, 1)).normalize()
      return { origin, axis, power }
    })
  }

  public write(frame: TailFrame, profile: CometProfile, epoch: number, spin: Quaternion, previous: Quaternion, growth: number): void {
    this.instanceCount = 0
    const turn = (epoch - J2000) * 2.4
    this.dust(frame, profile.dustLengthKm, growth, turn)
    this.ions(frame, profile.ionLengthKm * growth, turn)
    this.jets(frame.antiSun, spin, previous, turn)
    this.stream.needsUpdate = true
  }

  private add(i: number, width: number, aspect: number, gain: number, r: number, g: number, b: number): void {
    if (gain < 0.00001) return
    const axis = this.tangent.subVectors(this.path[i + 1], this.path[i - 1])
    const length = axis.length()
    if (!(length > 0) || !(width > 0)) return
    const data = this.stream.array
    const start = this.instanceCount++ * STRIDE
    this.path[i].toArray(data, start)
    data[start + 3] = width
    axis.divideScalar(length).toArray(data, start + 4)
    data[start + 7] = 0.415 * length
    data[start + 8] = gain * r
    data[start + 9] = gain * g
    data[start + 10] = gain * b
    data[start + 11] = aspect
  }

  private sample(curve: Vector3[], age: number, target: Vector3): Vector3 {
    const s = age * (curve.length - 1)
    const i = Math.min(Math.floor(s), curve.length - 2)
    return target.lerpVectors(curve[i], curve[i + 1], s - i)
  }

  private dust({ dust }: TailFrame, length: number, growth: number, turn: number): void {
    for (let band = 0; band < DUST_BANDS; band++) {
      const f = band / (DUST_BANDS - 1)
      const grain = f * (dust.length - 1)
      const k = Math.min(Math.floor(grain), dust.length - 2)
      const spread = band % 3 === 0 ? 1 : (band % 2 ? 0.22 : 0.51)
      for (let i = 0; i <= DUST_SAMPLES + 1; i++) {
        const age = i / (DUST_SAMPLES + 1)
        this.sample(dust[k], age, this.path[i]).lerp(this.sample(dust[k + 1], age, this.other), grain - k)
          .multiplyScalar(growth)
      }
      for (let i = 1; i <= DUST_SAMPLES; i++) {
        const t = i / (DUST_SAMPLES + 1)
        const width = length * growth * (0.0011 + 0.026 * t + 0.035 * t * t) * spread
        const fade = (1 - MathUtils.smoothstep(t, 0.55, 1)) * Math.exp(-1.12 * t)
        const streak = 1 + (0.32 - spread * 0.24) * Math.sin(24 * t - turn * 0.46 + band * 2.71)
        const light = (0.064 - 0.023 * f) * fade * (0.6 + 0.4 * spread) * MathUtils.smoothstep(t, 0, 0.18)
        this.add(i, width, 0.56, light * streak, 1, 0.82 - 0.07 * f, 0.62 - 0.12 * f)
      }
    }
  }

  private ions({ antiSun, normal }: TailFrame, length: number, turn: number): void {
    const lateral = this.lateral.crossVectors(normal, antiSun).normalize()
    for (let j = 0; j <= ION_FIBERS; j++) {
      const veil = j === 0
      const lane = veil ? 0 : (j - 0.5) * 2 / ION_FIBERS - 1
      const extent = veil ? 1 : 0.77 + 0.21 * Math.sin(7.7 * j)
      const twist = 2.4 * j
      for (let i = 0; i <= ION_SAMPLES + 1; i++) {
        const t = (i / (ION_SAMPLES + 1)) ** 1.65 * extent
        const wave = t * 11.6 - turn
        const shear = Math.sin(3.43 * wave + 0.020 * turn)
        const sheet = 0.008 * Math.sin(wave) + 0.0045 * Math.sin(17 * t - 0.68 * turn)
        const strand = (0.052 + 0.01 * shear) * lane + 0.009 * Math.sin(twist + 1.55 * wave) +
          0.005 * Math.cos(38 * t - 0.83 * turn + j)
        this.path[i].copy(antiSun).addScaledVector(lateral, sheet + (veil ? 0 : strand))
          .addScaledVector(normal, 0.005 * Math.cos(wave) + (veil ? 0 : 0.023 * Math.cos(twist + t * 2)))
          .multiplyScalar(t * length)
      }
      for (let i = 1; i <= ION_SAMPLES; i++) {
        const age = (i / (ION_SAMPLES + 1)) ** 1.65
        const t = age * extent
        const width = veil ? 0.002 + t * 0.032 : (0.00026 + 0.0026 * t) * (1.0 + 0.5 * Math.sin(j * 9))
        const fade = (1 - MathUtils.smoothstep(age, 0.55, 1)) * Math.exp(-2.2 * t)
        const knot = 0.64 + 0.23 * Math.sin(25 * t - 2.4 * turn + j) + 0.13 * Math.sin(83 * t - turn + twist)
        const light = fade * (veil ? 0.051 : (0.139 - 0.062 * Math.abs(lane)) * knot)
        this.add(i, width * length, 1, light, 0.15, veil ? 0.41 : 0.55, 1)
      }
    }
  }

  private jets(antiSun: Vector3, spin: Quaternion, previous: Quaternion, turn: number): void {
    for (const [j, vent] of this.vents.entries()) {
      const axis = this.axis.copy(vent.axis).applyQuaternion(spin)
      const now = -axis.dot(antiSun)
      const lag = -this.oldAxis.copy(vent.axis).applyQuaternion(previous).dot(antiSun)
      const heat = MathUtils.smoothstep(0.44 * now + 0.56 * lag, -0.12, 0.8)
      if (heat <= 0) continue
      const origin = this.origin.copy(vent.origin).applyQuaternion(spin)
      const spread = this.lateral.crossVectors(axis, antiSun).normalize()
      const split = this.split.crossVectors(axis, spread)
      // Диффузный веер и две тонкие струи. Дальняя пыль покинула
      // вращающееся устье раньше, вдали заметен изгиб от давления света.
      for (let lobe = -1; lobe <= 1; lobe++) {
        const diffuse = lobe === 0
        for (let i = 0; i <= JET_SAMPLES + 1; i++) {
          const h = 0.047 * Math.expm1(i * 0.205)
          const phase = turn * 6 + 4.1 * j - 0.02 * h
          const length = h * this.radius
          this.path[i].copy(origin).addScaledVector(axis, length)
            .addScaledVector(this.oldAxis, 0.0007 * h * length)
            .addScaledVector(spread, length * (0.008 * Math.cos(phase) + 0.078 * lobe))
            .addScaledVector(split, length * (0.047 * lobe * Math.cos(3.2 * j) + 0.013 * Math.sin(phase)))
            .addScaledVector(antiSun, h * 0.00027 * length)
        }
        for (let i = 1; i <= JET_SAMPLES; i++) {
          const h = this.path[i].distanceTo(origin) / this.radius
          const width = this.radius * (diffuse ? 0.045 + h * (0.12 + 0.053 * vent.power) : 0.017 + h * (0.029 + 0.012 * lobe))
          const pulse = 0.83 + 0.17 * Math.sin(j + 12 * turn - 0.17 * h)
          const light = diffuse ? 0.031 : (0.043 + 0.017 * lobe)
          const gain = light * vent.power ** 2 * heat * pulse * (1 - MathUtils.smoothstep(h, 200, 980)) / (1 + 0.38 * h ** 0.77)
          this.add(i, width, -0.85, gain, 0.94, 0.89, 0.78)
        }
      }
    }
  }
}
