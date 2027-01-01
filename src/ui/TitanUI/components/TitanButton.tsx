import { FC } from 'react'
import { TitanButtonProps } from '@titanui/types'

// type="button": внутри формы кнопка не отправляет её
const TitanButton: FC<TitanButtonProps> = ({ children, disabled = false, title, ariaLabel, ariaExpanded, ariaControls, onClick }) => {
  return (
    <button
      type="button"
      className="titan-button"
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      aria-expanded={ariaExpanded}
      aria-controls={ariaControls}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

export default TitanButton
