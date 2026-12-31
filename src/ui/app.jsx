import React, { useEffect, useMemo, useRef, useState } from 'react'
import { observedGraph } from '../diagram/observed.mjs'
import { createRoot } from 'react-dom/client'
import {
  Waypoints,
  Plus,
  ChevronDown,
  PanelLeft,
  Undo2,
  Redo2,
  Moon,
  Sun,
  Unplug,
  Workflow,
  Braces,
  FolderCode,
  MessageSquare,
  Check,
  LayoutGrid,
  X,
  FolderOpen,
  RefreshCw,
  Maximize2,
} from 'lucide-react'
import '@xyflow/react/dist/style.css'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/cyrillic-400.css'
import '@fontsource/ibm-plex-sans/latin-500.css'
import '@fontsource/ibm-plex-sans/cyrillic-500.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource/ibm-plex-sans/cyrillic-600.css'
import '@fontsource/ibm-plex-mono/latin-400.css'
import '@fontsource/ibm-plex-mono/cyrillic-400.css'
import '../styles/style.css'
import { Badge, Tool } from './Canvas.jsx'
import { BusDock, useBusDock } from './ConnectionBus.jsx'
import { Playback } from './Playback.jsx'
import { Inspector } from './Inspector.jsx'
import { Inside } from './Inside.jsx'
import { LevelFour } from './Details.jsx'
import { LevelHelp } from './LevelHelp.jsx'
import { ReaderDock, ReplayButton, useReader, Writing } from './code/Replay.jsx'
import { isResource } from '../diagram/details.mjs'
import { Explanation, rememberDecision } from './Explanation.jsx'
import { ScenariosButton } from './Scenarios.jsx'
import { Watch } from './flow/Watch.jsx'
import { Dialog } from './Dialog.jsx'
import { Composer } from './Composer.jsx'
import { Source, download } from './Source.jsx'
import { projectId, request, useStudio } from './store.jsx'
import { retainScenarios, validate } from '../shared/model.mjs'
import { architecturePeople } from '../shared/people.mjs'
import { reconcile } from '../shared/reconcile.mjs'
import { arrange, edgeKey, makeNode, callEdges, operationEvidence } from '../shared/graph.mjs'
import { pretty } from '../shared/scaffold.mjs'
import { ProjectFiles, ProjectPane, useWorkspace } from './Workspace.jsx'
import { ProjectDebug } from './flow/ProjectDebug.jsx'
import { SheetDialog } from './SheetDialog.jsx'
import { designId } from './ProjectPicker.jsx'
import { AIButton, AIProvider } from './ModelPicker.jsx'
import { Design } from './Design.jsx'
import { MapCanvas } from './MapCanvas.jsx'
import { MapSide, LevelNavigation } from './MapPanels.jsx'
import { useHierarchy } from './useHierarchy.jsx'
import { Rail, useLive } from './code/Live.jsx'
import { Explorer, useC4, C4Side } from './C4.jsx'
import { ReviewScope, ReviewSurface, useAudit, Mark } from './Review.jsx'
import { Assembly, useAssembly } from './Assembly.jsx'
import { beginScan } from './Scan.jsx'
import { Lab, useLab, LabSide } from './flow/Lab.jsx'
import { Timeline, useRun } from './flow/Runner.jsx'
import { StepRail } from './flow/Stepper.jsx'
import '../styles/flow.css'
import '../styles/lab.css'
import '../styles/workspace.css'
import '../styles/details.css'
import '../styles/replay.css'
const tabs = [
  ['map', 'Схема', Workflow],
  ...(!projectId
    ? [
        ['flow', 'Поток', Waypoints],
        ['c4', 'C4', Unplug],
      ]
    : []),
  ['json', 'Модель', Braces],
  ['code', 'Проект', FolderCode],
]

const previewKey = 'kontur.preview.' + (projectId || 'demo')

function restorePreview() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(previewKey))
    if (!saved) return null
    validate(saved.base)
    validate(saved.next)
    return saved
  } catch {
    return null
  }
}

function DebugSheet({ close, children }) {
  const bus = useBusDock(() => {})
  return (
    <SheetDialog className="debugSheet" title="Запись запуска" close={close}>
      <BusDock.Provider value={bus}>
        {children}
        <div ref={bus.host} />
      </BusDock.Provider>
    </SheetDialog>
  )
}

