import { DataTexture, LinearFilter, MathUtils, RepeatWrapping, RGFormat } from 'three'
import { ArchetypeShape, generateArchetypeParams } from '../DetailedRingStreamingSystem/archetypes/ArchetypeShape'
import { SeededRandom } from '../DetailedRingStreamingSystem/SeededRandom'
import { valueNoise3 } from '../Nebula/fields/valueNoise'

/** Радиальная оболочка. Одна и та же форма задаёт силуэт, тень и места выходов газа. */
class NucleusShape extends ArchetypeShape {
  private size = 1

  constructor(private readonly seed: number) {
    const params = generateArchetypeParams(new SeededRandom(seed), 'cratered')
    // Полуоси указаны в долях большой полуоси. У комет воронки локальны,
    // типичные чаши архетипа заняли бы большую часть поверхности.
    super({
      ...params, axes: [1, 0.53, 0.55], noiseFreq: 4.5, noiseAmp: 0.074, normalization: 1,
      craters: params.craters.map(c => ({ ...c, angularRadius: c.angularRadius * 0.14 }))
    })
    let largest = Math.max(this.radiusAt(1, 0, 0), this.radiusAt(-1, 0, 0))
    for (let i = 0; i < 1024; i++) {
      const x = (2 * i + 1) / 1024 - 1
      const t = i * 2.39996323
      const r = Math.sqrt(1 - x * x)
      largest = Math.max(largest, this.radiusAt(x, r * Math.cos(t), r * Math.sin(t)))
    }
    this.size = 1 / largest
  }

  public override surfaceAt(x: number, y: number, z: number) {
    const base = super.surfaceAt(x, y, z)
    const u = x * base.r, v = y * base.r, w = z * base.r
    // Пологая перемычка, более широкий левый конец и смещённая впадина
    // на длинном боку. Плоскость уступа размыкается в направлении концов.
    const warp = valueNoise3(3.4 * u, 3.4 * v, 3.4 * w, this.seed)
    const cut = valueNoise3(11 * u, 11 * v, 11 * w, this.seed + 67)
    const waist = Math.exp(-19 * (u - 0.12 + 0.055 * warp) ** 2)
    const hollow = MathUtils.smoothstep(z + 0.24 * x - 0.23 * y + 0.055 * cut, 0.87, 1.01)
    const ledge = MathUtils.smoothstep(v + 0.2 * u - 0.36 * w + 0.04 * warp, 0.07, 0.11)
    const shoulder = Math.exp(-24 * (u + 0.51) ** 2)
    const bulk = 0.085 * shoulder - 0.087 * waist - 0.067 * x + 0.11 * Math.abs(x * y) + 0.075 * x * z
    const relief = (0.092 * warp + 0.034 * cut + 0.043 * ledge) * (1 - 0.75 * hollow)
    base.r *= this.size * (1 + (1 - x * x) * bulk - 0.13 * hollow + relief)
    base.cavity = Math.max(base.cavity, hollow, 0.4 * waist)
    base.freshness = 4 * ledge * (1 - ledge)
    return base
  }
}

export function nucleusShape(seed: number): ArchetypeShape {
  return new NucleusShape(seed)
}

/** Тень от соседних гребней в системе ядра. RG8 хранит радиус с линейной фильтрацией без float-расширений. */
export function nucleusRadii(shape: ArchetypeShape): DataTexture {
  const width = 256, height = width / 2
  const data = new Uint8Array(width * height * 2)
  for (let y = 0; y < height; y++) {
    const lat = ((y + 0.5) / height - 0.5) * Math.PI
    const r = Math.cos(lat)
    for (let x = 0; x < width; x++) {
      const lon = ((x + 0.5) / width - 0.5) * 2 * Math.PI
      const h = shape.radiusAt(r * Math.cos(lon), Math.sin(lat), r * Math.sin(lon))
      const code = Math.round(h * 32768)
      const i = 2 * (y * width + x)
      data[i] = code >> 8
      data[i + 1] = code & 255
    }
  }
  const map = new DataTexture(data, width, height, RGFormat)
  map.wrapS = RepeatWrapping
  map.magFilter = map.minFilter = LinearFilter
  map.needsUpdate = true
  return map
}
