import React, { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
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
  RotateCcw,
  Pencil,
  PanelRight,
  Maximize2,
  Minimize2,
  ArrowRight,
  LayoutGrid,
} from 'lucide-react'
import { projectId, request } from './store.jsx'
import { Canvas, Tool } from './Canvas.jsx'
import { ScanProgress } from './Scan.jsx'
import { download } from './Source.jsx'
import { edgeKey } from '../shared/graph.mjs'
import { buildSequence, frameAt, stepText, levelSummary } from './hierarchy.mjs'
import { Connections, Inspect, Insight, Line, MapDialog, Outline, titles } from './MapPanels.jsx'
import { Changes } from './Changes.jsx'
import '../styles/map.css'

function ContextBar({ data }) {
  const { view, inspect, visit } = data
  const parent = view.parents?.[0]
  if (!parent) return null
  const inputs = parent.links.filter((l) => l.to === parent.id)
  const outputs = parent.links.filter((l) => l.from === parent.id)
  function peers(items, direction) {
    if (!items.length) return null
    const names = [...new Set(items.map((l) => l[direction + 'Name']))]
    const title = names.join(', ')
    return (
      <button title={title} onClick={() => inspect('links', { parent, items })}>
        <span>{names[0]}</span>
        {names.length > 1 && <b>+{names.length - 1}</b>}
      </button>
    )
  }
  return (
    <div className="contextBar" aria-label="Связи верхнего уровня">
      <button
        className="parentLevel"
        title="Все связи родительского блока"
        onClick={() => inspect('links', { parent, items: parent.links })}
      >
        {parent.level}
      </button>
      {peers(inputs, 'from')}
      {!!inputs.length && <ArrowRight />}
      <button
        className="parentName"
        title={parent.name}
        onClick={() => visit(parent.scope, parent.id)}
      >
        <span>{parent.name}</span>
      </button>
      {!!outputs.length && <ArrowRight />}
      {peers(outputs, 'to')}
    </div>
  )
}

function BuildPanel({ data, plan, frame, position, running, choose }) {
  const { view, change, inspect } = data
  const [showScenarios, setShowScenarios] = useState(false)
  const last = plan.steps.length - 1
  const full = position === last
  const ref = frame.current?.items[0]?.refs[0]?.source
  const current = plan.graph.current
  const seek = (position) => change({ position, playing: false })
  return (
    <section className="mapSteps" aria-label="Построение схемы">
      {data.composer}
      {last >= 0 && (
        <>
          {last > 0 && (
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
                icon={full ? RotateCcw : running ? Pause : Play}
                label={full ? 'Собрать заново' : running ? 'Пауза' : 'Продолжить'}
                onClick={() => change({ position: full ? 0 : position, playing: !running })}
              />
              <Tool
                icon={SkipForward}
                label="Следующий шаг"
                disabled={full}
                onClick={() => seek(position + 1)}
              />
            </div>
          )}
          {last > 0 && (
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
            {full && !view.design && (
              <small>
                {view.methods
                  ? 'Откройте класс или нажмите на метод, чтобы увидеть код.'
                  : view.level === 'C1'
                    ? 'Откройте блок системы, чтобы увидеть приложения и сервисы.'
                    : 'Нажмите на блок для погружения. Нажмите на стрелку, чтобы увидеть основания связи.'}
              </small>
            )}
          </div>
          {view.analysis && <Insight data={data} full={full} />}
          {full && current && (
            <section className="blockDetails">
              <button onClick={() => inspect('links', { id: current.id })}>
                <span>{current.name}</span>
                <ChevronRight />
              </button>
              {current.description && <p>{current.description}</p>}
              <Line data={data} source={current.source} />
              <button onClick={() => inspect('links', { id: current.id })}>
                Все связи блока · {plan.graph.links.length}
              </button>
            </section>
          )}
          {!view.design && (
            <div className="scenarioPreview">
              <button
                type="button"
                aria-expanded={showScenarios}
                aria-controls="scenario-description"
                onClick={() => setShowScenarios(!showScenarios)}
              >
                Сценарии с ИИ
                <small>В разработке</small>
                {showScenarios ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
              </button>
              <p id="scenario-description" hidden={!showScenarios}>
                Можно будет выбрать найденный в коде сценарий или задать вопрос, например «Как
                меняется статус проекта?». Контур подсветит на схеме путь от нажатия кнопки до
                сохранения статуса. Справа появятся пояснения к шагам и ссылки на файлы и методы.
              </p>
            </div>
          )}
          <Outline data={data} />
        </>
      )}
    </section>
  )
}

function MapDock({ data, mode, select, report, children }) {
  const { dialog, view, changes } = data
  const [pinned, pin] = useState()
  const titles = { code: 'Строка в исходнике', find: 'Поиск по проекту', packet: 'Данные для ИИ' }
  const detail = titles[dialog?.action]
  const active = dialog?.action === 'links' ? 'links' : mode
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
            {key === 'changes' && !!changes?.length && <i aria-hidden="true" />}
          </button>
        ))}
      </div>
      <div
        className="dockBody"
        key={detail || (active === 'changes' ? active : active + view.scope)}
      >
        {detail ? (
          <>
            <div className="archLine">
              <h2>{detail}</h2>
              <Tool icon={X} label="Закрыть подробности" onClick={data.back || data.close} />
            </div>
            <Inspect data={data} report={report} />
          </>
        ) : active === 'links' ? (
          <Connections data={data} />
        ) : active === 'changes' ? (
          <Changes data={data} pinned={pinned} pin={pin} />
        ) : (
          children
        )}
      </div>
    </section>
  )
}

