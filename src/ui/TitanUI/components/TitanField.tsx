import type { HasChildren, TitanFieldProps } from '@titanui/types'

type Props = HasChildren & Pick<TitanFieldProps, 'label' | 'invalid' | 'style'> & { valueText?: string }

/** The native control stays inside its label. Dynamic values are announced by the control itself. */
export default function TitanField({ children, label, valueText, invalid, style }: Props) {
  return (
    <label className={invalid ? 'titan-field invalid' : 'titan-field'} style={style}>
      {label && (
        <span className="titan-field-label">
          {label}
          {valueText && <span className="titan-field-value" aria-hidden="true">{valueText}</span>}
        </span>
      )}
      {children}
    </label>
  )
}
