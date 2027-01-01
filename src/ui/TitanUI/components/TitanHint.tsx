import type { AlertType, HasChildren } from '@titanui/types'

interface TitanHintProps extends HasChildren {
  id?: string
  type?: AlertType
  role?: 'alert' | 'status'
}

export default function TitanHint({ id, children, type = 'info', role }: TitanHintProps) {
  return <span id={id} className={`titan-hint ${type}`} role={role}>{children}</span>
}
