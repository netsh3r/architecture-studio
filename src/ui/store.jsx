import { useEffect, useLayoutEffect, useReducer, useRef } from 'react'
import { followArchitecture } from './architecture-sync.mjs'
import { validate } from '../shared/model.mjs'
import { reconcile } from '../shared/reconcile.mjs'
import { rememberRemoval } from '../shared/exclusions.mjs'
export const projectId = location.hash.match(/^#project=([a-f0-9]{20})(?:&view=(?:journeys|bpmn))?$/)?.[1]
window.addEventListener('hashchange', () => location.reload())
export async function request(url, body, signal, progress) {
  const res = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(projectId && url !== '/projects' ? { 'X-Kontur-Project': projectId } : {}),
    },
    body: body ? JSON.stringify({ ...body, progress: progress && true }) : undefined,
    signal,
  })
  if (progress && res.headers.get('Content-Type')?.includes('ndjson')) {
    let tail = ''
    for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
      const lines = (tail + chunk).split('\n')
      tail = lines.pop()
      for (const line of lines) {
        const event = JSON.parse(line)
        if (event.error) throw Error(event.error)
        if (event.result) return event.result
        progress(event)
      }
    }
    throw Error('Связь с анализатором прервалась. Повторите анализ.')
  }
  const data = await res.json()
  if (!res.ok) throw Object.assign(Error(data.error || 'Ошибка сервера'), { status: res.status })
  return data
}
export function useStudio(locked = false) {
  const s = useRef({ past: [], future: [], epoch: 0 }).current
  const [, draw] = useReducer((v) => v + 1, 0)
  function readPending() {
    if (s.pendingRead && !s.dirty && !s.locked && !s.reading) pull()
  }
  async function pull() {
    if (s.dirty || s.locked || s.reading) {
      s.pendingRead = true
      return
    }
    s.pendingRead = false
    s.reading = true
    const version = s.version
    try {
      const data = await request('/model')
      if (s.dirty || s.locked || s.version !== version) {
        s.pendingRead = true
        return
      }
      if (s.version !== data.version) {
        if (s.model) {
          s.past = [...s.past.slice(-99), s.model]
          s.future = []
        }
        Object.assign(s, data)
        s.saved = data.model
        s.epoch++
        draw()
      } else if (s.snapshotRevision !== data.snapshotRevision) {
        s.snapshotRevision = data.snapshotRevision
        draw()
      }
      if (s.error) {
        s.error = ''
        draw()
      }
    } catch (e) {
      s.error = e.message
      draw()
    } finally {
      s.reading = false
      readPending()
    }
  }
  useLayoutEffect(() => {
    s.locked = locked
    readPending()
  }, [locked])
  useEffect(() => followArchitecture(projectId, pull), [])
  useEffect(() => {
    const warn = (e) => {
      if (s.dirty) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])
  async function flush() {
    if (s.writing || !s.dirty) return
    s.writing = true
    s.error = ''
    draw()
    try {
      let retried = false
      while (s.dirty) {
        const model = s.model
        try {
          const generated = s.generated
          const saved = await request('/save', { version: s.version, model, generated: !!generated })
          if (generated === s.generated) delete s.generated
          s.version = saved.version
          s.saved = model
          s.dirty = s.model !== model
        } catch (error) {
          if (error.status !== 409 || retried) throw error
          retried = true
          const latest = await request('/model')
          s.model = reconcile(s.saved, s.model, latest.model)
          s.version = latest.version
          s.saved = latest.model
          s.past = [latest.model]
          s.future = []
        }
      }
    } catch (e) {
      s.error = e.message
    } finally {
      s.writing = false
      readPending()
      draw()
    }
  }
  function edit(model, mode = 'edit') {
    validate(model)
    if (projectId && mode === 'edit') {
      const exclusions = rememberRemoval(model, s.model, model)
      if (exclusions.length || model.exclusions) model = { ...model, exclusions }
    }
    if (mode === 'undo') {
      s.future.push(s.model)
      s.past.pop()
    } else {
      s.past = [...s.past.slice(-99), s.model]
    }
    if (mode === 'redo') s.future.pop()
    else if (mode === 'edit' || mode === 'generated') s.future = []
    if (mode === 'generated') s.generated = model
    s.model = model
    s.dirty = true
    draw()
    flush()
  }
  return {
    s,
    edit,
    flush,
    reload: () => {
      s.dirty = false
      s.version = null
      pull()
    },
  }
}
