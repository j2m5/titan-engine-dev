import { useEffect, useRef, useState } from 'react'
import TitanHint from '@titanui/components/TitanHint'
import TitanButton from '@titanui/components/TitanButton'
import type { NebulaRenderingData } from '@/core/renderables/Nebula/NebulaRenderingData'
import type { createNebulaPreview } from './nebulaPreviewRenderer'

type Preview = ReturnType<typeof createNebulaPreview>
type Status = 'Updating…' | 'Drag to orbit' | 'Preview unavailable'
const arrows: Record<string, [number, number]> = {
  ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10]
}

/** Null pauses rendering while a field or JSON is being repaired. */
export default function NebulaPreview({ data }: { data: NebulaRenderingData | null }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const preview = useRef<Preview | null>(null)
  const [status, setStatus] = useState<Status>('Updating…')
  const [lost, setLost] = useState(false)
  const supported = typeof WebGL2RenderingContext !== 'undefined'

  useEffect(() => {
    const element = canvas.current
    if (!element) return
    const lose = (event: Event) => { event.preventDefault(); setLost(true) }
    const restore = () => setLost(false)
    element.addEventListener('webglcontextlost', lose)
    element.addEventListener('webglcontextrestored', restore)
    return () => {
      element.removeEventListener('webglcontextlost', lose)
      element.removeEventListener('webglcontextrestored', restore)
      preview.current?.dispose()
      preview.current = null
    }
  }, [])

  useEffect(() => {
    if (!supported || !data || lost) return
    let cancelled = false
    let frame = 0
    setStatus('Updating…')
    const step = () => {
      if (cancelled) return
      try {
        if (preview.current?.step()) setStatus('Drag to orbit')
        else frame = requestAnimationFrame(step)
      } catch { setStatus('Preview unavailable') }
    }
    const timer = window.setTimeout(async () => {
      try {
        const { createNebulaPreview } = await import('./nebulaPreviewRenderer')
        if (cancelled || !canvas.current) return
        preview.current ??= createNebulaPreview(canvas.current)
        preview.current.start(data)
        frame = requestAnimationFrame(step)
      } catch {
        if (!cancelled) setStatus('Preview unavailable')
      }
    }, 160)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [data, lost, supported])

  if (!supported) return <TitanHint>Preview requires WebGL2. You can still edit and save parameters.</TitanHint>
  const ready = !!data && !lost && status === 'Drag to orbit'
  return <div className="nebula-preview">
    <canvas ref={canvas} width={512} height={256} aria-label="Nebula preview" tabIndex={0}
      aria-describedby="nebula-preview-help"
      onPointerDown={event => {
        if (ready && event.button === 0) event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={event => {
        if (ready && event.currentTarget.hasPointerCapture(event.pointerId)) preview.current?.rotate(event.movementX, event.movementY)
      }}
      onKeyDown={event => {
        const delta = arrows[event.key]
        if (!ready || !delta) return
        event.preventDefault()
        preview.current?.rotate(...delta)
      }} />
    <div className="nebula-preview-bar">
      <TitanHint role="status">{lost ? 'Waiting for WebGL' : !data ? 'Preview paused' : status}</TitanHint>
      <TitanButton compact disabled={!ready} onClick={() => preview.current?.reset()}>Reset view</TitanButton>
    </div>
    <span id="nebula-preview-help" className="nebula-editor-legend">Drag or use arrow keys to orbit the nebula.</span>
  </div>
}
