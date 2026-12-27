import { WebGLRenderTarget, type Camera, type Scene, type WebGLRenderer } from 'three'

/**
 * Three включает цветовое пространство выхода в ключ программы. Для компиляции
 * вне экрана достаточно буфера 1 × 1. Если буфер уже выбран, не трогаем его:
 * повторная привязка цели после dispose заново выделяет её текстуры на GPU.
 */
export function compileOffscreen(renderer: WebGLRenderer, scene: Scene, camera: Camera): void {
  if (renderer.getRenderTarget()) {
    renderer.compile(scene, camera)
    return
  }

  const target = new WebGLRenderTarget(1, 1, { depthBuffer: false })
  try {
    renderer.setRenderTarget(target)
    renderer.compile(scene, camera)
  } finally {
    renderer.setRenderTarget(null)
    target.dispose()
  }
}
