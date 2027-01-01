import { FC } from 'react'
import { sizeStyle } from '@titanui/utils/helpers'
import { TitanButtonProps } from '@titanui/types'

// type="button": внутри формы кнопка не отправляет её
const TitanButton: FC<TitanButtonProps> = ({
  children, compact, width, height, disabled = false, title, ariaLabel, ariaExpanded, ariaControls, ariaPressed, onClick
}) => {
  return (
    <button
      type="button"
      className={compact ? 'titan-button compact' : 'titan-button'}
      style={sizeStyle(width, height)}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      aria-pressed={ariaPressed}
      aria-expanded={ariaExpanded}
      aria-controls={ariaControls}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

export default TitanButton
