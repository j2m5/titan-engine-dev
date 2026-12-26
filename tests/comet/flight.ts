import '@/core/framework/TitanThree'
import { Euler, MathUtils, Quaternion, Vector3 } from 'three'
import { Scenarios } from '@/config/scenarios'
import { AU, SpaceScale } from '@/core/constants'
import { getDateFromJD, getJD } from '@/core/helpers/jd'
import { KeplerianModel } from '@/core/libs/KeplerianModel'
import { OrientationModel } from '@/core/libs/OrientationModel'
import { Tokens } from '@/core/providers/tokens'
import { Comet } from '@/core/renderables/Comet/Comet'
import { DynamicNode } from '@/core/renderables/utils/DynamicNode'
import { updateCometFrame, setCometView } from '@/core/transitions/cometView'
import { engineStore } from '@/ui/mobx/EngineStore'
import { settingsStore } from '@/ui/mobx/SettingsStore'
import { createFlightPath, passage, stops, type Stop } from './flightPath'

const ui = (id: string) => document.getElementById(id)!
const track = ui('track') as HTMLInputElement
const epoch = ui('epoch') as HTMLSelectElement
const days = ui('days') as HTMLInputElement
const rotation = ui('rotation') as HTMLButtonElement
const shiftDays = () => 200 * (days.valueAsNumber / 200) ** 3
const presets = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-stop]'))
const formatDate = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit'
})
const km = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 })
const au = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 })

function visibility(hidden: boolean, keepButton = false) {
  ui('hud').hidden = hidden
  ui('show').hidden = !hidden || !keepButton
}

function slider(input: HTMLInputElement, value: number) {
  input.valueAsNumber = value
  const p = (value - Number(input.min)) / (Number(input.max) - Number(input.min))
  input.style.setProperty('--progress', 100 * p + '%')
}

