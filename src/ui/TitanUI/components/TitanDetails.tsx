import type { HasChildren } from '@titanui/types'

interface TitanDetailsProps extends HasChildren {
  title: string
  open?: boolean
}

export default function TitanDetails({ title, open, children }: TitanDetailsProps) {
  return (
    <details className="titan-details" open={open}>
      <summary className="titan-label">{title}</summary>
      {children}
    </details>
  )
}
