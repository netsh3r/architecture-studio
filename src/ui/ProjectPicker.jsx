import React, { useState } from 'react'
import { beginScan } from './Scan.jsx'
import { FolderOpen, History, Waypoints, Plus, ChevronRight } from 'lucide-react'
import { projectId, request } from './store.jsx'

import { designKey, newDesign } from './design.mjs'

const recentKey = 'kontur.recent'
export const designId = location.hash.match(/^#design=([0-9a-f-]{36})$/)?.[1]
export function NewProject({ open, close }) {
  const [name, setName] = useState('')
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
      <label>
        Новый проект без кода
        <input
          autoFocus
          maxLength={64}
          placeholder="Название"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <button className="primary" disabled={!name.trim()}>
        Создать
      </button>
      {error && <p role="alert">{error}</p>}
    </form>
  ) : (
    <button onClick={close}>
      <Plus />
      Новый проект
    </button>
  )
}
export function Designs() {
  const docs = Object.keys(localStorage)
    .filter((key) => key.startsWith(designKey('')) && key !== designKey(designId))
    .flatMap((key) => {
      try {
        const { id, title } = JSON.parse(localStorage.getItem(key))
        return [{ id, title }]
      } catch {
        return []
      }
    })
  return docs.map((doc) => (
    <button
      key={doc.id}
      onClick={() => {
        location.hash = 'design=' + doc.id
      }}
    >
      <Waypoints />
      <span>
        {doc.title}
        <small>Проект без кода</small>
      </span>
      <ChevronRight />
    </button>
  ))
}

export function ProjectPicker({ start, close, report }) {
  const [creating, create] = useState(false)
  const [explain, setExplain] = useState(true)
  const [path, setPath] = useState('')
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const recent = JSON.parse(localStorage.getItem(recentKey) || '[]')

  async function openFolder(folder) {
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
      scan = beginScan(start)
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
      const key = 'kontur.analyze.' + project.id
      // Одноразовый выбор для этой загрузки. Исходники и список файлов остаются на сервере.
      sessionStorage.setItem(key, explain ? 'explain' : 'local')
      if (project.id === projectId) location.reload()
      else location.hash = 'project=' + project.id
    } catch (reason) {
      if (reason.name === 'AbortError') return
      if (scan) {
        start(null)
        report(reason.message)
      } else setError(reason.message)
    } finally {
      setProgress('')
    }
  }

  return (
    <fieldset className="projectPicker" disabled={!!progress}>
      <NewProject open={creating} close={() => create(true)} />
      <Designs />
      <AnalysisOption value={explain} change={setExplain} />
      <button className="primary" onClick={() => openFolder()}>
        <FolderOpen /> Выбрать папку в Finder
      </button>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          openFolder(path.trim())
        }}
      >
        <label>
          Или вставьте путь к проекту
          <input
            value={path}
            placeholder="~/Projects/…"
            onChange={(event) => setPath(event.target.value)}
          />
        </label>
        <button disabled={!path.trim()}>Открыть</button>
      </form>
      {typeof progress === 'string' && progress && <p role="status">{progress}</p>}
      {error && (
        <p role="alert" className="danger">
          {error}
        </p>
      )}
      <small>Код не запускается. Схема хранится отдельно от исходников.</small>
      {recent
        .filter((item) => item.id !== projectId)
        .map((item) => (
          <button key={item.id} title={item.root} onClick={() => openFolder(item.root)}>
            <History />
            <span>
              {item.name}
              <small>{item.root}</small>
            </span>
          </button>
        ))}
      {(projectId || designId) && (
        <button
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

export function AnalysisOption({ value, change }) {
  return (
    <label className="analysisOption">
      <input type="checkbox" checked={value} onChange={(e) => change(e.target.checked)} />
      <span>
        Объяснять связи с помощью ИИ
        <small>
          При запуске и раскрытии блоков Codex получит связи и фрагменты кода текущего уровня. Без
          этой опции анализ останется локальным.
        </small>
      </span>
    </label>
  )
}
