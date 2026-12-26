import { Color, IUniform, Uniform, Vector3, Vector4 } from 'three'
import { MAX_OCCLUDERS } from '@/core/eclipse/eclipseMath'
import type { Planetshine } from './planetshine'
import type { BinarySun } from './binarySun'

/** Данные затмения для шейдера: центры тел и звезда — относительно центра получателя, в одной системе и единицах. */
export interface EclipseSource {
  count: number
  /** xyz — центр, w — радиус; длина MAX_OCCLUDERS */
  occluders: Vector4[]
  star: Vector3
  starRadius: number
  /** rgb — нормированный цвет умбры, a — сила (0 — чёрная); длина MAX_OCCLUDERS */
  umbra: Vector4[]
}

export interface EclipseUniformData extends EclipseSource {
  binary?: { sun: BinarySun; secondary: EclipseSource }
  /** Только для поверхности и воды. Этот свет не умножается на видимость звезды. */
  planetshine?: Planetshine
}

export function emptyEclipseData(): EclipseUniformData {
  return {
    count: 0,
    occluders: Array.from({ length: MAX_OCCLUDERS }, () => new Vector4()),
    star: new Vector3(),
    starRadius: 0,
    umbra: Array.from({ length: MAX_OCCLUDERS }, () => new Vector4())
  }
}

export type EclipseUniformName =
  | 'uEclipseCount' | 'uEclipseOccluders' | 'uEclipseStar' | 'uEclipseStarRadius' | 'uEclipseUmbra'
  | 'uPlanetshineSource' | 'uPlanetshineLight' | 'uPlanetshineExposure'

/** Юниформы чанка eclipseHostFunctions; без затмений — count 0. */
export function createEclipseUniforms(): Record<EclipseUniformName, Uniform> {
  const d = emptyEclipseData()
  return {
    uEclipseCount: new Uniform(0),
    uEclipseOccluders: new Uniform(d.occluders),
    uEclipseStar: new Uniform(d.star),
    uEclipseStarRadius: new Uniform(0),
    uEclipseUmbra: new Uniform(d.umbra),
    uPlanetshineSource: new Uniform(new Vector4(0, 0, 0, 0)),
    uPlanetshineLight: new Uniform(new Color(0, 0, 0)),
    uPlanetshineExposure: new Uniform(1)
  }
}

/** Только для материалов с двумя источниками. Атмосфера использует те же поля в своих слотах. */
export function createBinarySunUniforms() {
  const d = emptyEclipseData()
  return {
    uPrimaryLight: new Uniform(new Color(1, 1, 1)),
    uSecondaryLight: new Uniform(new Color(0, 0, 0)),
    uSecondaryCount: new Uniform(0),
    uSecondaryStar: new Uniform(d.star),
    uSecondaryStarRadius: new Uniform(0),
    uSecondaryOccluders: new Uniform(d.occluders),
    uSecondaryUmbra: new Uniform(d.umbra)
  }
}

function copySource(uniforms: Record<string, IUniform>, prefix: 'uEclipse' | 'uSecondary', data: EclipseSource): void {
  uniforms[prefix + 'Count'].value = Math.min(data.count, MAX_OCCLUDERS)
  const occ = uniforms[prefix + 'Occluders'].value as Vector4[]
  const umbra = uniforms[prefix + 'Umbra'].value as Vector4[]
  for (let i = 0; i < MAX_OCCLUDERS; i++) {
    occ[i].copy(data.occluders[i])
    umbra[i].copy(data.umbra[i])
  }
  ;(uniforms[prefix + 'Star'].value as Vector3).copy(data.star)
  uniforms[prefix + 'StarRadius'].value = data.starRadius
}

export function applyBinarySunUniforms(uniforms: Record<string, IUniform>, binary: EclipseUniformData['binary']): void {
  const primary = uniforms.uPrimaryLight.value as Color
  const secondary = uniforms.uSecondaryLight.value as Color
  if (binary) {
    primary.copy(binary.sun.primaryLight)
    secondary.copy(binary.sun.secondaryLight)
    copySource(uniforms, 'uSecondary', binary.secondary)
  } else {
    primary.setRGB(1, 1, 1)
    secondary.setRGB(0, 0, 0)
    uniforms.uSecondaryCount.value = 0
    uniforms.uSecondaryStarRadius.value = 0
    uniforms.uSecondaryStar.value.set(0, 0, 0)
  }
}

/** Копирует данные в юниформы материала (объекты векторов не подменяются). */
export function applyEclipseUniforms(uniforms: Record<string, IUniform>, data: EclipseUniformData): void {
  copySource(uniforms, 'uEclipse', data)
  if (uniforms.uSecondaryLight) {
    applyBinarySunUniforms(uniforms, data.binary)
    const position = uniforms.lightPosition.value as Vector3
    if (data.binary) position.copy(data.binary.sun.primaryPosition)
    else position.set(0, 0, 0)
  }
  const source = uniforms.uPlanetshineSource.value as Vector4
  const light = uniforms.uPlanetshineLight.value as Color
  uniforms.uPlanetshineExposure.value = data.planetshine?.exposure ?? 1
  if (data.planetshine) {
    source.copy(data.planetshine.source)
    light.copy(data.planetshine.light)
  } else {
    source.set(0, 0, 0, 0)
    light.setRGB(0, 0, 0)
  }
}
