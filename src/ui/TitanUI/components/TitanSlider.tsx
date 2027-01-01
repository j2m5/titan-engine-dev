import { FC } from 'react'
import TitanField from './TitanField'
import { TitanSliderProps } from '@titanui/types'
import { sliderFill } from '@titanui/utils/helpers'

const TitanSlider: FC<TitanSliderProps> = ({
  value = 0,
  min = 0,
  max = 100,
  step = 1,
  buffer = min,
  label,
  ariaLabel,
  ariaValueText,
  marks,
  style,
  ...inputProps
}) => {
  const { percent, bufferPercent } = sliderFill(value, min, max, buffer)
  const fill = { '--titan-value': `${percent}%`, '--titan-buffer': `${bufferPercent}%` }

  const input = (
    <input
      {...inputProps}
      className="titan-slider"
      style={{ ...style, ...fill }}
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      aria-label={ariaLabel ?? label}
      aria-valuetext={ariaValueText}
    />
  )

  const slider = marks?.length ? (
    <span className="titan-slider-control">
      {input}
      <span className="titan-slider-marks" aria-hidden="true">
        {marks.map(mark => (
          <span key={mark} style={{ left: `${sliderFill(mark, min, max, min).percent}%` }} />
        ))}
      </span>
    </span>
  ) : input

  return label ? <TitanField label={label} valueText={ariaValueText}>{slider}</TitanField> : slider
}

export default TitanSlider
