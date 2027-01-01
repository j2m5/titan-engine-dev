import { useSyncExternalStore } from 'react'
import TitanSection from '@titanui/components/TitanSection'
import TitanSelect from '@titanui/components/TitanSelect'
import TitanToggle from '@titanui/components/TitanToggle'
import TitanSlider from '@titanui/components/TitanSlider'
import type { GalaxyFlight, GalaxySettings as Options } from '@/core/renderables/galaxy/GalaxyFlight'

export default function GalaxySettings({ flight }: { flight: GalaxyFlight }) {
  useSyncExternalStore(flight.subscribe, flight.getSnapshot)
  const { settings } = flight
  return (
    <div className="settings-panel">
      <TitanSection title="Rendering">
        <TitanSelect
          label="Render quality"
          options={[
            { value: 'eco', label: 'Economy' },
            { value: 'balanced', label: 'Balanced' },
            { value: 'high', label: 'High' }
          ]}
          value={settings.quality}
          onChange={quality => flight.configure({ quality: quality as Options['quality'] })}
        />
        <TitanSlider
          label="Exposure"
          ariaValueText={`${settings.ev > 0 ? '+' : ''}${settings.ev.toFixed(1)} EV`}
          min={-2} max={2} step={0.1} value={settings.ev}
          onChange={event => flight.configure({ ev: event.currentTarget.valueAsNumber })}
        />
      </TitanSection>
      <TitanSection title="Layers">
        <TitanToggle label="Stars" checked={settings.stars} onChange={stars => flight.configure({ stars })} />
        <TitanToggle label="Nearby stars" checked={settings.localStars} disabled={!settings.stars}
          onChange={localStars => flight.configure({ localStars })} />
        <TitanToggle label="Interstellar dust" checked={settings.dust} onChange={dust => flight.configure({ dust })} />
        <TitanToggle label="Emission nebulae" checked={settings.clouds} onChange={clouds => flight.configure({ clouds })} />
      </TitanSection>
    </div>
  )
}
