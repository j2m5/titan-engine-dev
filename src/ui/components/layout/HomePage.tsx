import { observer } from 'mobx-react-lite'
import { lazy, Suspense, useState } from 'react'
import TitanTopbar from '@titanui/components/TitanTopbar'
import TitanDivider from '@titanui/components/TitanDivider'
import TitanCard from '@titanui/components/TitanCard'
import TitanButton from '@titanui/components/TitanButton'
import TitanGrid from '@titanui/components/TitanGrid'
import TitanFlex from '@titanui/components/TitanFlex'
import { ScenarioConfig, Scenarios } from '@/config/scenarios'
import { engineStore } from '@/ui/mobx/EngineStore'
import { app } from '@/config/app'
import { getFullURL } from '@/core/helpers'

const DataEditorModal = import.meta.env.DEV ? lazy(() => import('@/ui/editor/DataEditorModal')) : null

function ScenarioMenu({ onOpenEditor }: { onOpenEditor: () => void }) {
  return (
    <>
      <TitanTopbar>
        <TitanFlex align="center">
          <TitanFlex>
            <img src={getFullURL('logo_white.png')} height="60" width="60" alt="" />
          </TitanFlex>
          <TitanFlex style={{ textTransform: 'uppercase' }}>{app.name}</TitanFlex>
        </TitanFlex>

        {DataEditorModal && (
          <TitanFlex align="center">
            <TitanButton onClick={onOpenEditor}>Data Editor</TitanButton>
          </TitanFlex>
        )}
      </TitanTopbar>
      <TitanDivider offsetTop={0} />
      <TitanGrid min={272} gap={20}>
        {Scenarios.map((scenario: ScenarioConfig) => (
          <TitanCard
            key={scenario.id}
            header={scenario.name}
            content={scenario.description}
            footer={
              <TitanButton ariaLabel={`Run ${scenario.name}`} onClick={() => engineStore.setScenario(scenario)}>
                Run
              </TitanButton>
            }
            // alt пустой: название сценария уже есть в заголовке карточки
            media={<img src={getFullURL(scenario.preview)} alt="" style={{ width: '100%' }} />}
          />
        ))}
      </TitanGrid>
    </>
  )
}

const HomePage = observer(() => {
  const [editorOpen, setEditorOpen] = useState(false)
  const [editorRequested, setEditorRequested] = useState(false)
  const inMenu = !engineStore.scenario

  // Keep the draft and in-flight save together, but release the cards and previews during a scenario.
  if (!inMenu && !editorRequested) return null

  return (
    <div className="home-page" hidden={!inMenu}>
      {inMenu && <ScenarioMenu onOpenEditor={() => { setEditorRequested(true); setEditorOpen(true) }} />}
      {DataEditorModal && editorRequested && (
        <Suspense fallback={null}>
          <DataEditorModal visible={inMenu && editorOpen} onClose={() => setEditorOpen(false)} />
        </Suspense>
      )}
    </div>
  )
})

export default HomePage
