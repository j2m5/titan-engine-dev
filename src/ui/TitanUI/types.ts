import React, { RefObject } from 'react'

export type FlexAlignValues = 'start' | 'end' | 'center' | 'stretch' | 'baseline'

export type FlexJustifyValues = 'start' | 'end' | 'center' | 'between' | 'around' | 'evenly'

export type AlertType = 'info' | 'warning' | 'error' | 'success'

export type TitanInputType = 'text' | 'number' | 'color'

export interface HasChildren<T = React.ReactNode> {
  children: T
}

export interface Clickable<T = HTMLButtonElement> {
  onClick?: React.MouseEventHandler<T> | undefined
}

export interface Closable {
  onClose?(): void
}

export interface Resizable {
  height?: string | number
  width?: string | number
}

export interface Customizable {
  style?: React.CSSProperties
}

export interface TitanContainerProps extends HasChildren, Resizable, Customizable {}

export interface TitanLabelProps extends HasChildren {
  size?: React.CSSProperties['fontSize']
}

export interface TitanIconButtonProps extends HasChildren, Resizable, Clickable {
  disabled?: boolean
  /** Всплывающая подсказка; у кнопки-иконки это и её имя для экранного диктора */
  title?: string
  /** Имя для экранного диктора, когда видимой надписи мало (десять одинаковых «Run») */
  ariaLabel?: string
  ariaExpanded?: boolean
  ariaControls?: string
  ariaPressed?: boolean
}

export interface TitanButtonProps extends TitanIconButtonProps {
  compact?: boolean
}

export interface TitanTopbarProps extends HasChildren, Customizable {
  className?: string
}

export interface TitanCardProps {
  header: React.ReactNode
  content: React.ReactNode
  footer: React.ReactNode
  media?: React.ReactNode
}

export interface TitanPopupProps {
  visible: boolean
  anchor: RefObject<React.ReactNode>
  left?: number
  right?: number
  header?: string
  content?: string
}

export interface TitanModalProps extends HasChildren, Resizable {
  visible: boolean
  title: string
  actions: React.ReactNode
  keepMounted?: boolean
  className?: string
  dimScene?: boolean
  /** Escape закрывает верхнее открытое окно этим обработчиком; без него Escape окно не трогает */
  onClose?: () => void
}

export interface TitanDividerProps {
  offsetTop?: number
  offsetBottom?: number
}

export type TitanListItemProps = HasChildren & Customizable & {
  icon?: React.ReactNode
  className?: string
} & (
  | ({ as?: 'div' } & Clickable<HTMLDivElement>)
  | ({ as: 'button'; pressed?: boolean } & Clickable)
)

export interface TitanFlexProps extends HasChildren, Resizable, Customizable {
  align?: FlexAlignValues
  justify?: FlexJustifyValues
}

export interface TitanGridProps extends HasChildren {
  min?: number
  gap?: number
}

export interface TitanSliderProps extends Customizable,
  Pick<React.InputHTMLAttributes<HTMLInputElement>, 'onPointerDown' | 'onPointerUp' | 'onPointerCancel' | 'onKeyDown'> {
  label?: string
  ariaLabel?: string
  ariaValueText?: string
  /** Positions in the same units as value, min and max. */
  marks?: readonly number[]
  value: number
  min?: number
  max?: number
  step?: number
  buffer?: number
  disabled?: boolean
  onChange(event: React.ChangeEvent<HTMLInputElement>): void
}

export interface TitanToastProps extends HasChildren, Customizable {
  visible: boolean
  duration?: number
  onClose(): void
}

export interface TitanAlertProps {
  type: AlertType
  message: string
  showIcon?: boolean
  compact?: boolean
  role?: 'alert' | 'status'
}

export interface TitanFieldProps extends Customizable {
  label?: string
  /** Имя поля для экранного диктора, когда видимой подписи нет */
  ariaLabel?: string
  ariaDescribedBy?: string
  invalid?: boolean
  disabled?: boolean
}

export interface TitanInputProps extends TitanFieldProps {
  type?: TitanInputType
  value: string | number
  placeholder?: string
  min?: number
  max?: number
  step?: number | 'any'
  /** Ссылка на сам input — фокус по горячей клавише */
  inputRef?: React.Ref<HTMLInputElement>
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>
  onChange(value: string): void
}

export interface TitanTextareaProps extends TitanFieldProps {
  value: string
  placeholder?: string
  rows?: number
  onChange(value: string): void
}

export interface TitanSelectOption {
  value: string
  label: string
}

export interface TitanSelectProps extends TitanFieldProps {
  value: string
  options: TitanSelectOption[]
  placeholder?: string
  /** Distinguishes the placeholder from an option whose value is an empty string. */
  placeholderValue?: string
  onChange(value: string): void
}

export interface TitanToggleProps {
  checked: boolean
  label?: string
  disabled?: boolean
  onChange(checked: boolean): void
}
