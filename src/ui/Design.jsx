import React, { useState, useMemo, useEffect, useRef } from 'react'
import {
  PanelLeft,
  FolderOpen,
  Moon,
  Sun,
  Waypoints,
  Sparkles,
  Undo2,
  ChevronRight,
} from 'lucide-react'
import {
  designView,
  designLevels,
  designKey,
  designModel,
  addFlow,
  commitLevel,
  undoLevel,
} from './design.mjs'
import { designId, ProjectPicker } from './ProjectPicker.jsx'
import { AIButton, useAI } from './ModelPicker.jsx'
import { request } from './store.jsx'
import { SheetDialog } from './SheetDialog.jsx'
import { Tool } from './Canvas.jsx'
import { MapLevel } from './MapCanvas.jsx'
import { AutoTextarea } from './Controls.jsx'
import { initial, reduced } from './useHierarchy.jsx'
import { latestRequest, neighborhood } from './hierarchy.mjs'
import { download } from './Source.jsx'
import { Assembly } from './Assembly.jsx'

const key = designKey(designId)
function read() {
  try {
    return JSON.parse(localStorage.getItem(key))
  } catch {
    return null
  }
}

function Description({ doc, view, save, busy, setBusy, report, replay }) {
  const { build } = useAI()
  const [generation] = useState(latestRequest)
  const { scope, depth, trail } = view
  const model = designModel(doc, scope)
  const layer = doc.levels[scope] || { model }
  const text = layer.draft || ''
  const { hint, example } = designLevels[depth]
  useEffect(
    () => () => {
      generation.cancel()
      setBusy(false)
    },
    [],
  )
  function apply(result) {
    const next = commitLevel(doc, scope, result, text)
    save(next)
    replay()
  }
  function draw() {
    try {
      apply({ model: addFlow(model, text) })
    } catch (error) {
      report(error.message)
    }
  }
  function generate() {
    setBusy(true)
    report('')
    generation.start(
      (signal) =>
        request(
          '/suggest',
          {
            model,
            request: text,
            review: true,
            engine: build.engine,
            effort: build.effort,
            drawing: { level: view.level, type: view.levelTitle, path: trail.map((n) => n.name) },
          },
          signal,
        ),
      apply,
      report,
      () => setBusy(false),
    )
  }
  const linked = /→|->/.test(text)
  const canUndo =
    layer.history?.length &&
    !layer.model.nodes.some(
      (n) =>
        doc.levels[scope + '/' + n.id] &&
        !layer.history.at(-1).model.nodes.some((m) => m.id === n.id),
    )
  return (
    <section className="description">
      <h2>{trail.at(-1).name}</h2>
      <label>
        {hint}
        <AutoTextarea
          value={text}
          onChange={(e) =>
            save({
              ...doc,
              levels: { ...doc.levels, [scope]: { ...layer, draft: e.target.value } },
            })
          }
          maxLength={4000}
          disabled={!!busy}
          placeholder={'Например, ' + example}
          rows={3}
        />
      </label>
      {busy ? (
        <button
          onClick={() => {
            generation.cancel()
            setBusy(false)
          }}
        >
          Строю схему… Отменить
        </button>
      ) : (
        <>
          <button className={linked ? 'primary' : ''} disabled={!text.trim()} onClick={draw}>
            {linked ? 'Построить цепочку' : 'Добавить блок по имени'}
          </button>
          <button className={linked ? '' : 'primary'} disabled={!text.trim()} onClick={generate}>
            <Sparkles />
            Построить с ИИ
          </button>
          <small>
            Стрелки и отдельные названия работают локально. По кнопке с ИИ Codex получит описание,
            путь и текущий уровень.
          </small>
        </>
      )}
      {!!canUndo && !busy && (
        <button
          onClick={() => {
            save(undoLevel(doc))
            replay()
          }}
        >
          <Undo2 />
          Отменить последнее добавление
        </button>
      )}
      {layer.description && (
        <details>
          <summary>Последнее описание</summary>
          <p>{layer.description}</p>
        </details>
      )}
    </section>
  )
}

