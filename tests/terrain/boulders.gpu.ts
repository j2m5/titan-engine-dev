import { Actor } from '@/core/models/Actor'
import { TerrainMaterial } from '@/core/materials/TerrainMaterial'
import { TerrainBoulderMaterial, createBoulderContactMaterial } from '@/core/materials/TerrainBoulderMaterial'
import { createBoulderGeometry } from '@/core/terrain/boulderGeometry'
import {
  DataTexture,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget
} from 'three'

/** A sun-facing ledge behind an occluder must still receive the same sky term as the wall. */
function checkLedgeLight(renderer: WebGLRenderer, camera: PerspectiveCamera, parent: TerrainMaterial) {
  const scene = new Scene(),
    target = new WebGLRenderTarget(9, 9)
  const white = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
  const dark = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1)
  white.needsUpdate = dark.needsUpdate = true
  parent.defines = { USE_ROCK_DETAIL: true, USE_BOULDER_SHADOW: true }
  const material = new TerrainBoulderMaterial(parent)
  const plane = new PlaneGeometry(4, 4)
  const state = new InstancedBufferAttribute(new Float32Array([1, 1, 0]), 3)
  plane.setAttribute('boulderState', state)
  const mesh = new InstancedMesh(plane, material, 1)
  mesh.setMatrixAt(0, new Matrix4().makeTranslation(0, 0, -4))
  mesh.renderOrder = 2
  mesh.frustumCulled = false
  scene.add(mesh)
  const contact = new InstancedMesh(plane, createBoulderContactMaterial(), 1)
  contact.setMatrixAt(0, new Matrix4().makeTranslation(0, 0, -4))
  contact.renderOrder = 1
  contact.frustumCulled = false
  const u = material.uniforms
  material.origin.set(0, 0, 10)
  u.diffuseMap.value = white
  u.uLandformAxis.value.w = 1
  u.uTerrainLambert.value = 1
  u.uTerrainOcclusionDirect.value = 0
  u.uTerrainAmbient.value = 0.1
  u.uTerrainAmbientSunRef.value = 0.4
  u.uBoulderShadowMap.value = dark
  u.uBoulderShadowMatrix.value.makeScale(0.1, 0.1, 0.1).setPosition(0.5, 0.5, 0.9)
  u.uBoulderShadowSettings.value.set(1 / 64, 0.001, 10, 20)
  const read = (sun: number, strength: number, row = 4) => {
    u.lightPosition.value = new Vector3(0, 0, sun)
    u.uBoulderShadowStrength.value = strength
    const pixel = new Uint8Array(4)
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    renderer.readRenderTargetPixels(target, 4, row, 1, 1, pixel)
    return pixel[0]
  }
  try {
    const day = read(50, 0),
      shade = read(50, 1),
      night = read(-50, 1)
    if (day < 245 || shade < 12 || shade > 26 || night > 1)
      throw new Error(`Ledge light in direct sun, cast shadow and night: ${day}, ${shade}, ${night}`)
    // A wide log-depth range can put ground, contact and rock into the
    // same bin. The decal should shade the ground but never the rock.
    scene.add(contact)
    const stone = read(50, 0)
    mesh.visible = false
    renderer.setClearColor(0xffffff, 1)
    const footprint = read(50, 0)
    renderer.setClearColor(0, 0)
    mesh.visible = true
    // SceneCloudDepth forces opaque materials to write depth. The darkening
    // quad must remain colour-only even when placed in front of a receiver.
    contact.material.colorWrite = false
    contact.material.depthWrite = true
    contact.setMatrixAt(0, new Matrix4().makeTranslation(0, 0, -3))
    contact.instanceMatrix.needsUpdate = true
    const depthOnly = read(50, 0)
    if (depthOnly !== day) throw new Error('Boulder contact wrote to scene depth ' + depthOnly)
    scene.remove(contact)
    const underside = read(50, 0, 2)
    state.setZ(0, 0.16)
    state.needsUpdate = true
    const buried = read(50, 0, 2)
    const exposed = read(50, 0, 6)
    if (stone !== day || footprint < 168 || footprint > 178 || buried > 1 || exposed < 240 || underside < 240)
      throw new Error('Stone base ' + JSON.stringify({ day, stone, footprint, buried, exposed, underside }))
    // The thin contact zone shades the rock itself. The ledge underside
    // and the upper part of a stone (checked above) must be unaffected.
    state.setZ(0, 0.01)
    state.needsUpdate = true
    const base = read(50, 0)
    // At a grazing angle the projected grain mixes light and shadow even
    // on a vertical face. A fully turned-away face must still be dark.
    parent.defines.USE_REGOLITH = true
    material.sync(parent)
    u.uRegolithMix.value = 0.8
    u.uOppositionSurge.value = 0
    u.uLandformMeters.value = 1
    u.uTerrainAmbient.value = 0
    state.setZ(0, 0)
    state.needsUpdate = true
    const face = (z: number) => {
      const normal = plane.getAttribute('normal')
      for (let i = 0; i < normal.count; i++) normal.setXYZ(i, 1, 0, z)
      normal.needsUpdate = true
      return read(50, 0)
    }
    const grazing = face(0),
      away = face(-0.5)
    if (base < 180 || base > 217 || grazing < 8 || grazing > 54 || away > 1)
      throw new Error('Stone contact and grazing light ' + JSON.stringify({ base, grazing, away }))
    return 12
  } finally {
    renderer.setRenderTarget(null)
    mesh.dispose()
    contact.material.dispose()
    contact.dispose()
    plane.dispose()
    material.dispose()
    white.dispose()
    dark.dispose()
    target.dispose()
  }
}

