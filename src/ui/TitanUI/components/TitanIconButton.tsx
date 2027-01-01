import { FC } from 'react'
import { formatCssValue as fcv } from '@titanui/utils/helpers'
import { TitanButtonProps } from '@titanui/types'

const TitanIconButton: FC<TitanButtonProps> = ({
  children,
  height = 40,
  width = 40,
  disabled = false,
  title,
  ariaLabel,
  ariaExpanded,
  ariaControls,
  onClick
}) => {
  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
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