export function Design() {
  const [doc, setDoc] = useState(read)
  const [job, start] = useState(null)
  const [show, open] = useState(false)
  const [side, drawer] = useState(false)
  const [dark, theme] = useState(() => localStorage.theme === 'dark')
  const [error, report] = useState('')
  const [busy, setBusy] = useState(false)
  const [state, set] = useState({ ...initial, position: Infinity })
  const [dialog, inspect] = useState()
  const [unsaved, warn] = useState(false)
  const revision = useRef(localStorage.getItem(key))
  const view = useMemo(() => doc && designView(doc), [doc])
  const graph = useMemo(() => view && neighborhood(view, state.selection), [view, state.selection])
  useEffect(() => {
    document.documentElement.dataset.theme = localStorage.theme = dark ? 'dark' : 'light'
  }, [dark])
  useEffect(() => {
    if (!unsaved) return
    const protect = (e) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', protect)
    return () => window.removeEventListener('beforeunload', protect)
  }, [unsaved])
  if (!doc)
    return (
      <main className="loading">
        Проект не найден в этом браузере. <a href="/">Открыть Контур</a>
      </main>
    )
  function save(next) {
    setDoc(next)
    try {
      if (revision.current !== localStorage.getItem(key))
        throw Error('Проект открыт и изменён в другом окне.')
      const raw = JSON.stringify(next)
      localStorage.setItem(key, raw)
      revision.current = raw
      report('')
      warn(false)
    } catch {
      warn(true)
      report(
        'Не удалось сохранить проект. Проверьте другие окна или свободное место и скачайте копию JSON.',
      )
    }
  }
  function visit(id, selection = '') {
    if (busy) return report('Дождитесь построения или отмените его.')
    const scope = id === 'root' || id.startsWith('root/') ? id : view.scope + '/' + id
    if (!doc.levels[scope] && !view.nodes.some((n) => n.child === scope && n.expandable)) return
    const model = designModel(doc, scope)
    save({
      ...doc,
      scope,
      levels: { ...doc.levels, [scope]: doc.levels[scope] || { model, draft: '' } },
    })
    inspect(null)
    drawer(false)
    set({ ...initial, selection, position: Infinity })
  }
  const change = (fields) => set((old) => ({ ...old, ...fields }))
  const data = {
    view,
    graph,
    state,
    change,
    visit,
    error,
    busy,
    clearError: () => report(''),
    dialog,
    inspect: (action, fields) => {
      if (busy) return
      change({ playing: false })
      inspect({ action, ...fields })
    },
    close: () => inspect(null),
    pick: (selection) => set({ ...initial, selection, position: Infinity }),
    composer: (
      <Description
        doc={doc}
        view={view}
        save={save}
        report={report}
        busy={busy}
        setBusy={setBusy}
        replay={() => set({ ...initial, playing: !reduced() })}
      />
    ),
    exportMap: () => download(doc.title + '.json', JSON.stringify(doc, null, 2)),
  }
  function tree(scope, depth) {
    if (depth > 4) return null
    const nodes = doc.levels[scope]?.model.nodes
    if (!nodes) return null
    return nodes.map((node) => {
      const child = scope + '/' + node.id
      const has = !!doc.levels[child]
      return (
        <React.Fragment key={child}>
          <button
            aria-current={view.scope === child}
            style={{ paddingLeft: depth * 12 + 8 }}
            onClick={() => visit(has ? child : scope, has ? '' : node.id)}
          >
            <span>{node.name}</span>
            {has && <ChevronRight />}
          </button>
          {has && tree(child, depth + 1)}
        </React.Fragment>
      )
    })
  }
  return (
    <div className={'app canvasApp designApp' + (side && innerWidth > 1000 ? ' railClosed' : '')}>
      <header>
        <div className="brand">
          <Waypoints />
          <strong>Контур</strong>
          <Tool icon={PanelLeft} label="Панель проекта" onClick={() => drawer(!side)} />
        </div>
        <strong>Схема</strong>
        <i />
        <small className="status">{unsaved ? 'Не сохранено' : 'Сохранено в браузере'}</small>
        <AIButton />
        <Tool
          icon={dark ? Sun : Moon}
          label={dark ? 'Светлая тема' : 'Тёмная тема'}
          onClick={() => theme(!dark)}
        />
      </header>
      {side && <button className="veil" aria-label="Скрыть панель" onClick={() => drawer(false)} />}
      <aside className={side ? 'visible' : ''}>
        <button className="projectName" onClick={() => visit('root')}>
          <span>{doc.title}</span>
        </button>
        <button disabled={busy || unsaved} onClick={() => open(true)}>
          <FolderOpen />
          Открыть проект
        </button>
        <h2>Структура проекта</h2>
        <div className="scanList">
          <button aria-current={view.scope === 'root'} onClick={() => visit('root')}>
            C1 · Контекст
          </button>
          {tree('root', 1)}
        </div>
      </aside>
      <main className="sheet">
        <MapLevel key={view.scope} data={data} report={report} />
      </main>
      {show && (
        <SheetDialog title="Открыть проект" close={() => open(false)}>
          <ProjectPicker start={start} close={() => open(false)} report={report} />
        </SheetDialog>
      )}
      {job && <Assembly player={{ job, finish: () => start(null) }} />}
    </div>
  )
}