function WorkingSheet({ reader, bus, canLocate, locate, children }) {
  const sheet = useRef()
  const version = reader?.editing && reader.fn.version
  const marker = reader?.waiting ? { waiting: true } : reader?.writing
  const previousVersion = useRef(version)
  useEffect(() => {
    const changed = version !== previousVersion.current
    previousVersion.current = version
    if (!changed || !version || !canLocate) return
    const timer = setTimeout(() => {
      const visible = sheet.current.querySelector('.levelFour') || sheet.current
      if (visible.querySelector('[data-writing]')) return

      // Не уходим со схемы, пока пользователь редактирует запрос или смотрит предложение.
      if (document.activeElement.matches('input, textarea, select')) return
      if (document.querySelector('.proposal, dialog[open]')) return
      if (sheet.current.querySelector('.composer textarea:not(:placeholder-shown)')) return
      locate()
    }, 450)
    return () => clearTimeout(timer)
  }, [version, canLocate])
  return (
    <Writing.Provider value={marker}>
      <main ref={sheet} className="sheet" inert={!!reader?.expanded}>
        <BusDock.Provider value={bus}>
          <ReviewSurface>{children}</ReviewSurface>
        </BusDock.Provider>
      </main>
    </Writing.Provider>
  )
}

function App() {
  const [modal, show] = useState('')
  const [editingFields, setEditingFields] = useState(false)
  const { s, edit, flush, reload } = useStudio(!!modal || editingFields)
  const [calls, setCalls] = useState(false)
  const [proposal, propose] = useState(restorePreview)
  const [tab, setTab] = useState('map')
  const [debug, debugging] = useState(false)
  const [editing, setEditing] = useState(false)
  const sourceMap = !!projectId && tab === 'map' && !editing && !proposal
  const [sel, select] = useState('')
  const [insideId, enter] = useState('')
  const [trail, setTrail] = useState([])
  const [side, drawer] = useState(false)
  const [journeyPanel, mountPanel] = useState(null)
  const [from, start] = useState('')

  const raw = useLive(s.model, sourceMap && !debug)
  const audit = useAudit(raw, s, !sourceMap)
  const hierarchy = useHierarchy(
    sourceMap && !!s.model,
    raw.version,
    s.version + ':' + (s.snapshotRevision || ''),
    raw.acceptedVersion,
  )
  const live = { ...raw, functions: audit.functions }
  const run = useRun(s.model, debug || tab === 'flow', Boolean(projectId))
  const [proof, selectProof] = useState(null)
  const observed = useMemo(
    () => observedGraph(s.model, live.functions, live.editor?.observed),
    [s.model, live.functions, live.editor?.observed],
  )
  const bus = useBusDock(() => drawer(false))
  const reader = useReader(live, () => bus.select(null))
  const recordedCode = { ...live, functions: observed.functions, reader }
  const c4 = useC4(observed.model, recordedCode)
  const lab = useLab(!projectId && tab === 'flow', run, live)
  const browser = useWorkspace(s.model, live, s.version)
  const coding = sourceMap && browser.staged && !hierarchy.journeys
  const go = (id) => {
    c4.open(id)
    switchTo('c4')
  }
  const evidence = useMemo(
    () => (projectId && live.version ? operationEvidence(live.functions) : null),
    [live.version, live.functions],
  )
  const view = proposal ? proposal.next : observed.model
  const player = useAssembly(view, live, null)
  useEffect(() => {
    if (s.error || live.error) player.finish()
  }, [s.error, live.error])
  const people = useMemo(() => {
    if (!view) return []
    return architecturePeople(view).filter(({ entries }) => entries.length)
  }, [view])
  const verified = useMemo(() => {
    if (!evidence || !view) return view?.edges
    return view.edges.map((edge) => {
      if (edge.proof || evidence.has(edgeKey(edge))) return edge
      return { ...edge, estimated: true }
    })
  }, [view, evidence])
  useEffect(() => {
    try {
      if (proposal) sessionStorage.setItem(previewKey, JSON.stringify(proposal))
      else sessionStorage.removeItem(previewKey)
    } catch {
      if (!proposal) return
      const warn = (event) => event.preventDefault()
      window.addEventListener('beforeunload', warn)
      return () => window.removeEventListener('beforeunload', warn)
    }
  }, [proposal])
  const [draft, setDraft] = useState(null)
  const [camera, fit] = useState(0)
  const [msg, note] = useState('')
  const timer = useRef()
  const [dark, theme] = useState(
    (localStorage.theme ||
      (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark',
  )
  useEffect(() => {
    document.documentElement.dataset.theme = localStorage.theme = dark ? 'dark' : 'light'
  }, [dark])
  const report = (t) => {
    show('')
    note(t)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => note(''), 5500)
  }
  const copy = async (t) => {
    try {
      await navigator.clipboard.writeText(t)
      report('Скопировано')
      show('')
    } catch {
      report('Нет доступа к буферу обмена')
    }
  }
  const item =
    s.model?.nodes.find((n) => n.id === sel) || s.model?.edges.find((e) => edgeKey(e) === sel)
  const pick = (id) => {
    select(id)
    drawer(!!id)
  }
  const switchTo = (t) => {
    if (t === 'map') setEditing(false)
    enter('')
    if (t !== 'flow') selectProof(null)
    setTab(t)
    drawer(false)
  }
  const pickProject = () => {
    if (draft || s.dirty || proposal)
      return report('Сначала примените или отмените изменения схемы.')
    show('projects')
  }

  async function refreshMap() {
    if (player.job || proposal || s.dirty) return
    bus.select(null)
    switchTo('map')
    setEditing(true)
    pick('')
    const { controller, progress } = beginScan(player.start)
    try {
      const base = s.model
      const result = await request('/refresh', { summaryOnly: true }, controller.signal, progress)
      if (controller.signal.aborted) return
      const refreshed = { ...result.model, title: base.title }
      if (base.plans) refreshed.plans = base.plans
      player.finish()
      preview(retainScenarios(refreshed, base.scenarios), base)
    } catch (error) {
      if (controller.signal.aborted) return
      player.finish()
      report(error.message)
    }
  }

  const code = (id) => {
    const source = browser.entries.find((entry) => entry.unit === id)
    const generated = browser.componentFile(id)
    browser.showFile(source?.file || generated, !source)
    switchTo('code')
  }
  const history = (redo) => {
    const next = redo ? s.future.at(-1) : s.past.at(-1)
    if (next && !proposal) {
      edit(next, redo ? 'redo' : 'undo')
      pick('')
      fit((v) => v + 1)
    }
  }
  const keys = (e) => {
    if (player.job || document.querySelector('.scanWorkspace')) return
    if (document.querySelector('dialog[open]')) return
    if (e.key === 'Escape') {
      if (bus.selection?.pinned) return bus.pin(null)
      if (bus.selection) return bus.close()
      if (reader.expanded) {
        return reader.expand(false)
      }
      drawer(false)
      select('')
    }
    if (
      !modal &&
      tab === 'map' &&
      !sourceMap &&
      !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) &&
      (e.metaKey || e.ctrlKey) &&
      e.key.toLowerCase() === 'z'
    ) {
      e.preventDefault()
      history(e.shiftKey)
    }
  }
  useEffect(() => {
    addEventListener('keydown', keys)
    return () => removeEventListener('keydown', keys)
  })
  useEffect(() => {
    const selectedExists = s.model?.nodes.some((node) => node.id === insideId)
    if (!selectedExists) pick('')
    show('')
  }, [s.epoch])
  if (!s.model)
    return (
      <main className="loading">
        {s.error || 'Открываю схему…'}
        {s.error && projectId && <a href="/">Вернуться к демонстрации</a>}
      </main>
    )
  const m = proposal?.next || s.model,
    map = tab === 'map' && !sourceMap,
    project = tab === 'code'
  const layer = calls && !proposal ? callEdges(view, observed.functions) : verified
  const previewUnit =
    proposal?.inner && s.model.nodes.find((node) => node.id === proposal.inner.unit)
  const selectedUnit = item?.id === insideId && item
  const inside = map && (proposal ? previewUnit : selectedUnit)
  const resource = isResource(inside) ? inside : null
  const details = tab === 'c4' ? c4.detail : resource
  const reviewing = !!projectId && !proposal && (map || (tab === 'c4' && c4.level > 1))
  const reviewUnit = map ? inside : c4.current
  const scoped = map || c4.level >= 3
  const watching = !!reader.fn && (map || tab === 'c4')
  const docked = watching || !!bus.selection
  const owner = view.nodes.find((node) => node.id === reader.fn?.unit)

  function backToMap() {
    setTrail([])
    enter('')
    pick('')
  }

  function returnToSource() {
    backToMap()
    bus.select(null)
    switchTo('map')
  }

  const page = projectId && tab === 'c4' ? 'map' : tab
  const previous = m.nodes.find((node) => node.id === trail.at(-1))
  function visitNeighbor(id) {
    if (!m.nodes.some((node) => node.id === id)) return
    setTrail(id === previous?.id ? trail.slice(0, -1) : [...trail, insideId])
    enter(id)
    select(id)
    drawer(false)
  }

  function pickContainer(id) {
    const container = m.nodes.find((node) => node.id === id)
    if (container) {
      setTrail([])
      enter(id)
      select(id)
      return drawer(false)
    }
    const edge = layer.find((item) => edgeKey(item) === id)
    if (edge?.proof) return openProof(edge.proof)
    if (edge?.fn) return go(edge.fn)
    enter('')
    pick(id)
  }

  function openProof(location) {
    if (sourceMap && location.file && location.line)
      return hierarchy.inspect('code', {
        file: location.file,
        line: location.line,
        snapshot: 'preview',
        signature: undefined,
        version: raw.version,
      })
    if (proposal) return report('Для перехода к записи примените или отмените предпросмотр.')
    const runs = live.editor.runs
    if (!runs.some((entry) => entry.id === location.run)) {
      return report('Эта запись вышла из истории. Запустите тест ещё раз в VS Code.')
    }
    selectProof({ ...location, latest: runs[0].id })
    debugging(true)
  }
  function change(next) {
    try {
      if (proposal) return false
      edit(next)
      if (tab === 'json') fit((v) => v + 1)
      return true
    } catch (e) {
      report(e.message)
      return false
    }
  }
  function preview(next, base = s.model, review, inner) {
    try {
      validate(next)
      show('')
      pick('')
      setTab('map')
      setEditing(true)
      propose({ base, next, review, inner })
      fit((v) => v + 1)
    } catch (e) {
      report(e.message)
    }
  }
  function finishPreview() {
    if (previewUnit) {
      enter(previewUnit.id)
      select(previewUnit.id)
    }
    propose(null)
    fit((v) => v + 1)
  }

  function accept() {
    try {
      edit(reconcile(proposal.base, proposal.next, s.model), 'generated')
      rememberDecision(proposal)
      finishPreview()
      return true
    } catch (error) {
      report(error.message)
      return false
    }
  }
  function add(kind) {
    const n = makeNode(m.nodes, kind)
    while (m.nodes.some((a) => Math.abs(n.y - a.y) < 125 && Math.abs(n.x - a.x) < 245)) n.y += 160
    if (change({ ...m, nodes: [...m.nodes, n] })) {
      show('')
      pick(n.id)
      fit((v) => v + 1)
    }
  }
  const wire = ({ source, target, label = '' }) => {
    const e = { source, target, label }
    if (change({ ...m, edges: [...m.edges, e] })) {
      show('')
      pick(edgeKey(e))
    }
  }
  const link = (id) => {
    start(id)
    show('link')
  }
  return (
    <ReviewScope
      host={bus.host}
      className={
        sourceMap
          ? 'app canvasApp' + (side && innerWidth > 1000 ? ' railClosed' : '')
          : docked
            ? 'app watching'
            : 'app'
      }
      audit={audit}
      enabled={reviewing}
      unit={scoped ? reviewUnit?.id : undefined}
      part={details?.id}
    >
      {player.job && <Assembly player={player} />}
      {debug && (
        <DebugSheet
          close={() => {
            debugging(false)
            selectProof(null)
          }}
        >
          <ProjectDebug
            model={view}
            live={live}
            run={run}
            report={report}
            proof={proof?.latest === live.editor?.runs?.[0]?.id ? proof : null}
          />
        </DebugSheet>
      )}
      <header>
        <h1 className="srOnly">
          {m.title} · {tabs.find((t) => t[0] === page)[1]}
        </h1>
        <div className="brand">
          <Waypoints size={24} />
          <strong>Контур</strong>
          <Tool
            icon={PanelLeft}
            label="Панель проекта"
            aria-expanded={sourceMap && innerWidth > 1000 ? !side : side}
            onClick={() => drawer(!side)}
          />
        </div>
        {sourceMap ? (
          <LevelNavigation
            data={hierarchy}
            onNavigate={coding ? () => browser.stages.display(true) : undefined}
          />
        ) : (
          <nav>
            {tabs.map(([t, label, Icon]) => (
              <button
                key={t}
                aria-label={label}
                title={label}
                aria-current={page === t ? 'page' : undefined}
                disabled={!!proposal && t !== 'map'}
                onClick={() => (t === 'map' && projectId ? returnToSource() : switchTo(t))}
              >
                <Icon />
                {label}
              </button>
            ))}
          </nav>
        )}
        <i />
        {projectId && <Watch live={live} model={m} inspect={openProof} />}
        <small className="status" role="status">
          {s.error ? (
            'Ошибка записи'
          ) : s.dirty ? (
            'Сохраняю…'
          ) : proposal || draft ? (
            'Черновик'
          ) : (
            <>
              <Check />
              Сохранено
            </>
          )}
        </small>
        <AIButton />
        <Tool
          icon={dark ? Sun : Moon}
          label={dark ? 'Светлая тема' : 'Тёмная тема'}
          onClick={() => theme(!dark)}
        />
      </header>
      {side && <button className="veil" aria-label="Скрыть панель" onClick={() => drawer(false)} />}
      <aside className={side ? 'visible' : ''}>
        {!sourceMap && <Rail />}
        <button className="projectName" disabled={!!proposal} onClick={() => show('settings')}>
          <span>{m.title}</span>
          <ChevronDown />
        </button>
        <div className="projectActions">
          <button onClick={pickProject}>
            <FolderOpen /> Открыть проект
          </button>
          {projectId && !sourceMap && (
            <Tool
              icon={RefreshCw}
              label="Обновить схему по коду"
              disabled={!!proposal}
              onClick={refreshMap}
            />
          )}
        </div>
        {sourceMap && !coding && (
          <button
            className="startCoding"
            disabled={s.dirty}
            onClick={() => {
              if (hierarchy.journeys) hierarchy.setViewMode('architecture')
              browser.showFile('', 'steps')
              drawer(false)
            }}
          >
            <FolderCode /> Генерация кода
          </button>
        )}
        {projectId && (map || tab === 'c4') && !proposal && (
          <button className="backToSource" onClick={returnToSource}>
            <Workflow /> К схеме по коду
          </button>
        )}
        {projectId && map && !proposal && (
          <button onClick={() => switchTo('c4')}>
            <Unplug />
            Классы и данные
          </button>
        )}
        {sourceMap && hierarchy.journeys && <div ref={mountPanel} className="journeyFilters" />}
        {coding ? (
          <ProjectFiles browser={browser} close={() => drawer(false)} />
        ) : sourceMap ? (
          <MapSide data={hierarchy} close={() => drawer(false)}>
            <button onClick={() => switchTo('json')}>
              <Braces />
              Модель JSON
            </button>
            <button onClick={() => switchTo('code')}>
              <FolderCode />
              Исходники и генерация
            </button>
          </MapSide>
        ) : tab === 'flow' && !projectId ? (
          lab.mode ? (
            <LabSide lab={lab} close={() => drawer(false)} />
          ) : lab.debug.run ? (
            <StepRail debug={lab.debug} />
          ) : (
            <Timeline r={run} pick={() => drawer(false)} />
          )
        ) : tab === 'c4' ? (
          <C4Side c={c4} go={go} close={() => drawer(false)} />
        ) : project ? (
          <ProjectFiles browser={browser} close={() => drawer(false)} />
        ) : item && map && !proposal ? (
          <Inspector
            key={sel + '-' + s.epoch}
            onDraft={setEditingFields}
            item={item}
            evidence={evidence}
            m={m}
            edit={change}
            pick={pick}
            link={link}
            code={code}
            inspect={
              live.functions.some((f) => f.unit === item.id)
                ? () =>
                    go(
                      !projectId && item.id === 'orders'
                        ? 'orders.placeOrder'
                        : live.functions.find((f) => f.unit === item.id).id,
                    )
                : null
            }
          />
        ) : (
          <>
            <h2 className="section">
              Компоненты <em>{m.nodes.length}</em>
            </h2>
            {m.nodes.map((n) => (
              <button
                disabled={!!proposal}
                className="line"
                key={n.id}
                onClick={() => {
                  switchTo('map')
                  setEditing(true)
                  pick(n.id)
                }}
              >
                <Badge kind={n.kind} />
                <span>{n.name}</span>
                <Mark id={n.id} inline />
              </button>
            ))}
            <h2 className="section">
              Связи <em>{view.edges.length}</em>
              <i />
              <Tool
                label="Добавить связь"
                icon={Plus}
                disabled={!!proposal || m.nodes.length < 2}
                onClick={() => link('')}
              />
            </h2>
            {view.edges.map((e) => {
              const name = (id) => m.nodes.find((n) => n.id === id).name
              return (
                <button
                  disabled={!!proposal}
                  title={e.label}
                  key={edgeKey(e)}
                  className="line relation"
                  onClick={() => {
                    if (e.proof) return openProof(e.proof)
                    switchTo('map')
                    setEditing(true)
                    pick(edgeKey(e))
                  }}
                >
                  <span>
                    {name(e.source)} → {name(e.target)}
                    {e.label ? ' · ' + e.label : ''}
                  </span>
                  <Mark id={e} inline />
                </button>
              )
            })}
          </>
        )}
        {!sourceMap && (
          <>
            <i />
            <button className="help" onClick={() => show('help')}>
              <MessageSquare />
              Связать с чатом
            </button>
          </>
        )}
      </aside>
      <WorkingSheet
        bus={bus}
        reader={watching && !bus.selection ? reader : null}
        canLocate={!!owner && !proposal && (tab === 'c4' || !!inside)}
        locate={() => {
          switchTo('map')
          backToMap()
        }}
      >
        {sourceMap ? (
          <MapCanvas
            browser={browser}
            data={{
              ...hierarchy,
              visit: (scope, selected) => {
                // Компонент из сценария может находиться за пределами текущего этапа.
                if (hierarchy.journeys && browser.staged) browser.stages.display(true)
                return hierarchy.visit(scope, selected)
              },
              journeyPanel,
              closeJourneyPanel: () => {
                if (innerWidth <= 1000) drawer(false)
              },
              root: s.root,
              scanError: raw.scanError,
              checkedAt: raw.checkedAt,
              editorFocus: raw.focus,
            }}
            edit={() => {
              backToMap()
              setEditing(true)
            }}
            report={report}
          />
        ) : tab === 'flow' ? (
          <Lab lab={lab} m={m} r={run} live={live} report={report} go={go} />
        ) : details ? (
          <LevelFour
            key={details.id}
            target={details}
            symbol={c4.symbol}
            indexed={c4.indexed}
            scene={c4.view}
            visit={(id) => c4.drill(c4.view.nodes.find((node) => node.id === id))}
            model={s.model}
            unit={c4.current?.id}
            change={change}
            live={recordedCode}
            from={map ? 2 : c4.level}
            back={map ? backToMap : () => c4.inspect('')}
            go={go}
            report={report}
          />
        ) : tab === 'c4' ? (
          <Explorer c={c4} m={view} live={recordedCode} go={go} report={report} />
        ) : inside ? (
          <Inside
            key={inside.id}
            problem={live.editor?.watch?.point}
            model={s.model}
            proposal={proposal}
            preview={preview}
            accept={accept}
            cancel={finishPreview}
            unit={inside}
            visit={visitNeighbor}
            previous={previous}
            live={recordedCode}
            change={change}
            back={backToMap}
            go={go}
            report={report}
          />
        ) : map ? (
          <Playback
            active={live.flash}
            composer={
              <Composer
                rebuild={refreshMap}
                player={player}
                m={s.model}
                evidence={evidence}
                preview={preview}
                proposal={proposal}
                accept={accept}
                cancel={finishPreview}
                report={report}
              />
            }
            problem={live.editor?.watch?.point}
            m={layer === view.edges ? view : { ...view, edges: layer }}
            people={people}
            edit={(next) => change({ ...m, nodes: next.nodes })}
            locked={!!proposal || !!player.job}
            sel={sel}
            pick={proposal ? () => {} : pickContainer}
            wire={wire}
            epoch={s.epoch + '-' + camera}
          >
            {live.flash && !live.flash.fn && (
              <button className="liveNotice" onClick={() => live.flash.fn && go(live.flash.fn)}>
                {live.flash.text}
              </button>
            )}
            <div className="actions">
              <div className="tools">
                <Tool
                  icon={Undo2}
                  label="Отменить действие"
                  disabled={!!proposal || !s.past.length}
                  onClick={() => history(false)}
                />
                <Tool
                  icon={Redo2}
                  label="Повторить"
                  disabled={!!proposal || !s.future.length}
                  onClick={() => history(true)}
                />
                <button
                  disabled={!!proposal || !m.nodes.length}
                  title="Упорядочить"
                  aria-label="Упорядочить"
                  onClick={() => {
                    if (change(arrange(m))) fit((v) => v + 1)
                  }}
                >
                  <LayoutGrid />
                  <span>Упорядочить</span>
                </button>
                <button
                  aria-pressed={calls && !proposal}
                  aria-label="Вызовы"
                  title="Показать вызовы из кода"
                  disabled={!!proposal}
                  onClick={() => setCalls(!calls)}
                >
                  <Braces />
                  <span>Вызовы</span>
                </button>
                <LevelHelp level={2} />
              </div>
              <button
                className="primary"
                aria-label="Компонент"
                title="Добавить компонент"
                disabled={!!proposal}
                onClick={() => show('add')}
              >
                <Plus />
                <span>Компонент</span>
              </button>
            </div>
            <Explanation scene={view} proposal={proposal} />
            <ScenariosButton model={m} />
            <ReplayButton live={recordedCode} className="replayDock tools" />
            {!m.nodes.length && !proposal && (
              <button className="empty" onClick={() => show('add')}>
                <Plus />
                Добавить первый компонент
              </button>
            )}
          </Playback>
        ) : project ? (
          <ProjectPane
            onMap={() => switchTo('map')}
            browser={browser}
            live={live}
            pickProject={pickProject}
            report={report}
            copy={copy}
          />
        ) : (
          <Source
            m={m}
            draft={draft}
            setDraft={setDraft}
            edit={change}
            report={report}
            copy={copy}
          />
        )}
      </WorkingSheet>
      {watching && (
        <React.Activity mode={bus.selection ? 'hidden' : 'visible'}>
          <ReaderDock
            live={recordedCode}
            owner={owner}
            locate={() => {
              reader.expand(false)
              switchTo('map')
              backToMap()
            }}
          />
        </React.Activity>
      )}
      {modal && (
        <Dialog
          startScan={player.start}
          mode={modal}
          m={m}
          path={s.file}
          root={s.root}
          rulesPath={s.rulesPath}
          from={from}
          close={() => show('')}
          add={add}
          wire={wire}
          rename={(title) => {
            if (change({ ...m, title })) show('')
          }}
          preview={preview}
          copy={copy}
          report={(t) => {
            show('')
            report(t)
          }}
        />
      )}
      {s.error && (
        <div className="alert" role="alert">
          {s.error}
          {s.dirty && (
            <>
              <button onClick={flush}>Повторить</button>
              <button
                onClick={() => {
                  download('local-copy.json', pretty(s.model))
                  reload()
                }}
              >
                Скачать копию и перечитать
              </button>
            </>
          )}
        </div>
      )}
      {msg && (
        <button role="status" className="toast" onClick={() => note('')}>
          {msg}
          <X />
        </button>
      )}
    </ReviewScope>
  )
}
createRoot(document.getElementById('root')).render(
  <AIProvider>{designId ? <Design /> : <App />}</AIProvider>,
)
