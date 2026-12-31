import { Uniform, Vector3 } from 'three'
import type { Actor } from '@/core/models/Actor'
import { LANDFORM_ID } from '@/core/terrain/landformProfiles'
import { basinBands } from '@/core/terrain/proceduralBasins'
import { seedOffset, type ProceduralSurfaceParams } from '@/core/terrain/proceduralSurfaceParams'
import { terrainClassOf } from '@/core/terrain/terrainClass'
import { terrainDataOf } from '@/core/terrain/terrainClassPresets'

/** One description for both the orbital bake and the live terrain. */
export function surfaceParams(actor: Actor, params: ProceduralSurfaceParams) {
  const data = terrainDataOf(actor)
  return {
    ...params,
    profile: data.landform ?? 'none',
    sand: (data.terrainClass ?? terrainClassOf(actor))?.startsWith('sand-') ?? false
  }
}

export function proceduralSurfaceUniforms(params: ReturnType<typeof surfaceParams>) {
  const offset = seedOffset(params.seed)
  const bands = basinBands(params.seed, params.profile, params.surfaceAge)
  return {
    uBasinSeeds: new Uniform(new Int32Array(bands.map((b) => b.seed))),
    uBasinProvince: new Uniform(bands[0].province),
    uBasinBands: new Uniform(bands.map((b) => new Vector3(b.frequency, b.gain, b.density))),
    uFieldOffset: new Uniform(new Vector3(offset.x, offset.y, offset.z)),
    uSurfaceAge: new Uniform(params.surfaceAge ?? 0.5),
    uAlbedoNoise: new Uniform(params.albedoNoise),
    uSurfaceType: new Uniform(LANDFORM_ID[params.profile]),
    uSand: new Uniform(params.sand)
  }
}
