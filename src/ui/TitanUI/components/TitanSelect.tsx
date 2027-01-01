import { FC } from 'react'
import TitanField from './TitanField'
import { TitanSelectProps } from '@titanui/types'

/**
 * Выпадающий список. Закрывает все enum/связи редактора:
 * parentId (с placeholder '— none —'), categoryId, resourceType, direction (1/-1),
 * colorSpace и пр. value всегда строка — вызывающий код приводит к нужному типу.
 */
const TitanSelect: FC<TitanSelectProps> = ({
  value,
  options,
  label,
  ariaLabel,
  ariaDescribedBy,
  placeholder,
  placeholderValue = '',
  invalid = false,
  disabled = false,
  style = {},
  onChange
}) => {
  return (
    <TitanField label={label} invalid={invalid} style={style}>
      <select
        className="titan-input titan-select"
        value={value}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange(e.target.value)}
      >
        {placeholder !== undefined && <option value={placeholderValue}>{placeholder}</option>}
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </TitanField>
  )
}

export default TitanSelect
