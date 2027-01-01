import { BooleanSettingKey } from '@/ui/mobx/SettingsStore'

export interface ToggleSetting {
  key: BooleanSettingKey
  label: string
  group: string
}

export const toggleSettings: ToggleSetting[] = [
  { key: 'showOrbitLines', label: 'Orbital lines', group: 'Display' },
  { key: 'showMarkers', label: 'Object markers', group: 'Display' },
  { key: 'showClouds', label: 'Clouds', group: 'Display' }
]

export const cloudQualitySetting = {
  label: 'Cloud quality',
  group: 'Display',
  options: [
    { value: 'low', label: 'Low' },
    { value: 'medium', label: 'Medium' },
    { value: 'high', label: 'High' }
  ]
}
