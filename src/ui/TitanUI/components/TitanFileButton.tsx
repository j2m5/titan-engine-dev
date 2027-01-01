import { useRef } from 'react'
import type { TitanButtonProps } from '@titanui/types'
import TitanButton from './TitanButton'

interface TitanFileButtonProps extends Omit<TitanButtonProps, 'onClick'> {
  accept?: string
  onSelect(file: File): void
}

export default function TitanFileButton({ accept, onSelect, ...button }: TitanFileButtonProps) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={accept}
        hidden
        disabled={button.disabled}
        onChange={event => {
          const file = event.currentTarget.files?.[0]
          // Selecting the same file again should also fire change.
          event.currentTarget.value = ''
          if (file) onSelect(file)
        }}
      />
      <TitanButton {...button} onClick={() => input.current?.click()} />
    </>
  )
}
