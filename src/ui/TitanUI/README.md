# TitanUI

TitanUI supplies the React controls and shared visual styles for Titan Engine. Import individual components through `@titanui`. A screen owns its layout and simulation state. The components own their appearance, focus treatment and native control semantics.

```tsx
import TitanSection from '@titanui/components/TitanSection'
import TitanSlider from '@titanui/components/TitanSlider'

function Exposure({ ev, setEV }: { ev: number; setEV(value: number): void }) {
  return (
    <TitanSection title="Rendering">
      <TitanSlider
        label="Exposure"
        ariaValueText={`${ev.toFixed(1)} EV`}
        min={-2} max={2} step={0.1} value={ev}
        onChange={event => setEV(event.currentTarget.valueAsNumber)}
      />
    </TitanSection>
  )
}
```

## Choosing a control

| Need | Component |
| --- | --- |
| Action or file picker | `TitanButton`, `TitanIconButton`, `TitanFileButton` |
| Named choices | `TitanTabs` with optional `compactLabel` for narrow panels |
| Text, numbers, colours and options | `TitanInput`, `TitanTextarea`, `TitanSelect`, `TitanToggle` |
| Adjustable value or timeline | `TitanSlider` with optional `marks` and `buffer` in the same units as `value` |
| Read-only completion percentage | `TitanProgress` with `value` from 0 to 100 and an accessible name |
| Group of controls | `TitanSection` for a heading and divider, `TitanDetails` for a collapsible group |
| List row | `TitanListItem as="button"` for one action, default `TitanListItem` for rows containing their own buttons |
| Help and validation | `TitanHint` for nearby text, `TitanAlert` for a message, `TitanToast` for temporary feedback |

Use `label` for a visible field name or `ariaLabel` when the name appears elsewhere. Pass the ID of an associated hint as `ariaDescribedBy`. Use `ariaPressed` for toggles and `ariaExpanded` with `ariaControls` for buttons that reveal panels.

## Styles and integration

[The theme](assets/styles/_theme.scss) defines the palette, font stack, focus outline and scrollbar. [The stylesheet](assets/styles/index.scss) exports those definitions and the component classes. The application loads it once through [App.scss](../../styles/App.scss).

[The cloud labs](../../labs/cloudPanel.ts) share the same stylesheet and slider calculations. Their native HTML keeps the independent WebGL pages lightweight. When changing a control used by these pages, check its HTML structure in the shared panel as well.

The [Milky Way controls](../components/galaxy/GalaxyNavigation.tsx) show how to combine a marked timeline and responsive tabs. Pointer selection releases focus to the flight controls. Keyboard selection keeps focus on the tab.
