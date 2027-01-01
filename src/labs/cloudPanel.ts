import { sliderFill } from '@titanui/utils/helpers'
import type { CloudView } from './jupiter-clouds/CloudFlight'
import './cloudPanel.scss'

interface CloudControls {
  setView(view: CloudView): void
  setQuality(quality: 'low' | 'medium' | 'high'): void
  setCloudsEnabled(enabled: boolean): void
  setSunAngle(degrees: number): void
}

const region = `
  <label class="titan-field">
    <span class="titan-field-label">Участок</span>
    <select class="titan-input titan-select" id="form-view" disabled>
      <option value="" selected disabled>Выбрать район</option>
      <option value="A">А · Кучевые</option><option value="B">Б · Слоисто-кучевые</option>
      <option value="V">В · Перистые</option><option value="G">Г · Два яруса</option>
      <option value="clear">Ясно</option><option value="overcast">Пасмурно</option>
    </select>
  </label>`

const distances = `
  <details class="titan-details distance-controls">
    <summary class="titan-label">Расстояние появления</summary>
    <p class="titan-hint">Расстояние до облачного слоя, км</p>
    <label class="titan-field">
      <span class="titan-field-label">Полный объём</span>
      <input class="titan-input" id="cloud-full-distance" type="number" min="0" max="99999" value="100" step="10" disabled />
    </label>
    <label class="titan-field">
      <span class="titan-field-label">Отключение вдали</span>
      <input class="titan-input" id="cloud-cutoff-distance" type="number" min="1" max="100000" value="1000" step="10" disabled />
    </label>
  </details>`

/** Standalone lab pages share TitanUI's native controls without loading React or the simulation UI. */
export function mountCloudPanel(root: HTMLElement, planet: 'earth' | 'jupiter', signal: AbortSignal) {
  const earth = planet === 'earth'
  const name = earth ? 'Земля' : 'Юпитер'
  const views: Record<CloudView, string> = {
    orbit: 'Орбита',
    approach: 'Переход',
    above: 'Над облаками',
    inside: earth ? 'Между ярусами' : 'Внутри слоя',
    below: earth ? 'В нижнем слое' : 'Под облаками'
  }

  root.innerHTML = `
    <div class="cloud-viewport"></div>
    <section class="cloud-panel titan-container overlay" aria-label="Управление облаками${earth ? ' Земли' : ''}">
      <span class="corner tl"></span><span class="corner tr"></span>
      <span class="corner bl"></span><span class="corner br"></span>
      <div class="cloud-heading">
        <a class="titan-label" href="./">← TitanEngine</a>
        <span class="titan-hint">Эксперимент · ${earth ? '02' : '01'}</span>
      </div>
      <details class="cloud-controls" open>
        <summary class="titan-label"><h1>${name}<span> · Объёмные облака</span></h1></summary>
        <div class="cloud-scroll">
          <p class="titan-hint description">${earth
            ? 'Нижние облака на высоте 1–4 км, перистые на 8–12 км. Выберите район и высоту для полёта.'
            : 'С орбиты видны пояса Юпитера. Вблизи проявляются верхние полосы, облачные башни и нижний ярус.'}</p>
          <div class="view-buttons" role="group" aria-label="Положение камеры">
            ${Object.entries(views).map(([view, label]) => `
              <button class="titan-button" type="button" data-view="${view}" aria-pressed="${view === 'orbit'}" disabled>${label}</button>
            `).join('')}
          </div>
          ${earth ? region : ''}
          <label class="titan-toggle">
            <input class="titan-toggle-input" id="clouds-enabled" type="checkbox" checked disabled />
            <span class="titan-toggle-track"><span class="titan-toggle-thumb"></span></span>
            <span class="titan-toggle-label">Облака</span>
          </label>
          <label class="titan-field">
            <span class="titan-field-label">Качество</span>
            <select class="titan-input titan-select" id="${earth ? 'quality' : 'cloud-quality'}" disabled>
              <option value="low">Низкое</option><option value="medium" selected>Среднее</option><option value="high">Высокое</option>
            </select>
          </label>
          ${earth ? '' : distances}
          <span id="cloud-detail" class="titan-hint">Подготовка объёма…</span>
          <div class="titan-field">
            <div class="titan-field-label">
              <label for="sun-angle">Солнце</label>
              <output class="titan-field-value" id="sun-value" for="sun-angle" aria-hidden="true"></output>
            </div>
            <input class="titan-slider" id="sun-angle" type="range" min="${earth ? -180 : 0}" max="${earth ? 180 : 120}"
              value="35" step="1" disabled />
          </div>
          <div class="titan-divider"></div>
          <div class="telemetry">
            <div><span class="titan-label">Высота</span><span id="altitude">—</span></div>
            <div><span class="titan-label">Кадр</span><span id="frame-time">—</span></div>
          </div>
          <p class="titan-hint flight-help">Перетаскивание — обзор · WASD — полёт<br>
            Q/E — вниз/вверх · Shift — быстрее<br>Колесо — вперёд/назад</p>
          <p class="titan-hint credits">Облака · Takram<br>Атмосфера и LUT · TitanEngine</p>
        </div>
      </details>
    </section>
    <div class="cloud-status titan-alert" role="status">${earth ? 'Загрузка карт Земли…' : 'Подготовка атмосферы и облаков…'}</div>
  `

  const sun = root.querySelector<HTMLInputElement>('#sun-angle')!
  const output = root.querySelector<HTMLOutputElement>('#sun-value')!
  const updateSun = () => {
    const { percent } = sliderFill(sun.valueAsNumber, Number(sun.min), Number(sun.max), Number(sun.min))
    sun.style.setProperty('--titan-value', `${percent}%`)
    output.value = sun.value + '°'
    sun.setAttribute('aria-valuetext', output.value)
  }
  updateSun()

  return function connect(lab: CloudControls) {
    const options = { signal }
    const forms = root.querySelector<HTMLSelectElement>('#form-view')
    const buttons = root.querySelectorAll<HTMLButtonElement>('[data-view]')
    for (const button of buttons) {
      button.addEventListener('click', () => {
        if (forms) forms.value = ''
        lab.setView(button.dataset.view as CloudView)
        buttons.forEach(other => other.setAttribute('aria-pressed', String(other === button)))
      }, options)
    }
    const clouds = root.querySelector<HTMLInputElement>('#clouds-enabled')!
    clouds.addEventListener('change', () => lab.setCloudsEnabled(clouds.checked), options)
    const quality = root.querySelector<HTMLSelectElement>('#quality, #cloud-quality')!
    quality.addEventListener('change', () => {
      lab.setQuality(quality.value as 'low' | 'medium' | 'high')
    }, options)
    sun.addEventListener('input', () => {
      updateSun()
      lab.setSunAngle(sun.valueAsNumber)
    }, options)
    root.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>('button, input, select')
      .forEach(control => { control.disabled = false })
  }
}
