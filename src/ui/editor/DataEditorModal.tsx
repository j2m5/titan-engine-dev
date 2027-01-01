import { FC, useMemo, useState, ReactNode } from 'react'
import { Closable } from '@titanui/types'
import TitanHint from '@titanui/components/TitanHint'
import TitanAlert from '@titanui/components/TitanAlert'
import TitanModal from '@titanui/components/TitanModal'
import TitanTabs, { TitanTab } from '@titanui/components/TitanTabs'
import TitanButton from '@titanui/components/TitanButton'
import TitanFlex from '@titanui/components/TitanFlex'
import TitanDivider from '@titanui/components/TitanDivider'
import { TablePanel } from '@/ui/editor/TablePanel'
import { useEditorDraft } from '@/ui/editor/useEditorDraft'
import { databaseVersions } from '@/ui/editor/databaseVersions'
import { editorSpecs, specByTable } from '@/ui/editor/forms/editorSpecs'
import { database } from '@/config/database'
import { Scenarios } from '@/config/scenarios'
import type { ScenarioRefs } from '@/core/framework/validation/validateDatabase'

const DataEditorModal: FC<Closable & { visible: boolean }> = ({ visible, onClose }) => {
  const scenarioRefs: ScenarioRefs[] = useMemo(
    () =>
      Scenarios.map((s) => ({
        id: s.id,
        rootId: s.rootId,
        initialTargetId: s.initialTargetId,
        lightSources: s.lightSources,
        skybox: s.skybox
      })),
    []
  )

  const editor = useEditorDraft(database, scenarioRefs, databaseVersions)
  const { draft, validation, saving, saveStatus, save, hasFieldErrors, hasSaveConflict } = editor

  const [activeTable, setActiveTable] = useState<string>('actors')

  const tabs: TitanTab[] = editorSpecs.map(({ table, title }) => ({
    key: table,
    label: title,
    badge: draft[table].length
  }))

  const tableIssues = validation.issues.filter((i) => i.collection === activeTable)
  const activeSpec = specByTable[activeTable]

  const actions = (
    <TitanFlex align="center" style={{ gap: '10px' }}>
      <div>
        {hasSaveConflict && <TitanHint role="alert" type="warning">{saveStatus}</TitanHint>}
        <TitanHint type={validation.ok && !hasFieldErrors ? 'info' : 'error'}>
          {hasFieldErrors ? 'Invalid input — cannot save' : !validation.ok
            ? `${validation.errors.length} error(s) — cannot save`
            : !hasSaveConflict && (saveStatus || `${validation.warnings.length} warning(s)`)}
        </TitanHint>
      </div>
      <TitanButton onClick={save} disabled={saving || hasFieldErrors || !validation.ok}>
        {saving ? 'Saving…' : 'Save to generated'}
      </TitanButton>
      <TitanButton onClick={onClose}>Close</TitanButton>
    </TitanFlex>
  )

  return (
    <ModalWindowWide visible={visible} title="Data Editor" actions={actions} onClose={onClose}>
      <TitanTabs tabs={tabs} active={activeTable} onChange={setActiveTable} style={{ marginBottom: 14 }} />

      {activeSpec ? (
        <TablePanel spec={activeSpec} editor={editor} />
      ) : (
        <TitanHint>“{activeTable}” editor — coming next.</TitanHint>
      )}

      {tableIssues.length > 0 && (
        <>
          <TitanDivider offsetTop={14} offsetBottom={10} />
          <div className="titan-editor-issues">
            {tableIssues.map((issue, i) => (
              <TitanAlert key={i} type={issue.level} compact message={`[${issue.level}] ${issue.message}`} />
            ))}
          </div>
        </>
      )}
    </ModalWindowWide>
  )
}

const ModalWindowWide: FC<{
  visible: boolean
  title: string
  actions: ReactNode
  children: ReactNode
  onClose?: () => void
}> = ({ visible, title, actions, children, onClose }) => (
  <TitanModal
    visible={visible}
    title={title}
    actions={actions}
    onClose={onClose}
    width={920}
    height="auto"
    className="titan-modal-solid"
    dimScene
  >
    {children}
  </TitanModal>
)

export default DataEditorModal
