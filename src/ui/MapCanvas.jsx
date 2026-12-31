import React, { useEffect, useMemo, useState } from 'react'
import { buildModel, modelDescription, useAI } from './ModelPicker.jsx'
import {
  ArrowLeft,
  ArrowRight,
  GitCompareArrows,
  ChevronDown,
  ChevronRight,
  CodeXml,
  Download,
  RefreshCw,
  Search,
  X,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Pencil,
  PanelRight,
  Maximize2,
  Minimize2,
  LayoutGrid,
  Keyboard,
  Radio,
} from 'lucide-react'
import { projectId, request } from './store.jsx'
import { Canvas, StageFocus, Tool } from './Canvas.jsx'
import { fileLayout } from './fileLayout.mjs'
import { Review } from './Review.jsx'
import { ScanProgress } from './Scan.jsx'
import { download } from './Source.jsx'
import { edgeKey } from '../shared/graph.mjs'
import {
  buildSequence,
  frameAt,
  stepText,
  levelSummary,
  latestRequest,
  writingTarget,
  scopeTitle,
  shortName,
} from './hierarchy.mjs'
import {
  Connections,
  FocusExplanation,
  Inspect,
  Insight,
  Line,
  MapDialog,
  Outline,
  Ports,
  TableColumns,
} from './MapPanels.jsx'
import { Changes } from './Changes.jsx'
import { Discussion } from './Discussion.jsx'
import { MapSource, Divider } from './MapSource.jsx'
import { StageWorkspace } from './generation/StageWorkspace.jsx'
import '../styles/map.css'
import '../styles/code-map.css'
import { BusinessJourneys } from './BusinessJourneys.jsx'

// В проекте из описания направления известны только для блока целиком.
function DesignContext({ data }) {
  const parent = data.view.parents[0]
  if (!parent) return null
  function peers(side) {
    const items = parent.links.filter((l) => l[side] !== parent.id)
    const names = [...new Set(items.map((l) => l[side + 'Name']))]
    if (names.length)
      return (
        <button title={names.join(', ')} onClick={() => data.inspect('links', { parent, items })}>
          <span>{names[0]}</span>
          {names.length > 1 && ' +' + (names.length - 1)}
        </button>
      )
  }
  const inputs = peers('from'),
    outputs = peers('to')
  return (
    <div className="contextBar" aria-label="Связи верхнего уровня">
      {inputs}
      {inputs && <ArrowRight />}
      <button onClick={() => data.visit(parent.scope, parent.id)}>
        {parent.level} · <span>{parent.name}</span>
      </button>
      {outputs && <ArrowRight />}
      {outputs}
    </div>
  )
}

function FileNotes({ data }) {
  const { view } = data
  const [notes, show] = useState()
  const [error, fail] = useState('')
  const [reading, read] = useState(false)
  useEffect(() => {
    if (!reading) return
    const channel = latestRequest()
    channel.start(
      (signal) => request('/hierarchy', { action: 'file-notes', file: view.file }, signal),
      show,
      fail,
    )
    return () => channel.cancel()
  }, [reading, view.file, view.liveVersion])
  return (
    <section className="fileNotes">
      <button onClick={() => read(!reading)} aria-expanded={reading}>
        <CodeXml />
        Пояснения агента к файлу
      </button>
      {reading &&
        (error ? (
          <p role="alert">{error}</p>
        ) : !notes ? (
          <small>Ищу пояснения…</small>
        ) : !notes.length ? (
          <small>Для текущих строк файла пояснений агента пока нет.</small>
        ) : (
          notes.map((n) => (
            <div key={n.line}>
              <Line data={data} source={{ file: view.file, line: n.line }}>
                Строка {n.line}
              </Line>
              <p>{n.what}</p>
              {n.why && <p>{n.why}</p>}
              {n.goal && <p>{n.goal}</p>}
            </div>
          ))
        ))}
    </section>
  )
}

function OpenBlock({ data, plan }) {
  const block = plan.model.activeFrame
  if (!block || data.view.level === 'C2') return null
  return (
    <section className="openBlock" aria-label="Раскрытый блок">
      <small>
        {data.view.level} · {scopeTitle(data.view)}
      </small>
      <h2>{block.name}</h2>
      {data.view.tableIndex && <p>Сущностей · {data.view.tableCount}</p>}
      {block.shown < block.total && (
        <p>
          На схеме {block.shown} из {block.total}. Остальные доступны в списке ниже.
        </p>
      )}
      <Ports data={data} block={block} />
    </section>
  )
}

