import '@/core/framework/TitanThree'
import { type Object3D, Vector3 } from 'three'
import { Scenarios } from '@/config/scenarios'
import { Tokens } from '@/core/providers/tokens'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { TerrainSphere } from '@/core/renderables/TerrainSphere'
import { collectColliders } from '@/core/services/CameraCollision'
import { engineStore } from '@/ui/mobx/EngineStore'
import { settingsStore } from '@/ui/mobx/SettingsStore'
import { iceGroups, iceNames, iceSites } from './iceSites'
import { proceduralNames, proceduralSites } from './proceduralSites'
import { atmospherePose, atmosphereViews, coursePose, flightSurface, routes as surfaceRoutes, slug, worlds } from './flightCourse'

const routes = [...surfaceRoutes, ...atmosphereViews]
type Route = typeof routes[number]

const meter = toThreeJSUnits(0.001)
const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve))
const node = (id: string) => document.getElementById(id)!
const data = document.body.dataset
const progress = node('progress') as HTMLProgressElement
const format = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 })
const units = (meters: number) => meters >= 1000 ? format.format(meters / 1000) + ' км' : format.format(meters) + ' м'
const selected = () => routes.find((r) => r.id === location.hash.slice(1)) ?? routes[0]

function report(error: unknown) {
  data.state = 'error'
  node('loading').hidden = false
  node('status').textContent = error instanceof Error ? error.message : String(error)
  node('retry').hidden = false
}
node('retry').onclick = () => location.reload()

function hideHud(hide: boolean, keepButton = false) {
  node('hud').hidden = hide
  node('show').hidden = !hide || !keepButton
}
node('hide').onclick = () => hideHud(true, true)
node('show').onclick = () => hideHud(false)

