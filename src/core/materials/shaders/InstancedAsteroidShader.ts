import { AbstractShader } from '@/core/materials/shaders/AbstractShader'
import { Color, Texture, Uniform, Vector3 } from 'three'
import {
  InstancedAsteroidShaderTemplate as Shader,
  instancedAsteroidShaderSource,
  type InstancedAsteroidShaderOptions
} from '@/core/materials/shaders/lib/InstancedAsteroidShaderTemplate'

interface InstancedAsteroidUniforms {
  lightPosition: Vector3
  uRockColor: Color
  uRockComposition: Vector3
  uRockShadowMap: Texture | null
  uColorJitter: number
  uMariaStrength: number
  uSpecularStrength: number
  uSpecularPower: number
  uSpecularTint: number
  uRockDiffMap: Texture | null
  uRockNorMap: Texture | null
  uRockArmMap: Texture | null
  uDetailMapsEnabled: number
  uDetailScale: number
  uImpostorReady: number
  uLodVolumetric: number
  uDetailStartFraction: number
  uDetailAverageDiffuse: Vector3
  uDetailAverageArm: Vector3
  uDetailSaturation: number
  uDetailBrightness: number
  uDetailNormalScale: number
  uDetailAoInfluence: number
  uDetailRoughInfluence: number
  uTintStrength: number
  uSurfaceAmbient: number
  uDustColor: Color
  uDustDensity: number
  uDustScaleHeight: number
  uDustRingInner: number
  uDustRingOuter: number
  uDustCamRingPos: Vector3
  uDustLightDirRing: Vector3
  uDustAnglePower: number
  uDustViewWeight: number
  uDustNearFade: number
  uDustPlanetRadius: number
  uPlanetAxes: Vector3
  uDustRadialMap: Texture | null
  uDustRadialMapScale: number
  uRingBandMap: Texture | null
  uRingBandEnabled: number
  uBandMeanColor: Vector3
  uBandTintStrength: number
  uLayerHalfThickness: number
  uLayerShadowStrength: number
  uOriginOffset: Vector3
  uShapeAmpMin: number
  uShapeAmpMax: number
  uShapeFreq: number
  uSpinPeriod: number
  uSpinTime: number
  uFreshnessBrighten: number
  uCavityShade: number
  uLunarMix: number
  uOppositionSurge: number
  uPlanetshineColor: Color
  uPlanetshineStrength: number
  uRingshineStrength: number
  uRingBandSrgb: number
  uIceFraction: number
  uIceRockColor: Color
  uIceSpecularStrength: number
  uIceSpecularPower: number
  uIceSpecularTint: number
  uIceLunarMix: number
  uIceSurfaceAmbient: number
}

