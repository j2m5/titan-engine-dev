import { asteroidAppearanceFunctions } from './AsteroidAppearance'
import { asteroidPoseFunctions } from './AsteroidPose'
import { ringShadowFragment, ringShadowFunctions, ringShadowUniforms } from './RingShadow'
import { noiseFunctions } from './Noise'
import { starSurface } from './StarSurface'
import { brownDwarfSurface } from './BrownDwarfSurface'
import { planckLimb } from './PlanckLimb'
import { whiteDwarfSurface } from './WhiteDwarfSurface'
import { whiteDwarfGranulation } from './WhiteDwarfGranulation'
import { pulsarSurface } from './PulsarSurface'
import { giantStarConvection } from './GiantStarConvection'
import { giantStarSurface } from './GiantStarSurface'
import { giantStarShell } from './GiantStarShell'
import { asteroidShapeFunctions } from './AsteroidShape'
import { asteroidSurfaceFunctions } from './AsteroidSurface'
import { asteroidBrdfFunctions } from './AsteroidBrdf'
import { slopeNormalFunctions, slopeNormalUniforms } from '@/core/materials/shaders/lib/chunks/SlopeNormal'
import { terrainUvFunctions } from '@/core/materials/shaders/lib/chunks/TerrainUv'
import { ringDustFunctions, ringDustUniforms } from '@/core/materials/shaders/lib/chunks/RingDust'
import { sceneDepthFunctions, sceneDepthUniforms } from '@/core/materials/shaders/lib/chunks/SceneDepth'
import { triplanarDetailFunctions, triplanarDetailUniforms } from '@/core/materials/shaders/lib/chunks/TriplanarDetail'
import { terrainDetailFunctions, terrainDetailUniforms } from '@/core/materials/shaders/lib/chunks/TerrainDetail'
import { skyboxSampleFunctions, skyboxSampleUniforms } from '@/core/materials/shaders/lib/chunks/SkyboxSample'
import { skySampleFunctions, skySampleUniforms } from '@/core/materials/shaders/lib/chunks/SkySample'
import {
  sunTransmittanceFunctions,
  sunTransmittanceUniforms
} from '@/core/materials/shaders/lib/chunks/SunTransmittance'
import { giantDetailFunctions, giantDetailUniforms } from '@/core/materials/shaders/lib/chunks/GiantDetail'
import {
  terrainMacroDetailFunctions,
  terrainMacroDetailUniforms
} from '@/core/materials/shaders/lib/chunks/TerrainMacroDetail'
import {
  terrainShadowMarchFunctions,
  terrainShadowMarchUniforms
} from '@/core/materials/shaders/lib/chunks/TerrainShadowMarch'
import { terrainNearShadowFunctions } from '@/core/materials/shaders/lib/chunks/TerrainNearShadow'
import { waterOctavesFunctions } from '@/core/materials/shaders/lib/chunks/WaterOctaves'
import { waterGlintFunctions } from '@/core/materials/shaders/lib/chunks/WaterGlint'
import { eclipseFunctions, eclipseHostFunctions } from '@/core/materials/shaders/lib/chunks/Eclipse'
import { ringGapFunctions, ringGapUniforms, ringGapUniformValues } from '@/core/materials/shaders/lib/chunks/RingGap'
import { IUniform, Uniform } from 'three'

export const AppUniformsChunk: Record<string, Record<string, IUniform>> = {
  ringShadowUniforms: {
    ...ringGapUniformValues([]),
    shadowRingsInnerRadius: new Uniform(0),
    shadowRingsOuterRadius: new Uniform(0),
    shadowRingsTexture: new Uniform(null),
    uRingSunTan: new Uniform(0)
  }
}

export const AppShaderChunk: Record<string, string> = {
  ringShadowUniforms,
  ringShadowFunctions,
  ringShadowFragment,
  ringGapUniforms,
  ringGapFunctions,
  noiseFunctions,
  starSurface,
  brownDwarfSurface,
  planckLimb,
  whiteDwarfSurface,
  whiteDwarfGranulation,
  pulsarSurface,
  giantStarConvection,
  giantStarSurface,
  giantStarShell,
  asteroidShapeFunctions,
  asteroidPoseFunctions,
  asteroidAppearanceFunctions,
  asteroidSurfaceFunctions,
  asteroidBrdfFunctions,
  slopeNormalUniforms,
  slopeNormalFunctions,
  terrainUvFunctions,
  sceneDepthUniforms,
  sceneDepthFunctions,
  ringDustUniforms,
  ringDustFunctions,
  triplanarDetailUniforms,
  triplanarDetailFunctions,
  terrainDetailUniforms,
  terrainDetailFunctions,
  skyboxSampleUniforms,
  skyboxSampleFunctions,
  skySampleUniforms,
  skySampleFunctions,
  sunTransmittanceUniforms,
  sunTransmittanceFunctions,
  giantDetailUniforms,
  giantDetailFunctions,
  terrainMacroDetailUniforms,
  terrainMacroDetailFunctions,
  terrainShadowMarchUniforms,
  terrainShadowMarchFunctions,
  terrainNearShadowFunctions,
  waterOctavesFunctions,
  waterGlintFunctions,
  eclipseFunctions,
  eclipseHostFunctions
}