async function start() {
  const scenario = Scenarios.find((s) => s.rootId === (selected().rootId ?? 1))
  if (!scenario) throw new Error('В каталоге нет выбранной системы.')
  for (const key of ['showMarkers', 'showOrbitLines'] as const) {
    if (settingsStore[key]) settingsStore.toggle(key)
  }
  await engineStore.setScenario(scenario)
  if (!engineStore.scenario || !engineStore.runtime) throw new Error('Не удалось загрузить сцену. Проверьте локальные ресурсы.')
  const { container } = engineStore.runtime
  const camera = container.get(Tokens.Camera)
  const controller = container.get(Tokens.CameraController)
  const collision = container.get(Tokens.CameraCollision)
  const controls = container.get(Tokens.AstroControls)
  const post = container.get(Tokens.Postprocessing)
  const observer = container.get(Tokens.SceneObserver)
  const clock = container.get(Tokens.SimulationClock)
  const canvas = container.get(Tokens.Renderer).domElement
  clock.setSpeedOfTime(0)

  let generation = 0
  let place: { aim: (t: number) => void; duration: number } | undefined
  let lastTime = 0
  let lastDisplay = 0
  let flightSpeed = 0
  const previous = new Vector3()

  const worldsNav = node('worlds')
  function picker(id: string, label: string, groups: { label: string; bodies: Route['body'][] }[]) {
    const menu = document.createElement('select')
    menu.id = id
    menu.setAttribute('aria-label', label)
    const placeholder = new Option(label, '')
    placeholder.disabled = true
    menu.add(placeholder)
    for (const group of groups) {
      const section = document.createElement('optgroup')
      section.label = group.label
      for (const body of group.bodies) section.append(new Option(worlds[body], slug(body) + '/low'))
      menu.add(section)
    }
    menu.onchange = () => {
      menu.blur()
      if (location.hash === '#' + menu.value) openView()
      else location.hash = menu.value
    }
    menu.onkeydown = (event) => event.stopPropagation()
    return menu
  }
  const ice = picker('ice', 'Ледяные миры', iceGroups.map(({ label }, i) => ({
    label, bodies: iceNames.filter((body) => iceSites[body].group === i)
  })))
  const rock = picker('rock', 'Камень и песок', [
    { rootId: 59, label: 'Tatoo' }, { rootId: 86, label: 'Horuset' }, { rootId: 116, label: 'Westerlund 1-26' }
  ].map(({ rootId, label }) => ({
    label, bodies: proceduralNames.filter((body) => proceduralSites[body].rootId === rootId && !Object.hasOwn(iceSites, body))
  })))

  const catalogs = document.createElement('span')
  catalogs.id = 'catalogs'
  catalogs.append(rock, ice)

  function link(id: string, label: string, active: boolean, duration?: number) {
    const a = document.createElement('a')
    a.href = '#' + id
    a.textContent = label
    if (duration) {
      a.dataset.duration = String(duration)
      a.title = `Автоматический спуск · ${duration} с`
    }
    if (active) a.setAttribute('aria-current', 'page')
    a.onclick = () => {
      if (location.hash === '#' + id) openView()
    }
    return a
  }

  function setPose(eye: Vector3, target: Vector3, up: Vector3) {
    camera.position.copy(eye)
    camera.up.copy(up)
    camera.lookAt(target)
    camera.updateMatrixWorld(true)
  }

  function teleport() {
    collision.reset()
    post.invalidateCloudHistory()
  }

  function freeFlight() {
    const probe = collision.nearestSurface()
    const meters = probe ? probe.altitude / meter : 500
    controller.setSpeed(Math.max(0.003, meters * 0.0002))
    node('autopilot').hidden = true
    controls.enabled = true
    data.state = 'ready'
    lastDisplay = 0
  }

  function manual() {
    if (data.state === 'running' || data.state === 'paused') freeFlight()
  }
  canvas.addEventListener('pointerdown', manual)
  canvas.addEventListener('wheel', manual, { capture: true })
  window.addEventListener('keydown', (event) => {
    if (event.target === ice || event.target === rock) return
    if (event.code === 'KeyH' && !event.repeat) hideHud(!node('hud').hidden)
    if (/^(Key[WASDRFQE]|Arrow(Left|Right|Up|Down))$/.test(event.code)) manual()
  }, true)

  node('pause').onclick = () => {
    const paused = data.state === 'running'
    data.state = paused ? 'paused' : 'running'
    node('pause').textContent = paused ? 'Продолжить' : 'Пауза'
    lastTime = performance.now()
    flightSpeed = 0
  }

  function displayTelemetry(now: number) {
    lastDisplay = now
    const surface = collision.nearestSurface()
    const altitude = surface ? surface.altitude / meter : null
    const speed = data.state === 'ready' ? controller.speed * 1000 : flightSpeed
    node('height').textContent = altitude === null ? '—' : units(altitude)
    node('speed').textContent = units(speed) + '/с'
    data.altitude = String(altitude)
    data.speed = String(speed)
  }

  function update(now: number) {
    if (data.state === 'running' && place && !document.hidden) {
      const dt = Math.min(0.05, Math.max(0, now - lastTime) / 1000)
      if (dt) {
        previous.copy(camera.position)
        progress.value = Math.min(1, progress.value + dt / place.duration)
        place.aim(progress.value)
        flightSpeed = previous.distanceTo(camera.position) / (dt * meter)
        if (progress.value >= 1) freeFlight()
      }
    }
    lastTime = now
    if (now - lastDisplay > 120 && node('loading').hidden) displayTelemetry(now)
    requestAnimationFrame(update)
  }

  async function visit(route: Route) {
    const ticket = ++generation
    data.state = 'loading'
    data.route = route.id
    progress.value = 0
    controls.enabled = false
    controller.stopFollowing()
    place = undefined
    node('autopilot').hidden = true
    node('loading').hidden = false
    node('retry').hidden = true
    node('status').textContent = worlds[route.body] + ' · ' + route.label + '…'
    node('sites').replaceChildren(...routes.filter((r) => r.body === route.body)
      .map((r) => link(r.id, r.label, route.id === r.id, r.duration)))
    const icy = Object.hasOwn(iceSites, route.body)
    const rocky = !icy && Object.hasOwn(proceduralSites, route.body)
    rock.value = rocky ? slug(route.body) + '/low' : ''
    rock.classList.toggle('active', rocky)
    ice.value = icy ? slug(route.body) + '/low' : ''
    ice.classList.toggle('active', icy)
    worldsNav.replaceChildren(...Object.entries(worlds)
      .filter(([body]) => !Object.hasOwn(iceSites, body) && !Object.hasOwn(proceduralSites, body))
      .map(([body, name]) => link(slug(body as Route['body']) + '/low', name, body === route.body)), catalogs)
    clock.setEpoch(route.epoch)
    await frame()
    await frame()
    if (ticket !== generation) return

    const matches = (object: Object3D) => object.model?.getAttribute('name') === route.body
    const object = observer.objects.find(matches)
    const radius = object?.model?.physicalObject?.getAttribute('radius')
    if (!object || !radius) throw new Error('Тело не найдено в текущей сцене.')
    const center = object.getWorldPosition(new Vector3())
    const showView = () => {
      displayTelemetry(performance.now())
      node('loading').hidden = true
      document.title = worlds[route.body] + ' · ' + route.label + ' · Titan Engine'
    }
    if ('phase' in route) {
      // Орбитальный вид не требует загрузки рельефа или подлёта к поверхности.
      const { eye, up } = atmospherePose(route, center, radius, camera)
      setPose(eye, center, up)
      teleport()
      await frame()
      if (ticket !== generation) return
      freeFlight()
      showView()
      return
    }

    // Сначала обычный подлёт, чтобы движок запросил высоты и материалы.
    const eye = center.clone().multiplyScalar(-1).setLength(toThreeJSUnits(radius + 40)).add(center)
    setPose(eye, center, new Vector3(0, 1, 0))
    teleport()
    const startTime = performance.now()
    findSurface: for (;;) {
      await frame()
      if (ticket !== generation) return
      const surface = observer.objects.find((o): o is TerrainSphere => o instanceof TerrainSphere && matches(o) && o.ready)
      if (surface) {
        const field = collectColliders([surface])[0]?.heightField
        if (!field) throw new Error('Карта высот недоступна.')
        const ground = (dir: Vector3) => flightSurface(field, dir)
        const aim = (t: number) => {
          const { eye, target, up } = coursePose(route, ground, t)
          setPose(surface.localToWorld(eye), surface.localToWorld(target), up.transformDirection(surface.matrixWorld))
        }
        aim(0)
        teleport()
        // Между пакетами воркера очередь временно пустеет. Ждём и смены
        // видимых патчей, и конца морфа. За это время на крутом склоне
        // консервативная граница могла отодвинуть камеру от нужной точки.
        let stable = 0
        while (stable < 8) {
          await frame()
          if (ticket !== generation) return
          if (!observer.objects.includes(surface)) continue findSurface
          stable = surface.settled ? stable + 1 : 0
          if (stable === 1) {
            aim(0)
            teleport()
          }
          if (performance.now() - startTime > 90000) throw new Error('Не удалось подготовить участок поверхности.')
        }
        if (route.duration) {
          place = { aim, duration: route.duration }
          lastTime = performance.now()
          flightSpeed = 0
          data.state = 'running'
          node('autopilot').hidden = false
          node('pause').textContent = 'Пауза'
        } else freeFlight()
        showView()
        return
      }
      if (performance.now() - startTime > 90000) throw new Error('Не удалось загрузить рельеф. Проверьте локальные карты высот.')
    }
  }

  function openView() {
    const route = selected()
    // The camera, observers and controller belong to one runtime. Re-enter
    // through start() only when the link actually changes the system.
    if ((route.rootId ?? 1) !== scenario?.rootId) {
      location.reload()
      return
    }
    void visit(route).catch(report)
  }
  window.addEventListener('hashchange', openView)
  canvas.addEventListener('webglcontextrestored', openView)
  requestAnimationFrame(update)
  openView()
}

void start().catch(report)