/** Compile the real streamed fragment closure, including injected cloud functions and logarithmic depth. */
export function checkBoulders() {
  let checks = 0
  for (const logarithmicDepthBuffer of [false, true]) {
    const renderer = new WebGLRenderer({ logarithmicDepthBuffer })
    renderer.setSize(8, 8)
    renderer.debug.onShaderError = (gl, _program, vertex, fragment) => {
      throw new Error(`Boulder shader: ${gl.getShaderInfoLog(vertex)} ${gl.getShaderInfoLog(fragment)}`)
    }
    const camera = new PerspectiveCamera(50, 1, 0.01, 100),
      scene = new Scene()
    const parent = new TerrainMaterial(Actor.find(8)!)
    const material = new TerrainBoulderMaterial(parent),
      contact = createBoulderContactMaterial()
    const rock = createBoulderGeometry(0),
      plane = new PlaneGeometry(2, 2)
    try {
      for (const geometry of [rock, plane])
        geometry.setAttribute('boulderState', new InstancedBufferAttribute(new Float32Array([1, 1]), 2))
      const mesh = new InstancedMesh(rock, material, 1)
      mesh.setMatrixAt(
        0,
        new Matrix4()
          .makeRotationX(0.4)
          .scale(new Vector3(1, 0.7, 1.2))
          .setPosition(0, 0, -4)
      )
      mesh.frustumCulled = false
      scene.add(mesh)
      for (const detail of [false, true]) {
        parent.defines.USE_BOULDER_SHADOW = true
        if (detail) parent.defines.USE_TERRAIN_DETAIL = true
        else delete parent.defines.USE_TERRAIN_DETAIL
        material.sync(parent)
        renderer.render(scene, camera)
        checks++
      }
      scene.remove(mesh)
      const shadow = new InstancedMesh(plane, contact, 1)
      shadow.setMatrixAt(0, new Matrix4().makeTranslation(0, 0, -3))
      shadow.frustumCulled = false
      scene.add(shadow)
      renderer.render(scene, camera)
      checks++
      if (renderer.getContext().getError() !== 0) throw new Error('Boulder GL error')
      mesh.dispose()
      shadow.dispose()
      checks += checkLedgeLight(renderer, camera, parent)
    } finally {
      rock.dispose()
      plane.dispose()
      material.dispose()
      contact.dispose()
      parent.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    }
  }
  return { checks }
}
