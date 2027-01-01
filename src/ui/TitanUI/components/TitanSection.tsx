import type { HasChildren } from '@titanui/types'
import TitanDivider from './TitanDivider'

export default function TitanSection({ title, children }: HasChildren & { title: string }) {
  return (
    <section className="titan-section">
      <header>
        <h3 className="titan-label">{title}</h3>
        <TitanDivider offsetTop={6} offsetBottom={0} />
      </header>
      {children}
    </section>
  )
}
