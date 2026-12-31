import React, { useEffect, useState } from 'react'
import { beginScan } from './Scan.jsx'
import { AIButton, buildModel, useAI } from './ModelPicker.jsx'
import { saveConnection, takeConnection } from './modelPreferences.mjs'
import { ProjectDate, ProjectSnapshot } from './ProjectSnapshot.jsx'
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  FolderOpen,
  History,
  Plus,
  ShieldCheck,
  Waypoints,
} from 'lucide-react'
import { projectId, request } from './store.jsx'

import { designKey, newDesign } from './design.mjs'

export const designId = location.hash.match(/^#design=([0-9a-f-]{36})$/)?.[1]

// При закрытии окна сохраняем только ввод и только до смены проекта или перезагрузки.
const pickerDraft = { path: '', name: '' }
function usePickerField(key) {
  const [value, setValue] = useState(pickerDraft[key])
  return [
    value,
    (text) => {
      pickerDraft[key] = text
      setValue(text)
    },
  ]
}

function NewProject({ open, toggle }) {
  const [name, setName] = usePickerField('name')
  const [error, fail] = useState('')
  function create(event) {
    event.preventDefault()
    try {
      const doc = newDesign(name.trim())
      localStorage.setItem(designKey(doc.id), JSON.stringify(doc))
      location.hash = 'design=' + doc.id
    } catch {
      fail('Браузер не смог сохранить проект. Проверьте свободное место.')
    }
  }
  return open ? (
    <form onSubmit={create} className="newDesign">
      <button type="button" onClick={toggle}>
        <ArrowLeft /> К выбору папки
      </button>
      <label htmlFor="design-name">Новый проект без кода</label>
      <div className="pickerField">
        <input
          autoFocus
          id="design-name"
          maxLength={64}
          placeholder="Название"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button className="primary" disabled={!name.trim()}>
          Создать
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>
  ) : (
    <button className="pickerNew" onClick={toggle}>
      <Plus /> Новый проект
    </button>
  )
}
function savedDesigns() {
  return Object.keys(localStorage)
    .filter((key) => key.startsWith(designKey('')) && key !== designKey(designId))
    .flatMap((key) => {
      try {
        const { id, title } = JSON.parse(localStorage.getItem(key))
        return [{ id, name: title }]
      } catch {
        return []
      }
    })
}

export function ProjectPicker({ start, close, report }) {
  const { build } = useAI()
  const [creating, create] = useState(false)
  const [explain, setExplain] = useState(false)
  const [depth, setDepth] = useState(2)
  const [path, setPath] = usePickerField('path')
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [selected, select] = useState()
  const [library, update] = useState([])
  const projects = [...library, ...savedDesigns()]

  useEffect(() => {
    const controller = new AbortController()
    request('/projects', { action: 'list' }, controller.signal)
      .then(update)
      .catch(() => {
        if (!controller.signal.aborted) setError('Не удалось загрузить список проектов.')
      })
    return () => controller.abort()
  }, [])

  async function inspectFolder(folder) {
    setError('')
    try {
      if (!folder) {
        setProgress('Выберите папку в Finder…')
        folder = (await request('/projects', { pick: true })).folder
        if (!folder) return
        setPath(folder)
      }
      setProgress('Проверяю сохранённые схемы…')
      const project = await request('/projects', { action: 'inspect', folder })
      const previous = project.pending || project.analysis
      setExplain(previous?.builder === 'architect')
      setDepth(previous?.depth || 2)
      select(project)
    } catch (reason) {
      setError(reason.message)
    } finally {
      setProgress('')
    }
  }

  async function openFolder(analyze) {
    const { id, root } = selected
    let scan
    try {
      close()
      if (analyze) {
        scan = beginScan(start, 350)
        const project = await request(
          '/projects',
          { folder: root, summaryOnly: true },
          scan.controller.signal,
          scan.progress,
        )
        if (scan.controller.signal.aborted) return
        if (project.id !== id) throw Error('Путь проекта изменился. Выберите папку заново.')
        localStorage.setItem('kontur.depth.' + id, String(depth))
        saveConnection(sessionStorage, id, explain ? build : null, project.restored)
      } else {
        takeConnection(sessionStorage, id)
      }
      const target = '#project=' + id
      if (location.hash === target) location.reload()
      else location.hash = target
    } catch (reason) {
      if (reason.name === 'AbortError') return
      start(null)
      report(reason.message)
    } finally {
      scan?.finish()
    }
  }

  if (selected) {
    return (
      <fieldset className="projectPicker">
        <ProjectSnapshot
          project={selected}
          levels={levels}
          back={() => select(null)}
          open={openFolder}
        >
          <AnalysisOption value={explain} change={setExplain} depth={depth} choose={setDepth} />
        </ProjectSnapshot>
      </fieldset>
    )
  }

  return (
    <fieldset className="projectPicker" disabled={!!progress}>
      <div className="pickerActions">
        {!creating && (
          <button className="primary" autoFocus onClick={() => inspectFolder()}>
            <FolderOpen />
            <span>
              Выбрать папку<span className="finderSuffix"> в Finder</span>
            </span>
          </button>
        )}
        <NewProject open={creating} toggle={() => create(!creating)} />
        {!creating && (
          <>
            <form
              className="pickerField"
              onSubmit={(event) => {
                event.preventDefault()
                inspectFolder(path.trim())
              }}
            >
              <input
                aria-label="Путь к папке проекта"
                value={path}
                placeholder="Путь к папке"
                onChange={(event) => setPath(event.target.value)}
              />
              <button disabled={!path.trim()}>
                Выбрать <ArrowRight />
              </button>
            </form>
            {progress && <p role="status">{progress}</p>}
            {error && <p role="alert">{error}</p>}
            <small>
              <ShieldCheck /> Код не запускается. Схема хранится отдельно от исходников.
            </small>
          </>
        )}
      </div>
      {projects.length > 0 && (
        <div className="pickerProjects">
          <h3>Мои проекты</h3>
          {projects.map(({ id, name, root, savedAt, analysis }) => (
            <button
              key={id}
              title={root || name}
              onClick={() => {
                if (root) inspectFolder(root)
                else location.hash = 'design=' + id
              }}
            >
              {root ? <History /> : <Waypoints />}
              <span>
                <span>{name}</span>
                <small>{root || 'Проект без кода'}</small>
                {analysis && (
                  <small>
                    {!analysis.at && 'Сохранено '}
                    <ProjectDate value={analysis.at || savedAt} />
                    {analysis.builder === 'architect' ? ' · Codex' : ' · Локально'}
                    {analysis.depth && ' · C' + analysis.depth}
                  </small>
                )}
              </span>
              <ChevronRight />
            </button>
          ))}
        </div>
      )}
      {(projectId || designId) && (
        <button
          className="pickerDemo"
          onClick={() => {
            location.hash = ''
          }}
        >
          <Waypoints /> Вернуться к демонстрации
        </button>
      )}
    </fieldset>
  )
}

const levels = [
  { label: 'Контекст', hint: 'Только общая схема. Блоки можно раскрыть вручную.' },
  { label: 'Сервисы', hint: 'До приложений и сервисов. Компоненты можно раскрыть вручную.' },
  { label: 'Компоненты', hint: 'До компонентов. Файлы можно открыть вручную.' },
  { label: 'Код', hint: 'Все уровни, включая файлы, классы и методы.' },
]

export function AnalysisOption({ value, change, depth, choose, previous }) {
  const selected = levels[depth - 1] || levels[1]
  return (
    <div className="analysisOptions">
      <fieldset className="depthChoice">
        <legend>Как построить архитектуру</legend>
        <div className="builderChoice">
          {[false, true].map((ai) => (
            <label key={String(ai)}>
              <input
                className="srOnly"
                type="radio"
                name="builder"
                checked={value === ai}
                onChange={() => change(ai)}
              />
              {ai ? 'С ИИ-архитектором' : 'Локально без ИИ'}
            </label>
          ))}
        </div>
        <small aria-live="polite">
          {value
            ? 'Codex получит пути, фрагменты кода и связи для сборки C1–C4. При выборе блока или строк он автоматически получит контекст для пояснения.'
            : 'Контур ищет связи по коду на этом компьютере. Модель не вызывается. Часть интеграций может остаться за пределами схемы.'}
        </small>
      </fieldset>
      {value && (
        <div>
          <AIButton summary />
          {previous && <small>Прошлая сборка · {buildModel(previous)}</small>}
        </div>
      )}
      {choose && (
        <fieldset className="depthChoice">
          <legend>Глубина пошагового разбора</legend>
          <div>
            {levels.map((level, i) => (
              <label key={level.label}>
                <input
                  className="srOnly"
                  type="radio"
                  name="depth"
                  value={i + 1}
                  checked={level === selected}
                  onChange={() => choose(i + 1)}
                />
                <strong>C{i + 1}</strong>
                {level.label}
              </label>
            ))}
          </div>
          <small aria-live="polite">{selected.hint}</small>
          <small>Контур всегда индексирует код локально, вплоть до методов.</small>
        </fieldset>
      )}
    </div>
  )
}
