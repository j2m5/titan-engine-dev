import { observer } from 'mobx-react-lite'
import { useCallback, useEffect, useState } from 'react'
import TitanTopbar from '@titanui/components/TitanTopbar'
import TitanDivider from '@titanui/components/TitanDivider'
import TitanCard from '@titanui/components/TitanCard'
import TitanButton from '@titanui/components/TitanButton'
import TitanAlert from '@titanui/components/TitanAlert'
import TitanGrid from '@titanui/components/TitanGrid'
import TitanFlex from '@titanui/components/TitanFlex'
import { ScenarioConfig, Scenarios } from '@/config/scenarios'
import { engineStore } from '@/ui/mobx/EngineStore'
import { app } from '@/config/app'
import { getFullURL } from '@/core/helpers'

// Keep the dynamic import itself behind DEV so it is absent from Rollup's production module graph.
const loadEditor = import.meta.env.DEV ? () => import('@/ui/editor/DataEditorModal') : null
type EditorComponent = typeof import('@/ui/editor/DataEditorModal').default

interface ScenarioMenuProps {
  editor: EditorComponent | null
  onOpenEditor: (editor: EditorComponent) => void
}

function ScenarioMenu({ editor, onOpenEditor }: ScenarioMenuProps) {
  const [status, setStatus] = useState<'idle' | 'loading' | 'failed'>('idle')

  // Only the current menu can finish an open request. A rejected lazy() would
  // cache the failure and throw it again on every later attempt.
  useEffect(() => {
    if (!loadEditor || status !== 'loading') return

    let active = true
    loadEditor().then(
      module => {
        if (!active) return
        setStatus('idle')
        onOpenEditor(module.default)
      },
      () => {
        if (active) setStatus('failed')
      }
    )
    return () => { active = false }
  }, [status, onOpenEditor])

  return (
    <>
      <TitanTopbar>
        <TitanFlex align="center">
          <TitanFlex>
            <img src={getFullURL('logo_white.png')} height="60" width="60" alt="" />
          </TitanFlex>
          <TitanFlex style={{ textTransform: 'uppercase' }}>{app.name}</TitanFlex>
        </TitanFlex>

        {loadEditor && (
          <TitanFlex align="center">
            <TitanButton
              disabled={status === 'loading'}
              onClick={() => editor ? onOpenEditor(editor) : setStatus('loading')}
            >
              Data Editor
            </TitanButton>
          </TitanFlex>
        )}
      </TitanTopbar>
      {loadEditor && status === 'failed' && (
        <TitanAlert type="error" role="alert" compact message="Data Editor failed to load. Select Data Editor to try again." />
      )}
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
            media={<img src={getFullURL(scenario.preview)} alt="" width={750} height={369} />}
          />
        ))}
      </TitanGrid>
    </>
  )
}

const HomePage = observer(() => {
  const [editorOpen, setEditorOpen] = useState(false)
  const [DataEditorModal, setEditor] = useState<EditorComponent | null>(null)
  const openEditor = useCallback((editor: EditorComponent) => {
    setEditor(() => editor)
    setEditorOpen(true)
  }, [])
  const inMenu = !engineStore.scenario

  // Keep the draft and in-flight save together, but release the cards and previews during a scenario.
  if (!inMenu && !DataEditorModal) return null

  return (
    <div className="home-page" hidden={!inMenu}>
      {inMenu && <ScenarioMenu editor={DataEditorModal} onOpenEditor={openEditor} />}
      {DataEditorModal && <DataEditorModal visible={inMenu && editorOpen} onClose={() => setEditorOpen(false)} />}
    </div>
  )
})

export default HomePage
