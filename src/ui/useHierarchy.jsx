import { useEffect, useMemo, useRef, useState } from 'react'
import { projectId, request } from './store.jsx'
import { latestRequest, neighborhood, reconcileSelection } from './hierarchy.mjs'

export const initial = { selection: '', position: 0, all: false, playing: false }
export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export function useHierarchy(enabled, version, modelVersion) {
  const [view, setView] = useState()
  const [dialog, show] = useState()
  const [error, fail] = useState('')
  const [busy, wait] = useState('')
  const [progress, update] = useState({})
  const [explain, enable] = useState(false)
  const [navigation] = useState(latestRequest)
  const [preview] = useState(latestRequest)
  const [background] = useState(latestRequest)
  const [state, setState] = useState(initial)
  const [changes, history] = useState([])
  const [fresh, mark] = useState([])
  const currentModel = useRef()
  const visited = useRef(new Map())
  const graph = useMemo(() => view && neighborhood(view, state.selection), [view, state.selection])
  function change(fields) {
    setState((old) => ({ ...old, ...fields }))
  }
  function close() {
    preview.cancel()
    show(null)
  }
  function cancel() {
    navigation.cancel()
    wait('')
    if (!view) fail('Анализ остановлен.')
  }
  function load(scope, action = 'view', selected = '', ai = explain) {
    close()
    background.cancel()
    fail('')
    wait(action)
    update({ stage: 'folders' })
    const refresh = action === 'refresh'
    if (view) visited.current.set(view.scope, { ...state, playing: false })
    const body = { scope, action, summaryOnly: true }
    return navigation.start(
      async (signal) => {
        const result = await request(
          '/hierarchy',
          body,
          signal,
          refresh
            ? (event) => {
                if (!signal.aborted) update((old) => ({ ...old, ...event }))
              }
            : undefined,
        )
        signal.throwIfAborted()
        if (
          !ai ||
          !result.nodes.some((n) => !n.planned) ||
          result.trail.some((n) => n.id === '@support') ||
          (result.analysis && !refresh)
        )
          return result
        update({ stage: 'ai', scope: result.scope })
        wait('analyze')
        try {
          return await request(
            '/hierarchy',
            {
              action: 'analyze',
              scope: result.scope,
              mode: 'auto',
              signature: result.signature,
              retry: refresh,
            },
            signal,
          )
        } catch (err) {
          signal.throwIfAborted()
          fail(err.message + ' Показываю локальный анализ.')
          return result
        }
      },
      (result) => {
        if (refresh) visited.current.clear()
        const saved = visited.current.get(result.scope)
        setState(
          selected
            ? { ...initial, selection: selected, position: Infinity }
            : saved || { ...initial, playing: !reduced() },
        )
        currentModel.current = modelVersion
        mark([])
        setView(result)
      },
      fail,
      () => wait(''),
    )
  }
  function back() {
    preview.cancel()
    show(dialog?.back || null)
  }
  function inspect(action, options = {}) {
    const back = action === 'code' && dialog?.action === 'links' ? dialog : null
    change({ playing: false })
    preview.cancel()
    show({ action, ...options, back })
    if (action !== 'code' && action !== 'packet') return
    preview.start(
      (signal) =>
        request(
          '/hierarchy',
          { scope: view.scope, signature: view.signature, action, ...options },
          signal,
        ),
      (content) => show({ action, content, back }),
      (message) => show({ action, message, back }),
    )
  }
  useEffect(() => {
    if (!enabled) return
    if (!view) {
      const key = 'kontur.analyze.' + projectId
      const ai = sessionStorage.getItem(key) === 'explain'
      sessionStorage.removeItem(key)
      enable(ai)
      load('@context', 'view', '', ai)
    }
    return () => {
      navigation.cancel()
      preview.cancel()
      wait('')
      show(null)
      change({ playing: false })
    }
  }, [enabled])

  useEffect(() => {
    if (
      !enabled ||
      busy ||
      !view ||
      !version ||
      (version === view.version && currentModel.current === modelVersion)
    )
      return
    background.start(
      (signal) =>
        request(
          '/hierarchy',
          { action: 'sync', scope: view.scope, trail: view.trail.map((n) => n.id) },
          signal,
        ),
      (next) => {
        currentModel.current = modelVersion
        const known = new Set(view.nodes.map((n) => n.id))
        const added = next.nodes.filter((n) => !known.has(n.id)).map((n) => n.id)
        if (next.signature !== view.signature || added.length) mark(added)
        if (next.signature !== view.signature) {
          visited.current.clear()
          preview.cancel()
          show((old) => (['code', 'packet', 'links'].includes(old?.action) ? null : old))
        }
        setState((old) => reconcileSelection(view, next, old))
        setView(next)
      },
      fail,
    )
    return () => background.cancel()
  }, [enabled, busy, version, modelVersion, view?.scope, view?.version])
  useEffect(() => {
    if (!enabled || !version) return
    const channel = latestRequest()
    channel.start(
      (signal) => request('/hierarchy', { action: 'changes' }, signal),
      (result) => history(result.changes),
      fail,
    )
    return () => channel.cancel()
  }, [version, enabled])

  function pick(selection) {
    change({ selection, position: Infinity, all: false, playing: false })
  }
  return {
    view,
    graph,
    state,
    change,
    pick,
    busy,
    error,
    dialog,
    explain,
    close,
    back,
    cancel,
    inspect,
    fresh,
    changes,
    visit: (scope, selected) => load(scope, 'view', selected),
    locate: (scope, selected) => load(scope, 'view', selected, false),
    reload: (ai = false) => {
      enable(ai)
      load('@context', 'refresh', '', ai)
    },
    skip: () => {
      enable(false)
      load(progress.scope ?? '@context', 'view', '', false)
    },
    clearError: () => fail(''),
    progress,
  }
}
