import React, { useState } from 'react'
import { beginScan } from './Scan.jsx'
import { AIButton, buildModel, useAI } from './ModelPicker.jsx'
import { saveConnection } from './modelPreferences.mjs'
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

const recentKey = 'kontur.recent'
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
  const recent = JSON.parse(localStorage.getItem(recentKey) || '[]')
  const projects = [...recent.filter((item) => item.id !== projectId), ...savedDesigns()]

  async function openFolder(folder, fromHistory = false) {
    setError('')
    let scan
    try {
      if (!folder) {
        setProgress('Выберите папку в Finder…')
        folder = (await request('/projects', { pick: true })).folder
        if (!folder) return
        setPath(folder)
      }
      close()
      scan = beginScan(start, 350)
      const { controller, progress } = scan
      const project = await request(
        '/projects',
        { folder, summaryOnly: true },
        controller.signal,
        progress,
      )
      if (controller.signal.aborted) return
      const others = recent.filter((item) => item.id !== project.id)
      localStorage.setItem(recentKey, JSON.stringify([project, ...others.slice(0, 5)]))
      // При повторном открытии показываем принятую схему вместе с её режимом.
      // Не запускаем фоновую сборку из-за начального положения переключателя.
      if (!project.restored || (!fromHistory && explain)) {
        localStorage.setItem('kontur.depth.' + project.id, String(depth))
        saveConnection(sessionStorage, project.id, !fromHistory && explain ? build : null)
      }
      if (project.id === projectId) location.reload()
      else location.hash = 'project=' + project.id
    } catch (reason) {
      if (reason.name === 'AbortError') return
      if (scan) {
        start(null)
        report(reason.message)
      } else setError(reason.message)
    } finally {
      scan?.finish()
      setProgress('')
    }
  }

  return (
    <fieldset className="projectPicker" disabled={!!progress}>
      <div className="pickerActions">
        {!creating && (
          <button className="primary" autoFocus onClick={() => openFolder()}>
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
                openFolder(path.trim())
              }}
            >
              <input
                aria-label="Путь к папке проекта"
                value={path}
                placeholder="Путь к папке"
                onChange={(event) => setPath(event.target.value)}
              />
              <button disabled={!path.trim()}>
                Открыть <ArrowRight />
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
      {!creating && (
        <AnalysisOption value={explain} change={setExplain} depth={depth} choose={setDepth} />
      )}
      {projects.length > 0 && (
        <div className="pickerProjects">
          <h3>Мои проекты</h3>
          <small>Откроется сохранённая схема. Пересобрать её можно в самом проекте.</small>
          {projects.map(({ id, name, root }) => (
            <button
              key={id}
              title={root || name}
              onClick={() => {
                if (root) openFolder(root, true)
                else location.hash = 'design=' + id
              }}
            >
              {root ? <History /> : <Waypoints />}
              <span>
                <span>{name}</span>
                <small>{root || 'Проект без кода'}</small>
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
