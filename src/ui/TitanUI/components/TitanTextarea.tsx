import { FC } from 'react'
import TitanField from './TitanField'
import { TitanTextareaProps } from '@titanui/types'

/**
 * Многострочное поле. Отдельный компонент, а не TitanInput type='textarea':
 * в DOM это другой элемент (<textarea>) со своими атрибутами (rows).
 */
const TitanTextarea: FC<TitanTextareaProps> = ({
  value,
  label,
  ariaLabel,
  ariaDescribedBy,
  placeholder,
  rows = 3,
  invalid = false,
  disabled = false,
  style = {},
  onChange
}) => {
  return (
    <TitanField label={label} invalid={invalid} style={style}>
      <textarea
        className="titan-input titan-textarea"
        value={value}
        placeholder={placeholder}
        rows={rows}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange(e.target.value)}
      />
    </TitanField>
  )
}

export default TitanTextarea
