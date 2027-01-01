import { FC } from 'react'
import TitanField from './TitanField'
import { TitanInputProps } from '@titanui/types'

const TitanInput: FC<TitanInputProps> = ({
  type = 'text',
  value,
  label,
  ariaLabel,
  ariaDescribedBy,
  placeholder,
  invalid = false,
  disabled = false,
  min,
  max,
  step,
  style = {},
  inputRef,
  onKeyDown,
  onChange
}) => {
  const isColor = type === 'color'

  return (
    <TitanField label={label} invalid={invalid} style={style}>
      <input
        className={`titan-input ${isColor ? 'titan-input-color' : ''}`}
        type={type}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-invalid={invalid || undefined}
        min={min}
        max={max}
        step={step}
        ref={inputRef}
        onKeyDown={onKeyDown}
        onChange={(e) => onChange(e.target.value)}
      />
    </TitanField>
  )
}

export default TitanInput
