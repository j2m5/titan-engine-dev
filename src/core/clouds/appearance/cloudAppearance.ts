import type { CloudsEffect } from '@takram/three-clouds'
import { Color, SRGBColorSpace, Matrix3, Matrix4, Quaternion, Vector3, Vector4 } from 'three'
import type { ZonalFlow } from '@/core/materials/discMaterial'
import type { EnabledCloudConfig } from '@/core/clouds/CloudConfig'
import { applyPlanetCloudLayer } from '@/core/clouds/takram/planetCloudAdapter'
import type { CloudAppearanceTextures } from './cloudAppearanceTextures'
import { cloudFormParameters, cloudDomainParameters } from './cloudFormsShader'
import { adaptCloudAppearanceShader } from './cloudAppearanceShader'

export function assertCloudSourceSupport(config: EnabledCloudConfig): void {
  const { layers, farAppearance } = config
  const colors = new Set(layers.flatMap((l) => (l.color.kind === 'map' ? [l.color.map.resourceId] : [])))
  if (
    !layers.length ||
    layers.length > 4 ||
    colors.size > 1 ||
    layers.some(
      (l, i) =>
        !(i > 0 && l.pattern.kind === 'uniform') &&
        l.pattern.kind !== (farAppearance === 'base-texture' ? 'appearance' : 'mask')
    )
  )
    throw new Error('Unsupported cloud appearance: expected one to four mapped layers with a shared color map')
}

export const assertCloudAppearanceSupport = assertCloudSourceSupport

export type CloudAppearanceBinding = { setPlanetRotation(rotation: Quaternion): void; dispose(): void }

export function bindCloudAppearance(
  clouds: CloudsEffect,
  config: EnabledCloudConfig,
  textures: CloudAppearanceTextures,
  zonalFlow?: ZonalFlow
): CloudAppearanceBinding {
  assertCloudAppearanceSupport(config)
  const materials = [clouds.cloudsPass.currentMaterial, clouds.shadowPass.currentMaterial]
  const originals = materials.map((material) => ({
    shader: material.fragmentShader,
    uniforms: { ...material.uniforms }
  }))
  // Validate both passes before changing either pass or any effect parameter.
  const shaders = originals.map((original, index) =>
    adaptCloudAppearanceShader(
      original.shader,
      index === 0 ? 'cloud' : 'shadow',
      config.layers.length,
      config.layers.some((l) => l.form != null) ? config.layers.map((l) => l.form) : undefined,
      config.adaptiveRayStep,
      zonalFlow !== undefined
    )
  )
  const layer = config.layers[0]
  const ecefToPlanet = new Matrix3()
  const channels = Array.from({ length: 4 }, (_, i) => config.layers[i])
  const shared = {
    cloudThickness: { value: new Vector4().fromArray(channels.map((l) => l?.thicknessMeters ?? 0)) },
    cloudForm: { value: channels.map(cloudFormParameters) },
    cloudDomain: { value: channels.map(cloudDomainParameters) },
    cloudLayerTint: {
      value: channels.map((l) =>
        l?.color.kind === 'constant' ? new Color().setRGB(...l.color.srgb, SRGBColorSpace) : new Color(1, 1, 1)
      )
    },
    cloudLayerStrength: {
      value: new Vector4(...channels.map((l) => (l?.color.kind === 'map' ? l.color.strength : 0)))
    },
    cloudECEFToPlanet: { value: ecefToPlanet },
    cloudLongitudeOffset: { value: config.mapping.longitudeOffsetRadians },
    ...(zonalFlow && { uZonalFlow: { value: new Vector4(...zonalFlow) } }),
    cloudUseColorMap: { value: textures.color !== null },
    cloudColorTexture: { value: textures.color ?? textures.weather },
    cloudConstantColor: { value: new Vector3(...textures.constantColorLinear) },
    cloudColorStrength: { value: textures.colorStrength },
    cloudColorMipBias: {
      value: textures.color
        ? Math.log2(
            (typeof HTMLImageElement !== 'undefined' && textures.color.image instanceof HTMLImageElement
              ? textures.color.image.naturalWidth
              : (textures.color.image as { width: number }).width) / textures.weather.image.width
          )
        : 0
    }
  }
  const previous = {
    layers: clouds.cloudLayers.clone(),
    weather: clouds.localWeatherTexture,
    scattering: clouds.scatteringCoefficient,
    absorption: clouds.absorptionCoefficient,
    coverage: clouds.coverage,
    shapeRepeat: clouds.shapeRepeat.clone(),
    detailRepeat: clouds.shapeDetailRepeat.clone(),
    shapeOffset: clouds.shapeOffset.clone(),
    detailOffset: clouds.shapeDetailOffset.clone(),
    weatherRepeat: clouds.localWeatherRepeat.clone(),
    weatherOffset: clouds.localWeatherOffset.clone()
  }
  materials.forEach((material, i) => {
    material.fragmentShader = shaders[i]
    Object.assign(material.uniforms, shared)
    material.needsUpdate = true
  })
  applyPlanetCloudLayer(clouds, config)
  clouds.localWeatherTexture = textures.weather
  clouds.localWeatherRepeat.setScalar(1)
  clouds.localWeatherOffset.setScalar(0)
  clouds.coverage = 1
  clouds.shapeRepeat.setScalar(1 / layer.detail.shapeScaleMeters)
  clouds.shapeDetailRepeat.setScalar(1 / layer.detail.erosionScaleMeters)
  let seed = layer.detail.seed >>> 0 || 0x6d2b79f5
  const random = (): number => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return (seed >>> 0) / 4294967296
  }
  clouds.shapeOffset.set(random(), random(), random())
  clouds.shapeDetailOffset.set(random(), random(), random())
  let disposed = false
  return {
    setPlanetRotation(rotation) {
      if (!disposed)
        ecefToPlanet.setFromMatrix4(new Matrix4().makeRotationFromQuaternion(rotation.clone().normalize().invert()))
    },
    dispose() {
      if (disposed) return
      disposed = true
      materials.forEach((material, i) => {
        material.fragmentShader = originals[i].shader
        for (const name of Object.keys(shared)) {
          if (name in originals[i].uniforms) material.uniforms[name] = originals[i].uniforms[name]
          else delete material.uniforms[name]
        }
        material.needsUpdate = true
      })
      clouds.cloudLayers.copy(previous.layers)
      clouds.localWeatherTexture = previous.weather
      clouds.scatteringCoefficient = previous.scattering
      clouds.absorptionCoefficient = previous.absorption
      clouds.coverage = previous.coverage
      clouds.shapeRepeat.copy(previous.shapeRepeat)
      clouds.shapeDetailRepeat.copy(previous.detailRepeat)
      clouds.shapeOffset.copy(previous.shapeOffset)
      clouds.shapeDetailOffset.copy(previous.detailOffset)
      clouds.localWeatherRepeat.copy(previous.weatherRepeat)
      clouds.localWeatherOffset.copy(previous.weatherOffset)
    }
  }
}