async function start() {
  const solar = Scenarios.find(s => s.id === 1)
  if (!solar) throw new Error('В каталоге нет Солнечной системы.')
  for (const key of ['showMarkers', 'showOrbitLines'] as const) {
    if (settingsStore[key]) settingsStore.toggle(key)
  }
  await engineStore.setScenario(solar)
  if (!engineStore.runtime || !engineStore.scenario) throw new Error('Не удалось загрузить сцену. Проверьте ресурсы.')
  const { container } = engineStore.runtime
  const camera = container.get(Tokens.Camera)
  const collision = container.get(Tokens.CameraCollision)
  const canvas = container.get(Tokens.Renderer).domElement
  const clock = container.get(Tokens.SimulationClock)
  const observer = container.get(Tokens.SceneObserver)
  const body = observer.objects.find(o => o instanceof Comet && o.model?.getAttribute('name') === '1P/Halley')
  if (!(body instanceof Comet) || !(body.parent instanceof DynamicNode)) throw new Error('В сцене нет 1P/Halley.')
  const node = body.parent
  container.get(Tokens.CameraController).stopFollowing()
  container.get(Tokens.AstroControls).enabled = false
  clock.setSpeedOfTime(0)

  const orbit = new KeplerianModel(node.model)
  const periodDays = new OrientationModel(node.model).period / 24
  const normal = orbit.getNormalVector()
  const dates = new Map([
    ['2061', passage(orbit, 2061)], ['1986', passage(orbit, 1986)],
    ['cold', passage(orbit, 1986) + orbit.period / 2], ['now', getJD(new Date())]
  ])
  const center = new Vector3()
  const frame = new Quaternion()
  const manual = new Quaternion()
  let magnification = 1
  let at = createFlightPath(camera, node.model)
  let seconds = 0
  let playing = false
  let spinUntil: number | null = null
  let lastFrame = 0
  let active: Stop | undefined
  track.max = String(stops.surface)

  function draw() {
    const view = at(seconds)
    view.aim.applyQuaternion(frame)
    view.rotation.premultiply(frame)
    // Вращаем весь ракурс вокруг ядра. При смещённом центре кадра точка
    // прицеливания тоже должна поворачиваться, иначе голова уйдёт за экран.
    const delta = view.rotation.clone().multiply(manual).multiply(view.rotation.clone().invert())
    view.aim.applyQuaternion(delta)
    view.rotation.multiply(manual)
    const range = new Vector3(0, 0, view.distance).applyQuaternion(view.rotation).add(view.aim).length()
    magnification = MathUtils.clamp(magnification, range / 1e8, range / 9.5)
    view.distance /= magnification
    view.aim.divideScalar(magnification)
    setCometView(camera, center, view)
    collision.reset()

    slider(track, seconds)
    ui('stamp').textContent = '0:' + String(Math.floor(seconds)).padStart(2, '0') + ' / 0:' + stops.surface
    ui('range').textContent = km.format(range / magnification) + ' км'
    const stop = (Object.keys(stops) as Stop[]).reduce((a, b) =>
      Math.abs(stops[b] - seconds) < Math.abs(stops[a] - seconds) ? b : a)
    if (active !== stop) {
      active = stop
      for (const button of presets) button.setAttribute('aria-pressed', String(button.dataset.stop === stop))
    }
  }

  function setRotation(run: boolean) {
    if (run) setPlaying(false)
    spinUntil = run ? shiftDays() + periodDays : null
    rotation.setAttribute('aria-pressed', String(run))
    ui('rotation-action').textContent = run ? 'Остановить · 7 200×' : 'Один оборот'
    lastFrame = 0
  }

  function setPlaying(value: boolean) {
    if (value) setRotation(false)
    playing = value
    lastFrame = 0
    const action = playing ? 'Пауза' : seconds === stops.surface ? 'Повторить облёт' : 'Начать облёт'
    ui('play').setAttribute('aria-pressed', String(playing))
    ui('play').setAttribute('aria-label', action)
    ui('play').title = action + ' (пробел)'
    document.body.dataset.state = playing ? 'playing' : 'paused'
  }

  function seek(t: number, play = false) {
    seconds = t
    manual.identity()
    magnification = 1
    draw()
    setPlaying(play)
  }

  function changeDate() {
    // Малый шаг рядом с опорной датой позволяет разглядеть вращение ядра.
    const shift = shiftDays()
    rotation.disabled = spinUntil === null && shift + periodDays > 200
    const jd = dates.get(epoch.value)! + shift
    clock.setEpoch(jd)
    frame.copy(updateCometFrame(node, camera, jd, normal))
    node.getWorldPosition(center)

    slider(days, days.valueAsNumber)
    ui('date').textContent = formatDate.format(getDateFromJD(jd)) + ' UTC'
    const units = Math.abs(shift) < 1 ? Math.abs(shift) * 24 : Math.abs(shift)
    const sign = shift < 0 ? '−' : '+'
    const text = shift === 0 ? '0 сут.' : sign + km.format(units) + (Math.abs(shift) < 1 ? ' ч' : ' сут.')
    ui('delta').textContent = text
    days.setAttribute('aria-valuetext', text)
    ui('solar').textContent = au.format(node.position.length() / (AU * SpaceScale)) + ' а.е. от Солнца'
    draw()
  }

  function chooseDate() {
    setRotation(false)
    days.value = '0'
    magnification = 1
    manual.identity()
    if (epoch.value === 'cold' || epoch.value === 'now') {
      seek(stops.nucleus)
      magnification = 0.8
    }
    changeDate()
  }

  function route() {
    const hash = location.hash.slice(1)
    if (dates.has(hash)) {
      epoch.value = hash
      chooseDate()
      if (hash === 'cold' || hash === 'now') return
    } else {
      epoch.value = '2061'
      chooseDate()
    }
    if (hash === 'rotation') {
      seek(30)
      setRotation(true)
      return
    }
    const play = hash === 'flight'
    const start = Object.hasOwn(stops, hash) ? stops[hash as Stop] : play ? 0 : stops.tails
    seek(start, play)
  }

  function animate(now: number) {
    const dt = lastFrame ? Math.min(0.1, (now - lastFrame) / 1000) : 0
    lastFrame = now
    if (spinUntil !== null) {
      const shift = Math.min(spinUntil, shiftDays() + dt * 7200 / 86400)
      if (shift === spinUntil) setRotation(false)
      days.valueAsNumber = 200 * Math.cbrt(shift / 200)
      changeDate()
    } else if (playing) {
      seconds = Math.min(stops.surface, seconds + dt)
      draw()
      if (seconds === stops.surface) setPlaying(false)
    }
    requestAnimationFrame(animate)
  }

  function toggle() {
    if (!playing && seconds >= stops.surface) seek(0, true)
    else setPlaying(!playing)
  }

  function preset(stop: Stop) {
    history.replaceState(null, '', '#' + stop)
    seek(stops[stop])
  }

  for (const button of presets) button.onclick = () => preset(button.dataset.stop as Stop)
  track.oninput = () => seek(track.valueAsNumber)
  rotation.onclick = () => setRotation(spinUntil === null)
  days.oninput = () => { setRotation(false); changeDate() }
  epoch.onchange = chooseDate
  ui('delta').onclick = () => { setRotation(false); days.value = '0'; changeDate() }
  ui('hide').onclick = () => visibility(true, true)
  ui('show').onclick = () => visibility(false)
  ui('play').onclick = toggle
  window.addEventListener('keydown', event => {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
    if (event.code === 'KeyH') visibility(!ui('hud').hidden)
    if (event.code === 'Space' && event.target !== epoch) {
      event.preventDefault()
      if (spinUntil !== null) setRotation(false)
      else toggle()
    }
    if (/^Digit[1-6]$/.test(event.code)) presets[Number(event.code.at(-1)) - 1].click()
  })
  canvas.addEventListener('pointerdown', event => {
    canvas.setPointerCapture(event.pointerId)
    setPlaying(false)
  })
  canvas.addEventListener('pointermove', event => {
    if (!canvas.hasPointerCapture(event.pointerId)) return
    const speed = 3 / canvas.clientHeight
    manual.multiply(new Quaternion().setFromEuler(new Euler(-event.movementY * speed, -event.movementX * speed, 0))).normalize()
    draw()
  })
  canvas.addEventListener('contextmenu', event => event.preventDefault())
  canvas.addEventListener('wheel', event => {
    event.preventDefault()
    setPlaying(false)
    magnification *= Math.exp(-MathUtils.clamp(event.deltaY, -160, 160) * 0.0016)
    draw()
  }, { passive: false })

  window.addEventListener('hashchange', route)
  window.addEventListener('resize', () => {
    at = createFlightPath(camera, node.model)
    draw()
  })
  route()
  await new Promise(requestAnimationFrame)
  ui('loading').hidden = true
  visibility(false)
  requestAnimationFrame(animate)
}

ui('retry').onclick = () => location.reload()
start().catch((error: unknown) => {
  document.body.dataset.state = 'error'
  ui('status').textContent = error instanceof Error ? error.message : String(error)
  ui('retry').hidden = false
})
