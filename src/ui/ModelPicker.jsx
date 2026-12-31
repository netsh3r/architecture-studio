import React, { createContext, useContext, useEffect, useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { projectId, request } from './store.jsx'
import { SheetDialog } from './SheetDialog.jsx'
import { activeModels, changedModels, preferenceKey, readPreferences } from './modelPreferences.mjs'

const labels = {
  none: 'Не задана',
  minimal: 'Минимальная',
  low: 'Низкая',
  medium: 'Средняя',
  high: 'Высокая',
  xhigh: 'Очень высокая',
  max: 'Максимальная',
  ultra: 'Ультра',
  persistent: 'Постоянная',
}

export function effortDescription(effort) {
  const label = labels[effort]
  return label ? label + ' (' + effort + ')' : effort || 'автоматически'
}

export function modelDescription({ engine, effort }) {
  const model = engine || 'Модель по умолчанию'
  return model + ' · Глубина рассуждения — ' + effortDescription(effort)
}

export function buildModel(result) {
  const final = result.runs?.find((run) => run.phase === 3)
  if (final) return modelDescription(final)
  if (result.settings)
    return 'CLI не подтвердил параметры. Запрошено — ' + modelDescription(result.settings)
  return 'Модель и глубина не записаны'
}

function useModelCatalog() {
  const [catalog, setCatalog] = useState()
  useEffect(() => {
    const controller = new AbortController()
    request('/models', undefined, controller.signal)
      .then(setCatalog)
      .catch(() => setCatalog([]))
    return () => controller.abort()
  }, [])
  return catalog
}

export function AnswerModel({ runtime, settings }) {
  if (!runtime && settings) return <small>Запрошено · {modelDescription(settings)}</small>
  if (!runtime)
    return <small>Codex не сообщил модель и глубину рассуждения для этого ответа.</small>
  return <small>Ответ · {modelDescription(runtime)}</small>
}

const AIContext = createContext(null)

export function useAI() {
  return useContext(AIContext)
}

export function AIProvider({ children }) {
  const [preferences, update] = useState(() => readPreferences(localStorage, projectId))
  const [previous, remember] = useState()
  const [trigger, show] = useState(null)
  const models = activeModels(preferences, previous)
  const open = (event) => show(event.currentTarget)

  useEffect(() => {
    let pending = false
    // Новая модель пояснений может запустить разбор выделения. Ждём возвращения к проекту.
    function syncPreferences() {
      if (!pending || document.hidden) return
      pending = false
      update(readPreferences(localStorage, projectId))
    }

    function onStorage(event) {
      if (event.storageArea !== localStorage || event.key !== preferenceKey) return
      pending = true
      syncPreferences()
    }

    window.addEventListener('storage', onStorage)
    document.addEventListener('visibilitychange', syncPreferences)
    return () => {
      window.removeEventListener('storage', onStorage)
      document.removeEventListener('visibilitychange', syncPreferences)
    }
  }, [])

  function close() {
    show(null)
    requestAnimationFrame(() => trigger?.focus({ preventScroll: true }))
  }

  function save(draft, changes) {
    const next = readPreferences(localStorage, projectId)
    for (const role of changes) next.overrides[role] = draft[role]
    localStorage.setItem(preferenceKey, JSON.stringify(next.overrides))
    update(next)
    close()
  }

  return (
    <AIContext.Provider value={{ ...models, remember, open }}>
      {children}
      {trigger && <AISettings current={models} save={save} close={close} />}
    </AIContext.Provider>
  )
}

export function AIButton({ summary = false }) {
  const { build, open } = useAI()
  const choice = [build.engine, build.effort].filter(Boolean).join(' · ')
  return (
    <button
      type="button"
      className="aiOpen"
      title="Настройки ИИ"
      aria-label={summary ? undefined : 'Настройки ИИ'}
      aria-description={summary ? modelDescription(build) : undefined}
      aria-haspopup="dialog"
      onClick={open}
    >
      <SlidersHorizontal aria-hidden />
      <span>Настройки ИИ</span>
      {summary && <small>{choice || 'Авто'}</small>}
    </button>
  )
}

const sections = [
  ['build', 'Сборка архитектуры', 'Анализ проекта и схема'],
  ['explanation', 'Пояснения', 'Блоки, файлы, строки и правки'],
  ['chat', 'Чат', 'Вопросы и правки в диалоге'],
]

function available(catalog, { engine, effort }) {
  if (!engine) return !effort
  const model = catalog.find((item) => item.id === engine)
  return model && (!effort || model.levels.includes(effort))
}

function modelHint(catalog, draft) {
  if (catalog?.length === 0) return 'Список моделей недоступен. Можно выбрать «По умолчанию».'
  if (sections.some(([role]) => !draft[role].engine))
    return 'Чтобы задать глубину рассуждения, сначала выберите модель.'
  return 'Новые настройки применятся к следующим запросам.'
}

function AISettings({ current, save, close }) {
  const catalog = useModelCatalog()
  const [initial] = useState(current)
  const [draft, edit] = useState(current)
  const [error, fail] = useState('')
  const changes = changedModels(initial, draft)
  const valid = catalog && changes.every((role) => available(catalog, draft[role]))

  function apply() {
    try {
      save(draft, changes)
    } catch {
      fail('Не удалось сохранить настройки в браузере.')
    }
  }

  return (
    <SheetDialog title="Настройки ИИ" className="aiSettings" close={close}>
      <p>Изменения действуют для всех проектов в этом браузере.</p>
      {!catalog && <p role="status">Загружаю модели Codex…</p>}
      {catalog &&
        sections.map(([role, name, hint]) => (
          <div className="aiRole" role="group" aria-label={name} key={role}>
            <div>
              <strong>{name}</strong>
              <small>{hint}</small>
            </div>
            <ModelPicker
              catalog={catalog}
              {...draft[role]}
              select={(engine, effort) => {
                edit({ ...draft, [role]: { engine, effort } })
              }}
            />
          </div>
        ))}
      <small>{modelHint(catalog, draft)}</small>
      {error && <p role="alert">{error}</p>}
      <div className="row">
        <button onClick={close}>Отмена</button>
        <button className="primary" disabled={!changes.length || !valid} onClick={apply}>
          Применить
        </button>
      </div>
    </SheetDialog>
  )
}

function ModelPicker({ catalog, engine, effort, select }) {
  const model = catalog.find((item) => item.id === engine)
  const unavailableLevel = effort && !model?.levels.includes(effort)
  return (
    <div className="fields">
      <label>
        <span>Модель Codex</span>
        <select value={engine || ''} onChange={(e) => select(e.target.value, '')}>
          <option value="">По умолчанию</option>
          {engine && !model && (
            <option disabled value={engine}>
              {engine} · недоступна
            </option>
          )}
          {catalog.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>Глубина рассуждения</span>
        <select disabled={!model} value={effort} onChange={(e) => select(engine, e.target.value)}>
          <option value="">Автоматически</option>
          {unavailableLevel && (
            <option disabled value={effort}>
              {effort} · недоступно
            </option>
          )}
          {model?.levels.map((level) => (
            <option key={level} value={level}>
              {labels[level] || level}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}