function MovableGraph({ plan, position, choose, active, selection, storageKey, epoch, report }) {
  const [locations, move] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(storageKey) || '{}')
    } catch {
      return {}
    }
  })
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
    for (const node of next.nodes) saved[node.id] = { x: node.x, y: node.y }
    move(saved)
    try {
      localStorage.setItem(storageKey, JSON.stringify(saved))
    } catch {
      report('Не удалось сохранить расположение блоков в браузере.')
    }
  }
  return (
    <>
      <Canvas
        m={frame}
        layout={layout}
        plainLinks
        edit={save}
        sel={selection}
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
      {!!Object.keys(locations).length && (
        <Tool
          className="resetLayout tools"
          icon={LayoutGrid}
          label="Вернуть автоматическую раскладку"
          onClick={() => {
            localStorage.removeItem(storageKey)
            move({})
          }}
        />
      )}
    </>
  )
}

export function MapLevel({ data, edit, report }) {
  const { view, state, change, inspect, busy, visit, dialog } = data
  const { selection, all, playing } = state
  const [mode, setMode] = useState('build')
  const [open, toggle] = useState(() => innerWidth > 760 || !!view.design)
  const [wide, resize] = useState(false)
  const plan = useMemo(() => buildSequence(view, selection, all), [view, selection, all])
  const last = plan.steps.length - 1
  const position = Math.min(last, state.position)
  const frame = useMemo(() => frameAt(plan, position), [plan, position])
  const { graph, focused } = plan
  const running = playing && position < last && !dialog && !busy && mode === 'build'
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
  useEffect(() => {
    if (mode !== 'build') change({ playing: false, position: Infinity })
  }, [mode, view.scope])
  useEffect(() => {
    if (busy === 'refresh') setMode('build')
  }, [busy])
  const previous = view.trail.at(-2)
  const full = position === last
  function choose(id) {
    if (!id || busy) return
    const edge = frame.edges.find((e) => edgeKey(e) === id)
    if (edge) {
      const local = view.nodes.some((n) => n.id === edge.source) ? edge.source : edge.target
      return inspect('links', { id: local, items: edge.items })
    }
    const node = frame.nodes.find((n) => n.id === id)
    if (!node) return
    if (node.outside && node.source) return inspect('code', node.source)
    if (node.expandable) return visit(node.id)
    if (node.source && ['method', 'file', 'class'].includes(node.kind))
      return inspect('code', node.source)
    inspect('links', { id })
  }
  const active =
    !full && frame.step
      ? { ids: frame.step.added, lines: frame.step.lines }
      : { ids: data.fresh || [] }
  function exportMap() {
    if (data.exportMap) return data.exportMap()
    request('/hierarchy', { action: 'export', signature: view.signature })
      .then((map) => download('architecture-index.json', JSON.stringify(map)))
      .catch((err) => report(err.message))
  }
  function select(key) {
    if (busy) return
    data.close()
    setMode(key)
    if (key !== 'build') change({ playing: false })
  }
  const levelTitle =
    view.levelTitle ||
    (view.methods
      ? view.className
        ? 'Методы'
        : view.nodes.some((n) => n.kind === 'class')
          ? 'Классы и функции'
          : 'Функции'
      : titles[view.level])
  const selected = graph.current
  const trail = view.trail
  const storageKey =
    'kontur.layout.' +
    JSON.stringify([
      projectId || view.design,
      view.scope,
      focused || plan.expanded ? selected?.id : '',
      plan.expanded ? 'all' : 0,
    ])
  return (
    <div
      className={'mapLevel' + (open ? ' withDock' : '') + (open && wide ? ' wideDock' : '')}
      aria-label="Схема"
    >
      <div className="mapBar">
        {previous && (
          <Tool
            icon={ArrowLeft}
            label={'Вернуться · ' + previous.name}
            onClick={() => visit(previous.id)}
          />
        )}
        <div className="mapPath" aria-label="Путь по схеме">
          {trail.map((n, i) => (
            <React.Fragment key={n.id}>
              {i !== 0 && <ChevronRight />}
              {i === trail.length - 1 ? (
                <strong title={n.name}>
                  {view.level} · {levelTitle}
                  {i > 0 ? ' · ' + n.name : ''}
                </strong>
              ) : (
                <button title={n.name} onClick={() => visit(n.id)}>
                  {n.name}
                </button>
              )}
            </React.Fragment>
          ))}
        </div>
        {!view.design && (
          <Tool icon={Search} label="Поиск по всему проекту" onClick={() => inspect('find')} />
        )}
        <Tool icon={Download} label="Скачать схему и связи в JSON" onClick={exportMap} />
        {edit && <Tool icon={Pencil} label="Редактировать схему" onClick={edit} />}
        {!view.design && (
          <button
            aria-label="Обновить схему"
            title="Обновить схему"
            onClick={() => inspect('refresh')}
          >
            <RefreshCw />
            <span>Обновить схему</span>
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
        <Tool
          icon={PanelRight}
          disabled={!!busy}
          label={open ? 'Скрыть подробности' : 'Открыть подробности'}
          aria-expanded={open}
          onClick={() => toggle(!open)}
        />
      </div>
      <div className="mapStage">
        <ContextBar data={data} />
        <div className="levelGraph">
          {!!view.nodes.length ? (
            <MovableGraph
              key={storageKey}
              storageKey={storageKey}
              plan={plan}
              position={position}
              choose={choose}
              active={active}
              selection={selection || (focused || plan.expanded ? selected?.id : '')}
              epoch={view.scope}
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
          {!!selected && view.nodes.length > 1 && (focused || all) && (
            <div className="mapScope tools">
              <button
                onClick={() => {
                  change({ all: !all, playing: false, position: Infinity })
                }}
              >
                {all
                  ? 'К выбранному блоку'
                  : view.nodes.length > 12
                    ? 'Все блоки · ' + view.nodes.length
                    : 'Весь уровень · ' + view.nodes.length}
              </button>
            </div>
          )}
        </div>
      </div>
      {open && (
        <MapDock data={data} mode={mode} select={select} report={report}>
          <BuildPanel
            data={data}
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

export function MapCanvas({ data, edit, report }) {
  const { view, dialog, busy, error, progress, cancel, skip, reload } = data
  if (!view && !busy && error)
    return (
      <div className="mapEmpty" role="alert">
        {error}
        <button onClick={() => reload()}>Повторить</button>
        <button onClick={edit}>Открыть сохранённую схему</button>
      </div>
    )
  return (
    <>
      {view && <MapLevel data={data} report={report} edit={edit} />}
      {(!view || busy) && (
        <div className={'mapLoading' + (view && busy === 'view' ? ' mapWaiting' : '')}>
          <div>
            <ScanProgress
              job={
                busy === 'analyze' || busy === 'refresh'
                  ? progress
                  : { title: 'Собираю схему по коду', detail: 'Проверяю связи текущего уровня' }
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
