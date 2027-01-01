import { JSX, KeyboardEvent as ReactKeyboardEvent, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { observer } from 'mobx-react-lite'
import type { Object3D } from 'three'
import { useInjection } from '@/ui/hooks/useInjection'
import { Tokens } from '@/core/providers/tokens'
import TitanList from '@titanui/components/TitanList'
import TitanListItem from '@titanui/components/TitanListItem'
import TitanFlex from '@titanui/components/TitanFlex'
import TitanIconButton from '@titanui/components/TitanIconButton'
import TitanInput from '@titanui/components/TitanInput'
import { hasOpenModal, isEditable } from '@titanui/components/modalStack'
import { CrosshairIcon, InfoIcon, MeteorIcon, PlanetIcon, RocketLaunchIcon, SunIcon } from '@phosphor-icons/react'
import { Actor } from '@/core/models/Actor'
import { CameraToObjectTransition } from '@/core/transitions/CameraToObjectTransition'
import { OBSERVED_TYPES } from '@/core/services/SceneObserver'
import { engineStore } from '@/ui/mobx/EngineStore'
import { cameraStore } from '@/ui/mobx/CameraStore'
import { bodyInfoStore } from '@/ui/mobx/BodyInfoStore'
import { filterByName } from '@/ui/components/common/objectSearch'

function findObjectByActorId(root: Object3D, actorId: number | undefined): Object3D | undefined {
  if (actorId === undefined) return undefined
  // Prefer the persistent body node over renderable children sharing its model ID.
  if (root.model?.getAttribute('id') === actorId) return root

  for (const child of root.children) {
    const target = findObjectByActorId(child, actorId)

    if (target) return target
  }

  return undefined
}

/**
 * Горячие клавиши поиска: «/» и Ctrl+K (⌘K). По физической клавише (code) —
 * в русской раскладке key у них «.» и «л»; key — запасной путь для раскладок,
 * где «/» стоит на другой клавише.
 */
function isSearchHotkey(event: KeyboardEvent): boolean {
  const modifier: boolean = event.ctrlKey || event.metaKey

  if (modifier && !event.altKey) return event.code === 'KeyK' || event.key.toLowerCase() === 'k'
  if (modifier || event.altKey) return false

  return event.code === 'Slash' || event.key === '/'
}

interface ObjectListProps {
  expanded?: boolean
  compact?: boolean
  onExpandedChange?: (expanded: boolean) => void
}

const ObjectList = observer(({ expanded = true, compact, onExpandedChange }: ObjectListProps) => {
  const sceneManager = useInjection(Tokens.SceneManager)
  const scene = useInjection(Tokens.Scene)

  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)

  // «/» и Ctrl+K ставят фокус в поиск — кроме набора в другом поле и открытого окна
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || hasOpenModal() || isEditable(event.target)) return
      if (event.key === 'Escape' && compact && expanded) {
        event.preventDefault()
        onExpandedChange?.(false)
        return
      }
      if (!isSearchHotkey(event)) return

      event.preventDefault()
      if (!expanded) flushSync(() => onExpandedChange?.(true))
      searchRef.current?.focus()
    }

    document.addEventListener('keydown', onKeyDown)

    return (): void => document.removeEventListener('keydown', onKeyDown)
  }, [compact, expanded, onExpandedChange])

  // Каталог стабилен в пределах сценария. Узлы сцены, напротив, могут заменяться во время полёта.
  const scenario = engineStore.scenario
  const objects = useMemo(() => {
    if (!scenario) return []
    return Actor.query()
      .where({ parentId: scenario.rootId })
      .get()
      .expand()
      .sortBy('id')
      .map(actor => ({ actor, alias: actor.category?.getAttribute('alias') ?? '' }))
      .filter(({ alias }) => OBSERVED_TYPES.includes(alias))
      .toArray()
  }, [scenario])
  const visible = filterByName(objects, query, ({ actor }) => actor.getAttribute('name', ''))

  const icon = (alias: string): JSX.Element => {
    if (alias === 'comet') return <MeteorIcon size={24} />
    return alias === 'planet' ? <PlanetIcon size={24} /> : <SunIcon size={24} />
  }

  const handleMove = async (actor: Actor): Promise<void> => {
    if (!actor) return

    if (compact) onExpandedChange?.(false)
    await CameraToObjectTransition.execute({ model: actor })
  }

  /**
   * Enter — «Лететь» к первому совпадению; поле очищается и отдаёт фокус,
   * чтобы WASD сразу снова управляли камерой. Escape — сначала очистить,
   * затем снять фокус.
   */
  const handleSearchKey = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      const first = visible[0]?.actor

      if (!first) return

      event.preventDefault()
      setQuery('')
      searchRef.current?.blur()
      void handleMove(first)

      return
    }

    if (event.key !== 'Escape') return

    event.preventDefault()

    if (query) setQuery('')
    else {
      searchRef.current?.blur()
      if (compact) onExpandedChange?.(false)
    }
  }

  const handleSelect = (actor: Actor): void => {
    const target = findObjectByActorId(scene, actor.getAttribute('id'))

    target?.add(sceneManager.crosshair)
    if (compact) onExpandedChange?.(false)
  }

  const handleFollow = (actor: Actor): void => {
    const target = findObjectByActorId(scene, actor.getAttribute('id'))

    if (target) cameraStore.toggleFollow(target)
  }

  // Проверяем только текущую цель. При замене узла тот же id может перейти новому объекту.
  const target = cameraStore.currentTarget
  const targetId = target?.model?.getAttribute('id')
  const followedId = target && findObjectByActorId(scene, targetId) === target ? targetId : null

  const list = (
    <TitanList
      header={
        <TitanInput
          value={query}
          placeholder="Search objects…  /"
          ariaLabel="Search objects"
          inputRef={searchRef}
          onKeyDown={handleSearchKey}
          onChange={setQuery}
        />
      }
    >
      {visible.length === 0 && <TitanListItem>No matches</TitanListItem>}
      {visible.map(({ actor, alias }) => (
        <TitanListItem key={actor.attributes.id} icon={icon(alias)} onClick={() => handleSelect(actor)}>
          <TitanFlex align="center" justify="between" width="100%">
            <div>{actor.attributes.name!}</div>
            <div style={{ justifySelf: 'start' }}>
              <TitanIconButton
                title={bodyInfoStore.isOpen(actor) ? 'Hide info' : 'Info'}
                height="auto"
                width="auto"
                onClick={(event) => {
                  // Карточка не выбирает тело: клик не всплывает в строку (handleSelect вешает прицел)
                  event.stopPropagation()
                  bodyInfoStore.toggle(actor)
                }}
              >
                <InfoIcon size={20} weight={bodyInfoStore.isOpen(actor) ? 'fill' : 'regular'} />
              </TitanIconButton>
              <TitanIconButton
                title={followedId === actor.attributes.id ? 'Stop following' : 'Follow'}
                height="auto"
                width="auto"
                onClick={() => handleFollow(actor)}
              >
                <CrosshairIcon size={20} weight={followedId === actor.attributes.id ? 'fill' : 'regular'} />
              </TitanIconButton>
              <TitanIconButton
                title="Fly to"
                height="auto"
                width="auto"
                onClick={event => {
                  // Комета получает сопровождение автоматически, прицел закрывает струи.
                  if (alias === 'comet') event.stopPropagation()
                  void handleMove(actor)
                }}
              >
                <RocketLaunchIcon size={20} />
              </TitanIconButton>
            </div>
          </TitanFlex>
        </TitanListItem>
      ))}
    </TitanList>
  )

  return <div id="object-list" className="marker-obstacle" hidden={!expanded}>{list}</div>
})

export default ObjectList