function BuildPanel({ data, plan, frame, position, running, choose, showCode }) {
  const { view, change, inspect } = data
  const last = plan.steps.length - 1
  const full = position === last
  const ref = frame.current?.items[0]?.refs[0]?.source
  const overview = view.canvas && !view.systemId && !data.state.selection
  const current = overview ? null : plan.graph.current
  const seek = (position) => change({ position, playing: false })
  return (
    <section className="mapSteps" aria-label="Построение схемы">
      {data.composer}
      {full && !showCode && <OpenBlock data={data} plan={plan} />}
      {view.file && !view.design && <FileNotes key={view.file + view.liveVersion} data={data} />}
      {last >= 0 && (
        <>
          {last > 0 && full && !showCode && (
            <button className="replaySteps" onClick={() => change({ position: 0, playing: true })}>
              <Play />
              Показать по шагам
            </button>
          )}
          {last > 0 && !full && (
            <div className="mapControls">
              <span>
                Шаг {position + 1} из {last + 1}
              </span>
              <Tool
                icon={SkipBack}
                label="Предыдущий шаг"
                disabled={!position}
                onClick={() => seek(position - 1)}
              />
              <Tool
                icon={running ? Pause : Play}
                label={running ? 'Пауза' : 'Продолжить'}
                onClick={() => change({ playing: !running })}
              />
              <Tool
                icon={SkipForward}
                label="Следующий шаг"
                disabled={full}
                onClick={() => seek(position + 1)}
              />
            </div>
          )}
          {last > 0 && !full && (
            <progress value={position + 1} max={last + 1} aria-label="Построено шагов" />
          )}
          <div className="mapNarration">
            <strong>{full ? levelSummary(view, plan) : stepText(view, frame)}</strong>
            {!full && ref && (
              <button className="stepRef" onClick={() => choose(edgeKey(frame.current))}>
                <CodeXml /> {ref.file}:{ref.line}
              </button>
            )}
            {!full && <button onClick={() => seek(Infinity)}>Показать целиком</button>}
            {full && !view.design && (view.level !== 'C4' || showCode) && (
              <small>
                {showCode
                  ? 'Нажмите на строку или выделите до 120 строк, чтобы увидеть пояснение.'
                  : view.tableCount
                    ? 'Схема собрана по исходникам проекта без подключения к базе.'
                    : view.methods
                      ? 'Откройте класс или нажмите на метод, чтобы увидеть код.'
                      : view.level === 'C1'
                        ? 'Откройте блок системы, чтобы увидеть приложения и сервисы.'
                        : 'Нажмите на блок для погружения. Нажмите на стрелку, чтобы увидеть основания связи.'}
              </small>
            )}
          </div>
          {full && !view.design && <ArchitectReport data={data} />}
          {view.analysis && <Insight data={data} full={full} />}
          {full && current && current.kind !== 'table' && (
            <section className="blockDetails">
              <button onClick={() => inspect('links', { id: current.id })}>
                <span>{current.name}</span>
                <ChevronRight />
              </button>
              {current.sourceName && !current.planned && (
                <small>В индексе · {current.sourceName}</small>
              )}
              {current.planned && <small>В плане · в коде не подтверждено</small>}
              {current.description && <p>{current.description}</p>}
              {current.delta !== 'removed' && <Line data={data} source={current.source} />}
              <button onClick={() => inspect('links', { id: current.id })}>
                Все связи блока · {plan.graph.links.length}
              </button>
            </section>
          )}
          {!view.tableCount && <Outline data={data} />}
          {!view.design && (
            <div className="scenarioPreview">
              <button type="button" onClick={() => data.setViewMode('journeys')}>
                Бизнес-сценарии <ChevronRight aria-hidden />
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

function MapDock({ data: source, mode, select, report, discussion, children }) {
  const { explanation } = useAI()
  const data = { ...source, explanationModel: explanation }
  const { dialog, view } = data
  const [automatic, setAutomatic] = useState(false)
  useEffect(() => {
    if (!data.following) setAutomatic(false)
  }, [data.following])
  const titles = {
    code: dialog?.content?.file || 'Исходный код',
    find: 'Поиск по проекту',
    packet: 'Данные для ИИ',
    destinations: dialog?.level === 'C3' ? 'Выберите приложение' : 'Выберите компонент',
  }
  const detail = titles[dialog?.action]
  const active = dialog?.action === 'links' ? 'links' : mode
  const catalog = !!view.tableCount && !detail && !dialog?.items && active !== 'changes'
  const selected = dialog?.id || data.state.selection
  const table = catalog && view.nodes.find((n) => n.kind === 'table' && n.id === selected)
  const modes = [
    ['build', view.design ? 'Описание' : 'Построение'],
    ['links', 'Связи'],
  ]
  if (!view.design) modes.push(['changes', 'Изменения'])
  return (
    <section className="mapDock" aria-label="Подробности схемы">
      <div className="dockTabs">
        {modes.map(([key, title]) => (
          <button key={key} aria-pressed={!detail && active === key} onClick={() => select(key)}>
            {title}
            {key === 'changes' && !!view.review && <i aria-hidden="true" />}
          </button>
        ))}
      </div>
      <div
        className="dockBody"
        key={detail || (active === 'changes' ? active : active + view.scope)}
      >
        {catalog && !table && <Outline data={data} />}
        {table && <TableColumns key={table.id} node={table} data={data} />}
        {!detail && active !== 'changes' && <FocusExplanation data={data} />}
        {detail ? (
          <>
            {!data.codeInCenter && (
              <div className="archLine">
                <h2>{detail}</h2>
                <Tool icon={X} label="Закрыть подробности" onClick={data.back || data.close} />
              </div>
            )}
            <Inspect data={data} report={report} />
          </>
        ) : active === 'links' ? (
          <Connections data={data} />
        ) : active === 'changes' ? (
          <Changes
            data={data}
            leave={() => select('build')}
            automatic={automatic}
            setAutomatic={setAutomatic}
          />
        ) : (
          children
        )}
      </div>
      {discussion}
    </section>
  )
}

function MovableGraph({
  collapse,
  visit,
  plan,
  position,
  choose,
  active,
  selection,
  routeMode,
  detail,
  storageKey,
  epoch,
  report,
}) {
  const [revision, move] = useState(0)
  const locations = useMemo(() => {
    try {
      return JSON.parse(localStorage.getItem(storageKey) || '{}')
    } catch {
      return {}
    }
  }, [storageKey, revision])
  const layout = useMemo(
    () => ({ ...plan.model, nodes: plan.model.nodes.map((n) => ({ ...n, ...locations[n.id] })) }),
    [plan.model, locations],
  )
  const frame = useMemo(
    () => frameAt({ ...plan, model: layout }, position),
    [layout, position, plan],
  )
  function save(next) {
    const saved = { ...locations }
    for (const node of next.nodes) {
      const frame = layout.frames?.find((f) => f.key === node.frameKey)
      const x = frame
        ? Math.max(frame.x + 5, Math.min(node.x, frame.x + frame.width - node.w - 5))
        : layout.frames && node.w
          ? layout.nodes.find((n) => n.id === node.id).x
          : node.x
      const y = frame
        ? Math.max(frame.y + frame.header, Math.min(node.y, frame.y + frame.height - node.h - 5))
        : node.y
      saved[node.id] = { x, y }
    }
    move(revision + 1)
    try {
      localStorage.setItem(storageKey, JSON.stringify(saved))
    } catch {
      report('Не удалось сохранить расположение блоков в браузере.')
    }
  }
  return (
    <>
      {detail && (
        <div className="fileOverview tools">
          <button type="button" onClick={() => choose('')}>
            <LayoutGrid aria-hidden /> Обзор
          </button>
        </div>
      )}
      <Canvas
        key={detail ? 'file' : 'map'}
        locked={!!detail}
        m={detail || frame}
        collapse={collapse}
        visit={visit}
        cameraKey={storageKey + (detail ? '.file.camera' : '.camera')}
        layout={detail || layout}
        plainLinks
        edit={save}
        sel={selection}
        routeMode={routeMode}
        epoch={epoch}
        pick={choose}
        active={active}
      >
        {(scale, legend) => (
          <>
            {scale}
            {legend}
          </>
        )}
      </Canvas>
      {!detail && !!Object.keys(locations).length && (
        <Tool
          className="resetLayout tools"
          icon={LayoutGrid}
          label="Вернуть автоматическую раскладку"
          onClick={() => {
            localStorage.removeItem(storageKey)
            move(revision + 1)
          }}
        />
      )}
    </>
  )
}

function reviewLabel(view, deferred) {
  if (view.outdated) return 'Новые изменения'
  if (view.preview) return 'Предпросмотр'
  return deferred ? 'Отложено' : 'Изменения'
}

export function MapLevel({ data, edit, report }) {
  const { view, state, change, inspect, busy, visit, dialog } = data
  const { selection, all, playing } = state
  const [suggestion, preview] = useState(null)
  const chatSelection =
    selection ||
    (view.level === 'C1' && view.nodes.some((n) => n.id === '@system') ? '@system' : '')
  const context = JSON.stringify([view.scope, chatSelection, view.signature, data.snapshot])
  const draft = suggestion?.context === context ? suggestion : null
  const followKey = 'kontur.follow.' + projectId
  const resume = !view.design && sessionStorage.getItem(followKey) === 'on'
  const [mode, setMode] = useState(resume ? 'changes' : 'build')
  const [pinned, pin] = useState()
  const [following, follow] = useState(resume)
  useEffect(() => {
    if (!view.design) sessionStorage.setItem(followKey, following ? 'on' : 'off')
  }, [following])
  const lastFollowed = React.useRef()
  const since = React.useRef(Date.now())
  const save = pinned ? data.changes?.find((row) => row.id === pinned) : data.changes?.[0]
  const editor = data.editorFocus
  const cursor =
    !pinned && editor && editor.version === view.liveVersion && editor.time > (save?.time || 0)
      ? editor
      : null
  const latest = cursor || save
  useEffect(() => {
    if (pinned && !data.changes.some((row) => row.id === pinned)) pin()
  }, [pinned, data.changes])
  const [recent, markRecent] = useState(false)
  useEffect(() => {
    const delay = (latest?.time || 0) + 8000 - Date.now()
    markRecent(delay > 0)
    if (delay > 0) {
      const timer = setTimeout(() => markRecent(false), delay)
      return () => clearTimeout(timer)
    }
  }, [latest?.id])
  const target = writingTarget(view, latest)
  const [alongside, split] = useState(resume)
  const [displayedRange, setDisplayedRange] = useState(null)
  const [manualRatio, resizeSplit] = useState()
  const [{ width, height }, measure] = useState({ width: innerWidth * 0.6, height: innerHeight })
  const vertical = width >= 740
  function fileMode(next) {
    split(next === 'split')
    change({ code: next === 'code', playing: false, position: Infinity })
  }
  const fileModes = !view.design && !draft && (view.file || following)
  const center = !fileModes ? 'map' : state.code ? 'code' : alongside ? 'split' : 'map'
  const showCode = center === 'code'
  const paired = center === 'split'
  const tracking = following && !!target && latest.time >= since.current
  const replay =
    tracking &&
    !view.outdated &&
    latest.file === view.file &&
    view.scope === target.scope &&
    (!target.selection || selection === target.selection)
      ? latest
      : null
  const generation = React.useContext(StageFocus)
  const [open, toggle] = useState(() => !generation && (innerWidth > 760 || !!view.design))
  const [wide, resize] = useState(false)
  function focusChange(id) {
    pin(id)
    lastFollowed.current = undefined
    since.current = 0
  }
  function track(enabled) {
    follow(enabled)
    focusChange()
    if (enabled) {
      toggle(true)
      fileMode('split')
      select('changes')
    }
  }
  useEffect(() => {
    if (data.journeys || !tracking || !open || busy || dialog || lastFollowed.current === latest.id)
      return
    lastFollowed.current = latest.id
    if (
      cursor &&
      view.scope === target.scope &&
      selection === target.selection &&
      !view.outdated &&
      (!view.review || view.preview)
    )
      return
    data.locate(target.scope, target.selection, latest.version)
  }, [data.journeys, tracking, open, busy, dialog, latest?.id, view.liveVersion])
  const stage = React.useRef()
  // В низком окне даём списку место при раскрытии. Ручной размер сохраняет приоритет.
  const expandList =
    paired && !vertical && height < 900 && all && view.methods && selection && !state.allRoutes
  const ratio = manualRatio ?? (expandList ? 75 : 50)
  const canvasWidth = paired && vertical ? (width * ratio) / 100 : width
  const canvasHeight = paired && !vertical ? (height * ratio) / 100 : height
  const narrow = canvasWidth < 740 ? 'small' : canvasWidth < 1300
  React.useLayoutEffect(() => {
    const onSize = () =>
      measure({
        width: stage.current.clientWidth,
        height: stage.current.clientHeight,
      })
    const observer = new ResizeObserver(onSize)
    observer.observe(stage.current)
    onSize()
    return () => observer.disconnect()
  }, [])
  const plan = useMemo(
    () =>
      draft
        ? buildSequence(
            { ...view, nodes: draft.nodes, links: draft.links },
            draft.focus,
            false,
            narrow,
          )
        : buildSequence(
            {
              ...view,
              revealed: state.revealed,
              fullScopes: state.fullScopes,
              highlight: state.highlight,
            },
            selection,
            all,
            narrow,
          ),
    [view, selection, all, draft, narrow, state.revealed, state.fullScopes, state.highlight],
  )
  const last = plan.steps.length - 1
  const position = showCode ? last : Math.min(last, state.position)
  const frame = useMemo(() => frameAt(plan, position), [plan, position])
  const { graph, focused } = plan
  const shown = useMemo(
    () =>
      focused
        ? new Set([...plan.model.nodes, ...(plan.model.frames || [])].map((n) => n.id))
        : null,
    [plan, focused],
  )
  const running = playing && !showCode && position < last && !dialog && !busy && mode === 'build'
  useEffect(() => {
    if (!running) return
    const timer = setTimeout(() => {
      if (document.hidden) return change({ playing: false })
      change({ position: position + 1 === last ? Infinity : position + 1 })
    }, 4700)
    return () => clearTimeout(timer)
  }, [running, position, plan])
  useEffect(() => {
    if (dialog && !['refresh', 'index'].includes(dialog.action)) toggle(true)
  }, [dialog])
  const selectedCatalog = view.nodes.some((node) => node.id === selection && node.tableCount)
  useEffect(() => {
    if (selectedCatalog) return
    if (state.explain && (view.scope?.startsWith('file:') || selection)) toggle(true)
  }, [state.explain, view.scope, selection, selectedCatalog])
  useEffect(() => {
    if (mode !== 'build' || showCode) change({ playing: false, position: Infinity })
  }, [mode, view.scope, showCode])
  useEffect(() => {
    if (busy === 'refresh') setMode('build')
  }, [busy])
  const previous = view.trail.at(-2)
  const full = position === last
  function choose(id, bus) {
    if (busy) return
    if (!id) {
      if (state.highlight || (full && view.canvas && selection && !draft)) {
        if (dialog?.action === 'links') data.close()
        data.pick('')
      }
      return
    }
    if (state.highlight && bus) change({ highlight: undefined, selection: '' })
    if (bus) {
      if (bus.ends) {
        return inspect('links', {
          title: bus.title,
          boundary: 'outputs',
          items: bus.edges.flatMap((e) => e.items),
        })
      }
      const name = frame.nodes.find((n) => n.id === bus.owner).name
      return inspect('links', {
        id: bus.owner,
        boundary: bus.incoming ? 'inputs' : 'outputs',
        title: (bus.incoming ? 'Входящие' : 'Исходящие') + ' · ' + name,
        items: bus.edges.flatMap((e) => e.items),
      })
    }
    const edge =
      frame.edges.find((e) => edgeKey(e) === id) ||
      (full && plan.model.allEdges?.find((e) => edgeKey(e) === id))
    if (edge) {
      const local = view.nodes.some((n) => n.id === edge.source) ? edge.source : edge.target
      return inspect('links', { id: local, items: edge.items })
    }
    const node = frame.nodes.find((n) => n.id === id)
    if (!node) return
    if (draft) return toggle(true)
    if (!view.design && !node.outside && node.delta !== 'removed') {
      // Открытие панели до загрузки таблиц сдвигает карточку из-под курсора.
      const opensBranch = node.contextSystem || node.child
      if (!node.tableCount && !opensBranch) toggle(true)
      if (mode === 'changes') select('build')
    }
    if (node.parentScope !== undefined) {
      if (node.expandable || (node.kind === 'file' && !node.body && !node.planned))
        return visit(node.child || node.originalId || id)
      if (node.depth >= 0) return visit(node.parentScope, node.originalId || id)
      const items = plan.model.connections.filter((l) => l.from === id || l.to === id)
      return inspect('links', { parent: { ...node, scope: node.parentScope, level: 'C1' }, items })
    }
    if (node.delta === 'removed') return select('changes')
    if (node.outside) return node.source ? inspect('code', node.source) : select('changes')
    if (node.expandable || (node.kind === 'file' && !node.body && !node.planned))
      return visit(node.child || node.id)
    data.pick(node.id)
    if (following) follow(false)
    inspect('links', { id })
  }
  const active =
    !full && frame.step
      ? { ids: frame.step.added, lines: frame.step.lines }
      : replay
        ? {
            ids: target.selection ? [target.selection] : [],
            writing: cursor ? undefined : target.selection || view.scope,
          }
        : {
            ids: data.fresh || [],
            highlight: state.highlight,
          }
  const review = React.useContext(Review)
  const showDetail =
    full &&
    !showCode &&
    !draft &&
    !review &&
    !active.highlight &&
    !replay &&
    !view.design &&
    (state.allRoutes === undefined ? plan.model.focusRoutes : !state.allRoutes)
  const detail = useMemo(
    () => showDetail && fileLayout(plan.model, selection, canvasWidth, canvasHeight, all),
    [showDetail, plan.model, selection, canvasWidth, canvasHeight, all],
  )
  const hiddenRows = detail && detail.activeFrame.shown < view.nodes.length
  function exportMap() {
    if (data.exportMap) return data.exportMap()
    request('/hierarchy', { action: 'export', signature: view.signature, snapshot: data.snapshot })
      .then((map) => download('architecture-index.json', JSON.stringify(map)))
      .catch((err) => report(err.message))
  }
  function select(key) {
    if (busy) return
    if (key !== 'changes') follow(false)
    data.close()
    setMode(key)
    if (key !== 'build') change({ playing: false })
  }
  const levelTitle = scopeTitle(view)
  const entityLabel = !open && view.tableCount ? 'Сущности · ' + view.tableCount : ''
  const panelLabel = open ? 'Скрыть подробности' : 'Открыть подробности'
  const selected = graph.current
  const trail = view.trail
  const pathRef = React.useRef()
  React.useLayoutEffect(() => {
    const path = pathRef.current
    const reveal = () => {
      path.scrollLeft = path.scrollWidth
    }
    const observer = new ResizeObserver(reveal)
    observer.observe(path)
    reveal()
    return () => observer.disconnect()
  }, [view.scope])
  const storageKey =
    (plan.model.frames ? 'kontur.branches.' + narrow : 'kontur.layout.') +
    JSON.stringify([
      projectId || view.design,
      ...(draft ? [draft.token] : []),
      plan.model.frames?.map((f) => f.key) || view.scope,
      paired,
      !plan.model.frames && (focused || plan.expanded) ? selected?.id : '',
      plan.expanded ? 'all' : 0,
    ])
  return (
    <div
      className={'mapLevel' + (open ? ' withDock' : '') + (open && wide ? ' wideDock' : '')}
      data-catalog={!!view.tableCount}
      data-level={view.level}
      data-catalog-selected={selectedCatalog || undefined}
      aria-label="Схема"
      inert={!!data.journeys}
      style={{ visibility: data.journeys ? 'hidden' : undefined }}
    >
      <div className="mapBar">
        {previous && (
          <Tool
            icon={ArrowLeft}
            label={'Вернуться · ' + previous.name}
            onClick={() =>
              data.collapse && plan.model.activeFrame
                ? data.collapse(plan.model.activeFrame)
                : visit(previous.id)
            }
          />
        )}
        <div className="mapPath" aria-label="Путь по схеме" ref={pathRef}>
          {trail.map((n, i) =>
            !i && !view.design && trail.length > 1 ? null : (
              <React.Fragment key={n.id}>
                {i > (view.design ? 0 : 1) && <ChevronRight />}
                {i === trail.length - 1 ? (
                  <strong title={levelTitle + ' · ' + n.name} aria-current="location">
                    <b>{view.level}</b>
                    {i ? shortName(n.name) : levelTitle}
                  </strong>
                ) : (
                  <button title={n.name} onClick={() => visit(n.id)}>
                    {shortName(n.name)}
                  </button>
                )}
              </React.Fragment>
            ),
          )}
          {view.planOnly && (
            <span
              className="planBadge"
              title="Архитектура в плане. В подключённой папке пока только документация."
            >
              Без кода
            </span>
          )}
        </div>
        {fileModes && (
          <div className="fileModes" role="group" aria-label="Вид файла">
            {Object.entries({ map: 'Схема', split: 'Рядом', code: 'Код' }).map(([key, label]) => (
              <button
                key={key}
                aria-pressed={key === center}
                title={key === 'split' ? 'Схема и код одновременно' : label}
                onClick={() => fileMode(key)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {!view.design && (
          <Tool icon={Search} label="Поиск по всему проекту" onClick={() => inspect('find')} />
        )}
        <Tool icon={Download} label="Скачать схему и связи в JSON" onClick={exportMap} />
        {edit && <Tool icon={Pencil} label="Редактировать схему" onClick={edit} />}
        {!view.design && (
          <button
            type="button"
            className="followCode"
            aria-pressed={following}
            aria-label={following ? 'Остановить слежение' : 'Следить за изменениями'}
            title={
              following
                ? 'Остановить переходы к новым правкам'
                : 'Печать кода · следить за изменениями и переходить к месту правки'
            }
            disabled={!!busy && !following}
            onClick={() => track(!following)}
          >
            {following ? <Radio /> : <Keyboard />}
            <span>
              {!following ? (
                <>
                  Следить<span className="followDetail"> за изменениями</span>
                </>
              ) : pinned ? (
                'На паузе'
              ) : cursor && tracking ? (
                'VS Code'
              ) : recent && tracking && latest.added ? (
                'Печатает'
              ) : (
                'Слежу за кодом'
              )}
            </span>
          </button>
        )}
        {view.review && (
          <button
            className={'openReview' + (data.deferred && !view.preview ? ' deferred' : '')}
            onClick={() => {
              follow(false)
              toggle(true)
              select('changes')
              if (!view.preview || view.outdated) data.review()
            }}
            title="Посмотреть изменения"
            aria-label={reviewLabel(view, data.deferred) + ' ' + (view.review.files.length || '')}
          >
            <GitCompareArrows />
            <span>{reviewLabel(view, data.deferred)}</span>{' '}
            {!!view.review.files.length && <b>{view.review.files.length}</b>}
          </button>
        )}
        {!view.design && !view.preview && (
          <button
            aria-label="Проверить проект"
            title="Проверить проект"
            onClick={() => inspect('refresh')}
          >
            <RefreshCw />
            {!view.review && <span>Проверить проект</span>}
          </button>
        )}
        {open && (
          <Tool
            className="dockSize"
            icon={wide ? Minimize2 : Maximize2}
            label={wide ? 'Сузить панель' : 'Расширить панель'}
            aria-pressed={wide}
            onClick={() => resize(!wide)}
          />
        )}
        <button
          type="button"
          className={entityLabel ? 'catalogToggle' : undefined}
          disabled={!!busy}
          aria-label={entityLabel || panelLabel}
          title={panelLabel}
          aria-expanded={open}
          onClick={() => {
            if (open) follow(false)
            toggle(!open)
          }}
        >
          <PanelRight aria-hidden />
          {entityLabel}
        </button>
      </div>
      <div
        className={'mapStage' + (paired ? ' paired' : '')}
        ref={stage}
        data-vertical={vertical || undefined}
        style={{ '--ratio': ratio + '%' }}
      >
        {view.design && <DesignContext data={data} />}
        {!showCode && (
          <div className="levelGraph">
            {!!plan.model.nodes.length ? (
              <MovableGraph
                collapse={data.collapse || ((frame) => visit(frame.scope, frame.id))}
                visit={visit}
                storageKey={storageKey}
                plan={plan}
                position={position}
                choose={choose}
                active={active}
                routeMode={{ all: state.allRoutes, setAll: (allRoutes) => change({ allRoutes }) }}
                detail={detail}
                selection={
                  draft?.focus ||
                  selection ||
                  (!view.canvas && (focused || plan.expanded) ? selected?.id : '')
                }
                epoch={storageKey}
                report={report}
              />
            ) : (
              <div className="mapEmpty">
                {view.design ? (
                  <button
                    onClick={() => {
                      select('build')
                      toggle(true)
                    }}
                  >
                    Описать блок «{trail.at(-1).name}»
                  </button>
                ) : view.methods ? (
                  <>
                    <span>Нет распознанных методов.</span>
                    <Line data={data} source={{ file: view.file, line: 1 }} />
                  </>
                ) : (
                  <button onClick={() => visit('@support')}>Открыть тесты и материалы</button>
                )}
              </div>
            )}
            {draft && (
              <div className="mapScope tools">
                <button onClick={() => toggle(true)}>Предпросмотр плана</button>
              </div>
            )}
            {!draft &&
              !showCode &&
              !!selected &&
              view.nodes.length > 1 &&
              (focused || hiddenRows || all) && (
                <div className="mapScope tools">
                  <button
                    onClick={() => {
                      change({ all: !all, playing: false, position: Infinity })
                    }}
                  >
                    {all
                      ? 'Только основные'
                      : (view.tableCount
                          ? 'Все таблицы'
                          : view.level === 'C4' && !view.design
                            ? view.methods
                              ? view.className
                                ? 'Все методы'
                                : 'Все объявления'
                              : 'Все файлы'
                            : 'Все блоки') +
                        ' · ' +
                        (view.tableCount || view.nodes.length)}
                  </button>
                </div>
              )}
          </div>
        )}
        {paired && <Divider vertical={vertical} ratio={ratio} resize={resizeSplit} />}
        {(showCode || paired) && (
          <MapSource data={data} row={replay} onDisplay={setDisplayedRange} />
        )}
      </div>
      {open && (
        <MapDock
          data={{
            ...data,
            fileMode,
            codeInCenter: !!displayedRange && dialog?.content === displayedRange,
            following,
            pinned,
            pin: focusChange,
            track,
            cursor: tracking && cursor,
            boundary: plan.model.activeFrame,
            shown,
            connections: plan.model.connections,
          }}
          mode={mode}
          select={select}
          report={report}
          discussion={
            !view.design && (
              <Discussion
                key={context}
                data={data}
                context={context}
                selection={chatSelection}
                draft={draft}
                preview={preview}
                stopFollow={() => follow(false)}
                report={report}
              />
            )
          }
        >
          <BuildPanel
            showCode={showCode}
            data={{ ...data, shown }}
            plan={plan}
            frame={frame}
            position={position}
            running={running}
            choose={choose}
          />
        </MapDock>
      )}
      {data.error && (
        <div role="alert" className="mapNotice">
          {data.error}
          <Tool icon={X} label="Скрыть сообщение" onClick={data.clearError} />
        </div>
      )}
    </div>
  )
}

function ArchitectReport({ data }) {
  const [open, toggle] = useState(false)
  const result = data.view.architect
  if (!result)
    return (
      <section className="archInsight">
        <small>Локальный разбор без ИИ</small>
        <button className="architectChoice" onClick={() => data.inspect('refresh', { ai: true })}>
          Проверить с ИИ-архитектором <ChevronRight aria-hidden />
        </button>
      </section>
    )
  const reads = result.queries.filter((q) => q.tool === 'read' && q.file && q.count)
  const finalModel = buildModel(result)
  const fileCount = new Set(reads.map((row) => row.file)).size
  return (
    <section className="archInsight">
      <button aria-expanded={open} onClick={() => toggle(!open)}>
        ИИ-архитектор · запросов к индексу {result.queries.length}
        {open ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
      </button>
      <small>Итоговая сборка · {finalModel}</small>
      {open && (
        <>
          {result.runs?.map((run) => {
            if (modelDescription(run) === finalModel) return null
            return (
              <small key={run.phase}>
                Этап {run.phase} · {modelDescription(run)}
              </small>
            )
          })}
          <p>{result.summary}</p>
          {result.notes?.map((note, i) => (
            <section key={i}>
              <strong>
                {note.kind === 'question' ? 'Нужно проверить' : 'Предварительный вывод'}
              </strong>
              <p>{note.text}</p>
              <Line data={data} source={note.source} />
            </section>
          ))}
          <small>Строк в выборке · {result.locations}</small>
          <p>ИИ предложил маршрутов HTTP · {result.http}</p>
          {result.issues.length > 0 && <strong>Что ещё проверить</strong>}
          {result.issues.filter(Boolean).map((text, i) => (
            <p key={i}>{text}</p>
          ))}
          {fileCount > 0 && <strong>Файлы, которые читал ИИ · {fileCount}</strong>}
          {reads.map(({ file, line }, i) => (
            <Line key={i} data={data} source={{ file, line: Math.max(1, line) }} />
          ))}
        </>
      )}
    </section>
  )
}

export function MapCanvas({ browser, data, edit, report }) {
  const { view, dialog, busy, error, progress, cancel, skip, reload } = data
  if (!view && !busy && error)
    return (
      <div className="mapEmpty" role="alert">
        {error}
        <button onClick={() => reload(true)}>Повторить с ИИ-архитектором</button>
        <button onClick={() => reload(false)}>Построить программно</button>
        <button onClick={edit}>Открыть сохранённую схему</button>
      </div>
    )
  return (
    <>
      <StageWorkspace browser={browser} hidden={data.journeys}>
        {view && (
          <MapLevel
            data={data.journeys && dialog ? { ...data, dialog: null } : data}
            report={report}
            edit={edit}
          />
        )}
      </StageWorkspace>
      {view && <BusinessJourneys data={data} />}
      {(!view || busy === 'analyze' || busy === 'refresh') && (
        <div className="mapLoading">
          <div>
            <ScanProgress
              job={
                busy === 'analyze' || busy === 'refresh'
                  ? progress
                  : { title: 'Открываю схему', detail: 'Восстанавливаю рабочее место' }
              }
            />
            {busy === 'analyze' ? (
              <button onClick={skip}>Показать локальную схему</button>
            ) : (
              <button onClick={cancel}>Отменить</button>
            )}
          </div>
        </div>
      )}
      {dialog && <MapDialog data={data} />}
    </>
  )
}
