import React, { useState } from 'react'
import { createPortal } from 'react-dom'
import { Assembly } from './Assembly.jsx'
import { FolderOpen, History, Waypoints } from 'lucide-react'
import { projectId, request } from './store.jsx'

const recentKey = 'kontur.recent'

export function ProjectPicker() {
  const [path, setPath] = useState('')
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const recent = JSON.parse(localStorage.getItem(recentKey) || '[]')

  async function openFolder(folder) {
    setError('')
    try {
      if (!folder) {
        setProgress('Выберите папку в Finder…')
        folder = (await request('/projects', { pick: true })).folder
        if (!folder) return
        setPath(folder)
      }
      const controller = new AbortController()
      const update = (step) => setProgress({ ...step, controller })
      update({ title: 'Проверяю папки', detail: folder })
      const project = await request('/projects', { folder }, controller.signal, update)
      if (controller.signal.aborted) return
      const others = recent.filter((item) => item.id !== project.id)
      sessionStorage.setItem('kontur.analyze.' + project.id, '1')
      localStorage.setItem(recentKey, JSON.stringify([project, ...others.slice(0, 5)]))
      if (project.id === projectId) location.reload()
      else location.hash = 'project=' + project.id
    } catch (reason) {
      if (reason.name !== 'AbortError') setError(reason.message)
    } finally {
      setProgress('')
    }
  }

  if (progress?.controller) {
    const player = { steps: [], job: progress, finish: () => setProgress('') }
    return createPortal(<Assembly player={player} />, document.body)
  }
  return (
    <fieldset className="projectPicker" disabled={!!progress}>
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
      {projectId && (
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
