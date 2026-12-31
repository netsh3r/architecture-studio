import { useEffect, useMemo, useRef, useState } from 'react'
import { projectId, request } from './store.jsx'
import { useAI } from './ModelPicker.jsx'
import { takeConnection } from './modelPreferences.mjs'
import { collapsedView, latestRequest, neighborhood, reconcileSelection } from './hierarchy.mjs'

export const initial = { selection: '', position: 0, all: false, playing: false }
export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

const viewKey = 'kontur.view.' + projectId
const laterKey = 'kontur.later.' + projectId
const ready = { ...initial, position: Infinity }

function restoreView() {
  try {
    const value = JSON.parse(localStorage.getItem(viewKey))
    if (typeof value?.scope === 'string' && Array.isArray(value.trail)) return value
  } catch {}
  return { scope: '@context', trail: [] }
}

export function useHierarchy(enabled, version, modelVersion, acceptedVersion) {
  const { build: architecture, remember } = useAI()
  const [view, setView] = useState()
  const [viewMode, switchView] = useState(
    () => (projectId && location.hash.split('&view=')[1]) || 'architecture',
  )
  const journeys = viewMode !== 'architecture'
  function setViewMode(mode) {
    if (mode !== 'architecture') {
      close()
      change({ playing: false })
    }
    switchView(mode)
    window.history.replaceState(
      null,
      '',
      '#project=' + projectId + (mode === 'architecture' ? '' : '&view=' + mode),
    )
  }
  const [dialog, show] = useState()
  const [error, fail] = useState('')
  const [busy, wait] = useState('')
  const [progress, update] = useState({})
  const [navigation] = useState(latestRequest)
  const [preview] = useState(latestRequest)
  const [background] = useState(latestRequest)
  const [state, setState] = useState(initial)
  const [changes, history] = useState([])
  const [saved] = useState(restoreView)
  const [deferred, defer] = useState(() => localStorage.getItem(laterKey))
  const [depth, setDepth] = useState(
    () => Number(localStorage.getItem('kontur.depth.' + projectId)) || 2,
  )
  const currentModel = useRef()
  const firstSession = useRef(false)
  const previewOrigin = useRef()
  const visited = useRef(new Map())
  const snapshot = view?.preview ? 'preview' : 'accepted'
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
  function load(
    scope,
    action = 'view',
    selected = '',
    ai = false,
    target = snapshot,
    {
      limit = depth,
      renew = false,
      version,
      proposal,
      expanded,
      regroup = false,
      settings = architecture,
    } = {},
  ) {
    if (busy === 'accept') return
    close()
    background.cancel()
    fail('')
    wait(action === 'connect' ? 'refresh' : action)
    update({ stage: 'folders' })
    const build = action === 'refresh' || action === 'connect'
    const builder = ai ? 'architect' : 'local'
    const accept = action === 'accept'
    if (view && !view.preview)
      visited.current.set(view.scope, { ...ready, selection: state.selection, all: state.all })
    const body = {
      scope,
      presented: view?.presented ?? saved.presented,
      expanded: expanded ?? (view ? view.canvas?.levels.map((l) => l.id) : saved.expanded),
      action: build ? 'refresh' : action,
      builder: build ? builder : undefined,
      depth: build ? limit : undefined,
      settings: build && ai ? settings : undefined,
      connecting: action === 'connect',
      version,
      signature: proposal?.signature,
      summaryOnly: true,
      snapshot: target,
      trail: view?.trail.map((n) => n.id) || saved.trail,
      token:
        proposal?.token ||
        (accept || (target === 'preview' && view?.preview && !renew)
          ? view.review.token
          : undefined),
    }
    return navigation.start(
      async (signal) => {
        const result = await request(
          '/hierarchy',
          body,
          signal,
          build
            ? (event) => {
                if (signal.aborted) return
                if (event.stage === 'architect') update(event)
                else update((old) => ({ ...old, ...event }))
              }
            : undefined,
        )
        signal.throwIfAborted()
        if (
          !regroup ||
          result.restored ||
          result.review ||
          Number(result.level[1]) > limit ||
          !result.nodes.some((n) => !n.planned) ||
          result.trail.some((n) => n.id === '@support')
        )
          return result
        update({ stage: 'ai', scope: result.scope })
        wait('analyze')
        try {
          const answer = await request(
            '/hierarchy',
            {
              action: 'analyze',
              settings: architecture,
              scope: result.scope,
              mode: 'auto',
              signature: result.signature,
              retry: true,
              expanded: body.expanded,
            },
            signal,
          )
          if (answer.analysis?.tableAreas)
            return {
              ...result,
              nodes: answer.nodes,
              links: answer.links,
              canvas: answer.canvas,
              tableIndex: answer.tableIndex,
              levelTitle: answer.levelTitle,
              analysis: answer.analysis,
              thread: answer.thread,
            }
          return { ...result, analysis: answer.analysis, thread: answer.thread }
        } catch (err) {
          signal.throwIfAborted()
          fail(err.message + ' Показываю локальный анализ.')
          return result
        }
      },
      (result) => {
        if (result.preview && !view?.preview) previewOrigin.current = view?.scope
        const focus = visited.current.get(result.scope)
        let next = focus || ready
        if (view?.scope === result.scope)
          next = reconcileSelection(view, result, { ...state, playing: false, position: Infinity })
        if (!view && result.scope === saved.scope)
          next = {
            ...ready,
            selection: result.nodes.some((n) => n.id === saved.selection) ? saved.selection : '',
            all: !!saved.all,
          }
        if (action === 'restore' || action === 'connect') firstSession.current = !result.restored
        if (
          !journeys &&
          firstSession.current &&
          !focus &&
          !result.review &&
          Number(result.level[1]) <= limit &&
          !reduced() &&
          ['restore', 'connect', 'view'].includes(action)
        )
          next = { ...initial, playing: true }
        if (selected) next = { ...ready, selection: selected, all: next.all }
        next = { ...next, highlight: undefined }
        next.revealed = [
          ...new Set([...(state.revealed || saved.revealed || []), next.selection].filter(Boolean)),
        ]
        const full = new Set(state.fullScopes || saved.fullScopes || [])
        if (!view && !saved.all) full.delete(saved.scope)
        if (view) {
          if (state.all) full.add(view.scope)
          else full.delete(view.scope)
        }
        next.fullScopes = [...full]
        if (full.has(result.scope)) next.all = true
        setState((old) => ({
          ...next,
          explain: action === 'view' && !version,
          code: !!version && !!old.code,
        }))
        // Восстановленный индекс мог быть записан раньше внешней правки плана.
        currentModel.current = action === 'restore' ? undefined : modelVersion
        if (result.architect?.settings) remember(result.architect.settings)
        if (result.depth) setDepth(result.depth)
        setView(result)
        proposal?.done()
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
    if (!['code', 'packet', 'destinations'].includes(action)) return
    preview.start(
      (signal) =>
        request(
          '/hierarchy',
          { scope: view.scope, signature: view.signature, snapshot, action, ...options },
          signal,
        ),
      (content) => show({ action, content, back, level: options.level }),
      (message) => show({ action, message, back }),
    )
  }

  useEffect(() => {
    if (!enabled) return
    if (!view) {
      const { builder, settings, refresh } = takeConnection(sessionStorage, projectId)
      const ai = builder === 'architect'
      let action = builder ? 'connect' : 'restore'
      if (refresh) action = 'refresh'
      load(saved.scope, action, '', ai, 'accepted', { settings })
    }
    return () => {
      navigation.cancel()
      background.cancel()
      preview.cancel()
      wait('')
      show(null)
      change({ playing: false })
    }
  }, [enabled])

  useEffect(() => {
    if (!view || view.preview) return
    try {
      localStorage.setItem(
        viewKey,
        JSON.stringify({
          scope: view.scope,
          presented: view.presented,
          trail: view.trail.map((n) => n.id),
          expanded: view.canvas?.levels.map((l) => l.id),
          revealed: state.revealed,
          fullScopes: state.fullScopes,
          selection: state.selection,
          all: state.all,
        }),
      )
    } catch {
      fail('Не удалось запомнить открытый блок в этом браузере.')
    }
  }, [
    view?.scope,
    view?.presented,
    view?.preview,
    view?.canvas,
    state.selection,
    state.all,
    state.revealed,
    state.fullScopes,
  ])

  useEffect(() => {
    if (
      !enabled ||
      busy ||
      !view ||
      !version ||
      (version === view.liveVersion &&
        currentModel.current === modelVersion &&
        (!acceptedVersion || acceptedVersion === view.acceptedVersion))
    )
      return
    background.start(
      (signal) =>
        request(
          '/hierarchy',
          {
            action: 'sync',
            snapshot: 'accepted',
            scope: view.scope,
            presented: view.presented,
            expanded: view.canvas?.levels.map((l) => l.id),
            trail: view.trail.map((n) => n.id),
          },
          signal,
        ),
      (next) => {
        const modelChanged = currentModel.current !== modelVersion
        currentModel.current = modelVersion
        if (
          view.preview &&
          next.review &&
          next.acceptedVersion === view.acceptedVersion &&
          !modelChanged
        ) {
          // Не подменяем открытое сравнение, пока пользователь читает его.
          setView({
            ...view,
            liveVersion: next.liveVersion,
            outdated: next.review.token !== view.review.token,
          })
          return
        }
        if (
          !modelChanged &&
          !view.preview &&
          next.signature === view.signature &&
          next.review?.token === view.review?.token
        ) {
          setView({
            ...view,
            liveVersion: next.liveVersion,
            workingSignature: next.workingSignature,
          })
          return
        }
        if (next.signature !== view.signature) visited.current.clear()
        if (next.signature !== view.signature || next.review?.token !== view.review?.token) {
          preview.cancel()
          show((old) =>
            ['code', 'packet', 'links', 'destinations'].includes(old?.action) ? null : old,
          )
        }
        setState((old) => reconcileSelection(view, next, old))
        setView(next)
      },
      fail,
    )
    return () => background.cancel()
  }, [
    enabled,
    busy,
    version,
    modelVersion,
    acceptedVersion,
    view?.scope,
    view?.liveVersion,
    view?.preview,
  ])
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
    change({
      selection,
      explain: !!selection,
      highlight: undefined,
      position: Infinity,
      playing: false,
      revealed: [...new Set([...(state.revealed || []), selection].filter(Boolean))],
    })
  }
  function collapse(frame) {
    const { scope, selection, expanded } = collapsedView(view, frame, state.selection)
    load(scope, 'view', selection, false, snapshot, { expanded })
  }
  return {
    view,
    journeys,
    viewMode,
    setViewMode,
    graph,
    state,
    change,
    pick,
    busy,
    error,
    dialog,
    close,
    back,
    cancel,
    inspect,
    changes,
    snapshot,
    depth,
    collapse,
    overview: (scope) => load(scope, 'view', '', false, snapshot, { expanded: [] }),
    regroup: () => load(view.scope, 'view', '', true, snapshot, { regroup: true, limit: 3 }),
    visit: (scope, selected) => load(scope, 'view', selected),
    locate: (scope, selected, version) =>
      load(scope, 'view', selected, false, view.review ? 'preview' : snapshot, {
        renew: true,
        version,
      }),
    review: (scope, selection = '') =>
      load(scope ?? view.scope, 'view', selection, false, 'preview', {
        renew: scope === undefined,
      }),
    accept: () => load(view.scope, 'accept', '', false, 'accepted'),
    applyPlan: (token, selected, done) =>
      load(view.scope, 'apply-plan', selected, false, snapshot, {
        proposal: { token, signature: view.signature, done },
      }),
    deferred: !!view?.review && view.review.token === deferred,
    later: () => {
      localStorage.setItem(laterKey, view.review.token)
      defer(view.review.token)
      if (view.preview) load(previewOrigin.current ?? view.scope, 'view', '', false, 'accepted')
    },
    reload: (ai = view?.builder === 'architect', limit = depth) => {
      setDepth(limit)
      localStorage.setItem('kontur.depth.' + projectId, String(limit))
      load(view?.scope ?? saved.scope, 'refresh', '', ai, 'accepted', { limit })
    },
    skip: () => {
      firstSession.current = false
      load(progress.scope ?? '@context', 'view', '', false)
    },
    clearError: () => fail(''),
    progress,
  }
}
