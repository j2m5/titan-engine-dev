import { BoxGeometry, Color, Float32BufferAttribute, InstancedBufferAttribute, InstancedMesh, Matrix4, PerspectiveCamera,
  PlaneGeometry, Scene, WebGLRenderTarget, type Material, type WebGLRenderer } from 'three'
import { InstancedAsteroidMaterial } from '@/core/materials/InstancedAsteroidMaterial'
import { BillboardAsteroidMaterial } from '../BillboardAsteroidMaterial'
import { checkedImpostorGpu } from './impostorGpuCheck'
import { saveRenderTarget } from './impostorRenderState'
import { forgetImpostorContext, rememberImpostorContext } from './impostorContext'

export interface ImpostorMaterialVariant { ice: boolean; cascade: boolean; lightTint: boolean }
/** VBO двух малых мешей и target 4x4, с запасом на выравнивание. */
export const IMPOSTOR_WARMUP_BYTES = 4096

interface Link {
  program?: WebGLProgram
  isReady?(): boolean
}

// Three r182 опрашивает currentProgram в compileAsync. Его таймер нельзя отменить,
// а после dispose или потери контекста у материала больше нет этой программы.
async function waitForLink(renderer: WebGLRenderer, materials: Set<Material>, signal: AbortSignal): Promise<void> {
  const properties = renderer.properties
  const links = Array.from(materials, material => (properties.get(material) as { currentProgram?: Link }).currentProgram)
  const gl = renderer.getContext()
  // Если драйвер не сообщает о готовности, возвращаемся к штатной проверке при отрисовке.
  const deadline = performance.now() + 30_000
  while (!signal.aborted && renderer.properties === properties && !gl.isContextLost() && performance.now() < deadline &&
    links.some(link => link?.program && link.isReady?.() === false)) {
    await new Promise<void>(resolve => {
      const wake = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', wake)
        resolve()
      }
      const timer = setTimeout(wake, 10)
      signal.addEventListener('abort', wake)
    })
  }
}

export function createImpostorWarmup(renderer: WebGLRenderer, variant: ImpostorMaterialVariant): { run(): Promise<void>; dispose(): void; invalidateGpu(): void } {
  const near = new InstancedAsteroidMaterial(undefined, undefined, variant.ice)
  const far = new BillboardAsteroidMaterial(undefined, variant.cascade, variant.ice, true)
  if (variant.lightTint) {
    near.defines = { USE_LIGHT_TINT: '1', ...near.defines }
    far.defines = { USE_LIGHT_TINT: '1', ...far.defines }
  }
  const box = new BoxGeometry(), plane = new PlaneGeometry(2.5, 2.5), scene = new Scene()
  box.setAttribute('surfaceData', new Float32BufferAttribute(new Float32Array(box.getAttribute('position').count * 4), 4))
  const meshes = [new InstancedMesh(box, near, 1), new InstancedMesh(plane, far, 1)]
  for (const mesh of meshes) {
    for (const [name, size, value] of [['instanceFade', 1, 1], ['instanceOrigin', 3, 0], ['instanceMaxDistance', 1, 100],
      ['instanceArchetype', 1, 0], ['instanceDetailEnd', 1, 10], ['instanceDetailMix', 1, 1]] as const) {
      mesh.geometry.setAttribute(name, new InstancedBufferAttribute(new Float32Array(size).fill(value), size))
    }
    mesh.frustumCulled = false
    mesh.setMatrixAt(0, new Matrix4())
    scene.add(mesh)
  }
  const target = new WebGLRenderTarget(4, 4), camera = new PerspectiveCamera(45, 1, .1, 100)
  rememberImpostorContext(...meshes, box, plane, near, far, target, target.texture)
  camera.position.z = 4
  camera.updateMatrixWorld(true)
  const lost = new AbortController()
  const properties = renderer.properties
  let disposed = false
  let linking: Promise<void> | undefined
  let cancelRun: (() => void) | undefined
  const releaseMaterials = () => {
    if (renderer.properties !== properties || renderer.getContext().isContextLost()) forgetImpostorContext(near, far)
    near.dispose()
    far.dispose()
  }
  return {
    invalidateGpu: () => {
      lost.abort()
      forgetImpostorContext(...meshes, box, plane, near, far, target, target.texture)
    },
    run: async () => {
      if (disposed || lost.signal.aborted) return
      const gl = renderer.getContext()
      if (gl.isContextLost()) throw new Error('Контекст WebGL потерян')
      if (renderer.extensions?.has('KHR_parallel_shader_compile')) {
        const restore = saveRenderTarget(renderer, gl)
        let materials: Set<Material>
        try {
          renderer.setRenderTarget(target)
          materials = renderer.compile(scene, camera)
        } finally {
          if (!gl.isContextLost()) restore()
        }
        linking = waitForLink(renderer, materials, lost.signal)
        try {
          await Promise.race([linking, new Promise<void>(resolve => { cancelRun = resolve })])
        } finally {
          linking = undefined
          cancelRun = undefined
        }
        if (disposed || lost.signal.aborted || renderer.properties !== properties || gl.isContextLost()) return
      }
      // Пока программы собирались, активная цель и цвет очистки могли измениться.
      const restore = saveRenderTarget(renderer, gl)
      const color = renderer.getClearColor(new Color()), alpha = renderer.getClearAlpha(), autoClear = renderer.autoClear
      try {
        checkedImpostorGpu(renderer, () => {
          renderer.setRenderTarget(target)
          renderer.setClearColor(0, 0)
          renderer.autoClear = true
          for (const mesh of meshes) {
            if (gl.isContextLost()) throw new Error('Контекст WebGL потерян')
            for (const other of meshes) other.visible = other === mesh
            renderer.render(scene, camera)
          }
        })
      } finally {
        if (!gl.isContextLost()) {
          restore()
          renderer.setClearColor(color, alpha)
        }
        renderer.autoClear = autoClear
      }
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      // Завершаем подготовку сцены сразу. ANGLE ещё может опрашивать программы,
      // поэтому только материалы остаются живы до окончания линковки.
      cancelRun?.()
      if (linking) void linking.then(releaseMaterials, releaseMaterials)
      else releaseMaterials()
      for (const mesh of meshes) mesh.dispose()
      box.dispose(); plane.dispose(); target.dispose()
    }
  }
}
