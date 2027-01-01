import { FC } from 'react'
import { Customizable } from '@titanui/types'

export interface TitanTab {
  key: string
  label: string
  compactLabel?: string
  title?: string
  badge?: number
}

export interface TitanTabsProps extends Customizable {
  tabs: readonly TitanTab[]
  active: string
  /** Return shortcuts to the scene on pointer activation. Keyboard focus stays on the tab. */
  blurOnPointerSelect?: boolean
  onChange(key: string): void
}

const TitanTabs: FC<TitanTabsProps> = ({ tabs, active, onChange, blurOnPointerSelect, style }) => {
  return (
    <div className="titan-tabs" style={style}>
      {tabs.map((tab) => (
        <button
          type="button"
          key={tab.key}
          className={`titan-tab ${tab.key === active ? 'active' : ''}`}
          title={tab.title}
          aria-label={tab.compactLabel ? tab.label : undefined}
          aria-current={tab.key === active}
          onClick={event => {
            if (blurOnPointerSelect && event.detail > 0) event.currentTarget.blur()
            onChange(tab.key)
          }}
        >
          {tab.compactLabel ? (
            <>
              <span className="titan-tab-full">{tab.label}</span>
              <span className="titan-tab-short">{tab.compactLabel}</span>
            </>
          ) : tab.label}
          {tab.badge !== undefined && <span className="titan-tab-badge">{tab.badge}</span>}
        </button>
      ))}
    </div>
  )
}

export default TitanTabs
