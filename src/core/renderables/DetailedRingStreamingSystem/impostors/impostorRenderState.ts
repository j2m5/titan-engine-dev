import { Vector4, type WebGLRenderer } from 'three'

/** Снимок цели перед синхронным проходом. Восстановить до первого await. */
export function saveRenderTarget(renderer: WebGLRenderer, gl = renderer.getContext()): () => void {
  const target = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel()
  // setRenderTarget восстанавливает поля цели. Вызовы setViewport/setScissor поверх неё
  // меняют текущее состояние и настройки renderer, но сами поля цели не трогают.
  const overrides = target && {
    viewport: !renderer.getCurrentViewport(new Vector4()).equals(target.viewport),
    scissor: !new Vector4().fromArray(gl.getParameter(gl.SCISSOR_BOX)).equals(target.scissor),
    scissorTest: gl.isEnabled(gl.SCISSOR_TEST) !== target.scissorTest
  }
  return () => {
    renderer.setRenderTarget(target, face, mip)
    if (overrides?.viewport) renderer.setViewport(renderer.getViewport(new Vector4()))
    if (overrides?.scissor) renderer.setScissor(renderer.getScissor(new Vector4()))
    if (overrides?.scissorTest) renderer.setScissorTest(renderer.getScissorTest())
  }
}