class InstancedAsteroidShader extends AbstractShader<keyof InstancedAsteroidUniforms> {
  public constructor(options: InstancedAsteroidShaderOptions = {}) {
    super({ ...Shader, ...instancedAsteroidShaderSource(options) })

    this.uniforms = {
      lightPosition: new Uniform(new Vector3()),
      uRockColor: new Uniform(new Color(0x6b6157)),
      uRockComposition: new Uniform(new Vector3()),
      uRockShadowMap: new Uniform(null),
      uColorJitter: new Uniform(0.12),
      uMariaStrength: new Uniform(0.3),
      uSpecularStrength: new Uniform(0.05),
      uSpecularPower: new Uniform(8.0),
      uSpecularTint: new Uniform(0.0),
      // Фотограмметрический PBR-микрослой (см. чанк TriplanarDetail); enabled 0 —
      // текстуры не загрузились, слой выключен
      uRockDiffMap: new Uniform(null),
      uRockNorMap: new Uniform(null),
      uRockArmMap: new Uniform(null),
      uDetailMapsEnabled: new Uniform(0),
      uDetailScale: new Uniform(1),
      uImpostorReady: new Uniform(0),
      uLodVolumetric: new Uniform(0),
      uDetailStartFraction: new Uniform(0.75),
      uDetailAverageDiffuse: new Uniform(new Vector3(1, 1, 1)),
      uDetailAverageArm: new Uniform(new Vector3(1, 1, 0)),
      uDetailSaturation: new Uniform(0.35),
      uDetailBrightness: new Uniform(1.6),
      uDetailNormalScale: new Uniform(1),
      uDetailAoInfluence: new Uniform(0.8),
      uDetailRoughInfluence: new Uniform(0.7),
      uTintStrength: new Uniform(0.25),
      uSurfaceAmbient: new Uniform(0.03),
      uDustColor: new Uniform(new Color(0x9b968c)),
      uDustDensity: new Uniform(0),
      uDustScaleHeight: new Uniform(1),
      uDustRingInner: new Uniform(0),
      uDustRingOuter: new Uniform(1e9),
      uDustCamRingPos: new Uniform(new Vector3()),
      uDustLightDirRing: new Uniform(new Vector3(1, 0, 0)),
      uDustAnglePower: new Uniform(2),
      uDustViewWeight: new Uniform(1),
      uDustNearFade: new Uniform(1),
      uDustPlanetRadius: new Uniform(0),
      uPlanetAxes: new Uniform(new Vector3(1, 1, 1)),
      // Радиальный профиль пыли из альфы текстуры кольца; scale 0 — выключен
      uDustRadialMap: new Uniform(null),
      uDustRadialMapScale: new Uniform(0),
      // Полосы кольца и слой (см. чанк RingDust): выключены, пока система не отдаст текстуру
      uRingBandMap: new Uniform(null),
      uRingBandEnabled: new Uniform(0),
      uBandMeanColor: new Uniform(new Vector3(1, 1, 1)),
      uBandTintStrength: new Uniform(1),
      uLayerHalfThickness: new Uniform(1),
      uLayerShadowStrength: new Uniform(0.25),
      // Позиция плавающего начала в ring-local (см. FloatingOrigin); кольца его
      // не пишут — 0 и все выражения вершинника тождественны прежним
      uOriginOffset: new Uniform(new Vector3()),
      uShapeAmpMin: new Uniform(0),
      uShapeAmpMax: new Uniform(0),
      uShapeFreq: new Uniform(1),
      // Вращение камня: период (сек. сцены, 0 — выкл), время (сек. сцены,
      // отдельный от прочих юниформ времени движка — см. AsteroidRingSystem)
      uSpinPeriod: new Uniform(0),
      uSpinTime: new Uniform(0),
      // Запечённые атрибуты породы (см. чанк AsteroidShape / ArchetypeShape.surfaceAt):
      // свежий скол разлома светлее/глаже, днища кратерных чаш затенены
      uFreshnessBrighten: new Uniform(0.15),
      uCavityShade: new Uniform(0.5),
      // Модель освещения камня (см. чанк AsteroidBrdf): реголит + planetshine
      uLunarMix: new Uniform(0.8),
      uOppositionSurge: new Uniform(0.3),
      uPlanetshineColor: new Uniform(new Color(0xb8ad9c)),
      uPlanetshineStrength: new Uniform(1.5),
      uRingshineStrength: new Uniform(0),
      uRingBandSrgb: new Uniform(0),
      // Ледяная примесь (см. чанк AsteroidIce): доля 0 — все тела базового
      // профиля; ручки заполняет AsteroidRingSystem из ледяного профиля
      uIceFraction: new Uniform(0),
      uIceRockColor: new Uniform(new Color(0xc4d2dc)),
      uIceSpecularStrength: new Uniform(0.5),
      uIceSpecularPower: new Uniform(12.0),
      uIceSpecularTint: new Uniform(0.0),
      uIceLunarMix: new Uniform(0.5),
      uIceSurfaceAmbient: new Uniform(0.06)
    }
    this.name = 'InstancedAsteroidShader'
  }
}

export { InstancedAsteroidShader }
