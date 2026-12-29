import { observer } from 'mobx-react-lite'
import TitanIconButton from '@titanui/components/TitanIconButton'
import {
  ArrowsClockwiseIcon,
  CaretDoubleUpIcon,
  CaretUpIcon,
  ClockClockwiseIcon,
  FastForwardIcon,
  PauseIcon,
  PlayIcon,
  RewindIcon
} from '@phosphor-icons/react'
import { timeStore } from '@/ui/mobx/TimeStore'

const icon = (speed: number) => {
  if (speed < 100000) return <CaretUpIcon size={20} />

  return <CaretDoubleUpIcon size={20} />
}

const TimeSpeed = observer(() => {
  const handleResetTime = () => {
    timeStore.setSpeedOfTime(1)
    timeStore.setToDefaults()
  }

  return (
    <div className="time-speed">
      <span className="simulation-date">{timeStore.currentDate}</span>
      <div className="time-actions">
        <TitanIconButton title="Real time (1x)" onClick={() => timeStore.setSpeedOfTime(1)}>
          <ArrowsClockwiseIcon size={22} />
        </TitanIconButton>
        <TitanIconButton
          title="Slower"
          disabled={timeStore.speedOfTime === timeStore.timeSteps[0]}
          onClick={() => timeStore.setSpeedBackward()}
        >
          <RewindIcon size={24} />
        </TitanIconButton>
        <TitanIconButton
          title={timeStore.speedOfTime === 0 ? 'Resume' : 'Pause'}
          onClick={() => timeStore.togglePause()}
        >
          {timeStore.speedOfTime === 0 ? <PlayIcon size={20} /> : <PauseIcon size={20} />}
        </TitanIconButton>
        <TitanIconButton
          title="Faster"
          disabled={timeStore.speedOfTime === timeStore.timeSteps[timeStore.timeSteps.length - 1]}
          onClick={() => timeStore.setSpeedForward()}
        >
          <FastForwardIcon size={24} />
        </TitanIconButton>
        <TitanIconButton title="Reset date to now" onClick={handleResetTime}>
          <ClockClockwiseIcon size={22} />
        </TitanIconButton>
      </div>
      <span className="simulation-time">{timeStore.currentTime}</span>
      <span className="time-rate">
        {icon(timeStore.speedOfTime)}
        <span>{timeStore.speedOfTime}x</span>
      </span>
    </div>
  )
})

export default TimeSpeed
