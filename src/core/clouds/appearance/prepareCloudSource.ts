import type { EnabledCloudConfig } from '../CloudConfig'
import type { CloudTextureResolver } from './cloudAppearanceTextures'
import { createWeatherSteps, type PreparedCloudSource } from './cloudWeatherPreparation'

export function prepareCloudSource(
  config: EnabledCloudConfig,
  resolveTexture: CloudTextureResolver
): PreparedCloudSource {
  const steps = createWeatherSteps(config, resolveTexture)
  let step = steps.next()
  while (!step.done) step = steps.next()
  return step.value
}
