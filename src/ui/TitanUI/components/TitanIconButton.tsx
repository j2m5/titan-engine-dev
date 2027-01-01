import { FC } from 'react'
import { formatCssValue as fcv } from '@titanui/utils/helpers'
import { TitanIconButtonProps } from '@titanui/types'

const TitanIconButton: FC<TitanIconButtonProps> = ({
  children,
  height = 40,
  width = 40,
  disabled = false,
  title,
  ariaLabel,
  ariaExpanded,
  ariaControls,
  ariaPressed,
  onClick
}) => {
  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      aria-pressed={ariaPressed}
      aria-expanded={ariaExpanded}
      aria-controls={ariaControls}
      className="titan-icon-button"
      style={{ height: fcv(height), width: fcv(width) }}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

export default TitanIconButton
