import { observer } from 'mobx-react-lite'
import TitanSection from '@titanui/components/TitanSection'
import TitanToggle from '@titanui/components/TitanToggle'
import TitanSelect from '@titanui/components/TitanSelect'
import type { CloudQuality } from '@/core/clouds/SceneCloudConfig'
import { settingsStore } from '@/ui/mobx/SettingsStore'
import { toggleSettings, cloudQualitySetting } from '@/ui/components/common/settings/settingsSchema'

const SettingsContent = observer(() => {
  const groups: string[] = [...new Set(toggleSettings.map((setting) => setting.group))]

  return (
    <div className="settings-panel">
      {groups.map((group) => (
        <TitanSection key={group} title={group}>
          {toggleSettings
            .filter((setting) => setting.group === group)
            .map((setting) => (
              <TitanToggle
                key={setting.key}
                checked={settingsStore[setting.key]}
                label={setting.label}
                onChange={() => settingsStore.toggle(setting.key)}
              />
            ))}
          {group === cloudQualitySetting.group && (
            <TitanSelect
              label={cloudQualitySetting.label}
              value={settingsStore.cloudQuality}
              options={cloudQualitySetting.options}
              onChange={(value) => settingsStore.setCloudQuality(value as CloudQuality)}
            />
          )}
        </TitanSection>
      ))}
    </div>
  )
})

export default SettingsContent
