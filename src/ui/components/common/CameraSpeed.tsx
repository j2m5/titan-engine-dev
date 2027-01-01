import { useState, useRef, useEffect } from 'react'
import { observer } from 'mobx-react-lite'
import TitanFlex from '@titanui/components/TitanFlex'
import TitanIconButton from '@titanui/components/TitanIconButton'
import { SkipBackIcon, SkipForwardIcon } from '@phosphor-icons/react'
import { useInjection } from '@/ui/hooks/useInjection'
import { Tokens } from '@/core/providers/tokens'
import { cameraStore } from '@/ui/mobx/CameraStore'
import { formatter } from '@/ui/helpers'

const HIDE_DELAY = 5000
const HIDE_ANIMATION = 300

const CameraSpeed = observer(() => {
  const [visible, setVisible] = useState(false)
  const [hiding, setHiding] = useState(false)

  const hideTimer = useRef<number | null>(null)
  const hideAnimationTimer = useRef<number | null>(null)

  const renderer = useInjection(Tokens.Renderer)

  useEffect(() => {
    const canvas = renderer.domElement

    const handleWheel = () => {
      setVisible(true)
      setHiding(false)

      if (hideTimer.current) {
        window.clearTimeout(hideTimer.current)
      }

      if (hideAnimationTimer.current) {
        window.clearTimeout(hideAnimationTimer.current)
      }

      hideTimer.current = window.setTimeout(() => {
        setHiding(true)

        hideAnimationTimer.current = window.setTimeout(() => {
          setVisible(false)
        }, HIDE_ANIMATION)
      }, HIDE_DELAY)
    }

    canvas.addEventListener('wheel', handleWheel)

    return () => {
      canvas.removeEventListener('wheel', handleWheel)
      if (hideTimer.current) window.clearTimeout(hideTimer.current)
      if (hideAnimationTimer.current) window.clearTimeout(hideAnimationTimer.current)
    }
  }, [renderer.domElement])

  const { speed, unit, precision } = cameraStore.formatSpeed
  const formattedSpeed = `${formatter(precision).format(speed)} ${unit}`

  return (
    <div className={`camera-speed marker-obstacle ${hiding ? 'hiding' : ''} ${!visible ? 'hidden' : ''}`}>
      <TitanFlex align="center">
        <TitanIconButton
          title="Minimum speed"
          disabled={cameraStore.speed === cameraStore.minSpeed}
          onClick={() => cameraStore.setSpeed(cameraStore.minSpeed)}
        >
          <SkipBackIcon size={20} />
        </TitanIconButton>
        {/* Свой блок фиксированной ширины: кнопки по бокам не ездят, пока
            колесо меняет «299,792 km/s» → «1.5 c» → «40 au/s» */}
        <span style={{ width: '9em', textAlign: 'center', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
          {formattedSpeed}
        </span>
        <TitanIconButton
          title="Maximum speed"
          disabled={cameraStore.speed === cameraStore.maxSpeed}
          onClick={() => cameraStore.setSpeed(cameraStore.maxSpeed)}
        >
          <SkipForwardIcon size={20} />
        </TitanIconButton>
      </TitanFlex>
    </div>
  )
})

export default CameraSpeed
