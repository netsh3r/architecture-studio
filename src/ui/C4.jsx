import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { graphlib, layout } from '@dagrejs/dagre'
import {
  UserRound,
  Boxes,
  Component,
  ChevronRight,
  Minus,
  Plus,
  Scan,
  Braces,
  Search,
} from 'lucide-react'
import { Badge, Canvas, Tool } from './Canvas.jsx'
import { useComponentView } from './ComponentView.jsx'
import { insideGraph } from '../diagram/inside.mjs'
import { tableDiagram } from '../diagram/table-layout.mjs'
import { TableFields } from './TableFields.jsx'
import { CodeMap } from './code/Live.jsx'
import { LevelHelp } from './LevelHelp.jsx'
import { ReplayButton, Writing } from './code/Replay.jsx'
import { writingBlock } from '../shared/writing.mjs'
import { projectId } from './store.jsx'
import { architectureView, components, indexedModel } from '../diagram/c4.mjs'
import { Mark, Review } from './Review.jsx'
import { symbolCatalog } from '../diagram/classes.mjs'
import { SheetDialog } from './SheetDialog.jsx'
import { ScenariosButton } from './Scenarios.jsx'
import { connectionBuses, directionOf } from '../diagram/buses.mjs'
import { DirectionKey, DirectionPaths, useNeighborhood } from './Neighborhood.jsx'
import { BusDock, BusLayer } from './ConnectionBus.jsx'

const levels = ['Контекст', 'Контейнеры', 'Компоненты', 'Код']
export function useC4(model, live) {
  const m = useMemo(() => indexedModel(model, live.sourceModel), [model, live.sourceModel])
  const [symbol, selectSymbol] = useState()
  const [detailId, selectDetail] = useState('')
  function inspect(id, destination) {
    selectSymbol(destination)
    selectDetail(id)
  }
  const [level, setLevel] = useState(1)
  const [unit, choose] = useState(projectId ? '' : 'orders')
  const [fn, focus] = useState(projectId ? '' : 'orders.placeOrder')
  const sourceUnits = new Set(live.functions.map((item) => item.unit))
  for (const part of m?.c4?.components || []) sourceUnits.add(part.unit)
  const units =
    m?.nodes.filter((node) => (projectId ? sourceUnits.has(node.id) : node.kind !== 'external')) ?? []
  const current = units.find((node) => node.id === unit) || units[0]
  const key = current?.id
  const parts = components(key, live.functions, m?.c4).filter((p) => p.members.length),
    part = parts.find((p) => p.members.some((f) => f.id === fn)) || parts[0],
    selected = part?.members.find((f) => f.id === fn) || part?.members[0]
  const view = useMemo(
    () => m && architectureView(m, live.functions, Math.min(3, level), key),
    [m, live.functions, level, key],
  )
  const detail = view?.nodes.find((node) => node.id === detailId)
  const open = (id) => {
    inspect('')
    choose(id.split('.')[0])
    focus(id)
    setLevel(4)
  }
  const drill = (n) => {
    if (n.open === 4) inspect(n.id)
    else if (n.open) {
      inspect('')
      if (n.open === 3) choose(n.id)
      setLevel(n.open)
    }
  }
  useEffect(() => {
    if (
      level === 4 &&
      !detailId &&
      live.reader.following &&
      live.fn &&
      live.fn !== 'orders.stopBefore' &&
      units.some((u) => u.id === live.fn.split('.')[0])
    )
      open(live.fn)
  }, [live.fn, live.focus?.at])
  return {
    level,
    setLevel,
    units,
    current,
    choose,
    view,
    part,
    parts,
    selected,
    open,
    drill,
    detail,
    inspect,
    symbol,
    indexed: m,
    locate(item) {
      const groups = components(item.fn.unit, live.functions, m.c4)
      const owner = groups.find((group) => group.members.includes(item.fn))
      if (!owner) return
      choose(item.fn.unit)
      setLevel(3)
      inspect(owner.id, item)
    },
  }
}
export function C4Side({ c, go, close }) {
  if (c.level === 4)
    return c.parts.map((p) => (
      <React.Fragment key={p.id}>
        <h2 className="section">{p.name}</h2>
        {p.members.map((f) => (
          <button
            className={'line ' + (c.selected?.id === f.id ? 'active' : '')}
            key={f.id}
            onClick={() => go(f.id)}
          >
            <Braces />
            {f.name}()
          </button>
        ))}
      </React.Fragment>
    ))
  const name = (id) => c.view.nodes.find((n) => n.id === id)?.name
  return (
    <>
      <h2 className="section">{levels[c.level - 1]}</h2>
      {c.view.nodes.map((n) =>
        n.open ? (
          <button
            key={n.id}
            className="line"
            onClick={() => {
              c.drill(n)
              close()
            }}
          >
            <ChevronRight />
            {n.name}
            <Mark id={n.id} inline />
          </button>
        ) : (
          <p key={n.id} className="scopeLabel">
            {n.name} · {n.role}
          </p>
        ),
      )}
      <h2 className="section">Связи · {c.view.edges.length}</h2>
      {c.view.edges.map((e, i) => (
        <div className="scopeLabel" key={i}>
          {name(e.source)} → {name(e.target)}
          <Mark id={e} inline />
          <small>{e.label}</small>
        </div>
      ))}
    </>
  )
}
function cardWidth(node, overview) {
  if (!overview) return node.fields ? 278 : 256
  if (node.name.length <= 14) return 204
  if (node.name.length <= 20) return 242
  return 278
}

function diagram(view, narrow, groups, available) {
  if (view.tables) return tableDiagram(view, groups, available)
  const g = new graphlib.Graph({ compound: true, multigraph: true })
  const overviewGap = view.overview ? 36 : 60
  g.setGraph({
    rankdir: view.boundary || narrow ? 'TB' : 'LR',
    ranksep: view.boundary ? 24 : overviewGap,
    nodesep: 34,
    marginx: 20,
    marginy: 20,
  })
  if (view.boundary && view.nodes.some((n) => n.inside)) g.setNode('@scope', {})
  for (const n of view.nodes) {
    const lines = Math.min(4, n.fields?.length || 0)
    const extra = n.fields?.length > lines ? 18 : 0
    const extraTitle = Math.floor(n.name.length / 21) * 20
    const height = n.fields ? 96 + lines * 23 + extra : 134
    const width = cardWidth(n, view.overview)
    const reserve = groups.buses.has(n.id) ? 48 : 0
    const card = { width, height: height + extraTitle + reserve, reserve }
    g.setNode(n.id, card)
    if (n.inside) g.setParent(n.id, '@scope')
  }
  groups.single.forEach((e, i) => {
    const width = Math.min(view.overview ? 170 : 250, e.label.length * 8 + 18)
    const lines = Math.ceil(e.label.length / 19)
    const captionHeight = Math.max(1, lines) * 18 + 8
    const height = view.overview ? captionHeight : 27
    g.setEdge(e.source, e.target, { width, height, labelpos: 'c', ...e }, String(i))
  })
  for (const { edge } of groups.branches) {
    g.setEdge(edge.source, edge.target, { bundled: true })
  }
  layout(g)
  return {
    ...g.graph(),
    scope: g.node('@scope'),
    // Учитываем шину при раскладке, но не растягиваем саму карточку.
    nodes: view.nodes.map((node) => {
      const box = g.node(node.id)
      return { ...node, ...box, y: box.y - box.reserve / 2, height: box.height - box.reserve }
    }),
    links: g
      .edges()
      .map((id) => g.edge(id))
      .filter((edge) => !edge.bundled),
  }
}
function ComponentLinks({ view, node, name, focus }) {
  const outgoing = view.edges.filter((edge) => edge.source === node.id)
  if (!outgoing.length) return null

  return (
    <details open={outgoing.length <= 3}>
      <summary>Связи · {outgoing.length}</summary>
      {outgoing.map((edge, index) => (
        <div key={index} data-direction={directionOf(edge, focus)}>
          {edge.label} → {name(edge.target)}
          <Mark id={edge} inline />
        </div>
      ))}
    </details>
  )
}

function FieldPreview({ node }) {
  const rows = node.fields.slice(0, 4)
  return (
    <span className="fieldPreview">
      {rows.map((field, index) => (
        <code key={index}>{field}</code>
      ))}
      {node.fields.length > 4 && <small>Ещё {node.fields.length - 4}</small>}
    </span>
  )
}

function Compact({ view, drill, writing, groups, focus }) {
  const name = (id) => view.nodes.find((n) => n.id === id)?.name
  const group = (inside) =>
    view.nodes
      .filter((n) => !!n.inside === inside)
      .map((n) => (
        <section
          key={n.id}
          data-id={n.id}
          data-neighbor={focus?.roles.get(n.id)}
          data-writing={writing === n.id || undefined}
        >
          <small>{n.role}</small>
          {n.open ? (
            <button onClick={() => drill(n)}>
              {n.name}
              <Mark id={n.id} inline />
              <ChevronRight />
            </button>
          ) : (
            <strong>{n.name}</strong>
          )}
          {n.fields ? <FieldPreview node={n} /> : <p>{n.description}</p>}
          {groups.buses.has(n.id) ? (
            <BusLayer
              inlineId={n.id}
              groups={groups}
              nodes={view.nodes}
              choose={(_, peer) => peer?.open && (() => drill(peer))}
            />
          ) : (
            <ComponentLinks view={view} node={n} name={name} focus={focus} />
          )}
        </section>
      ))
  return (
    <div className="compactGraph">
      {view.boundary && <h2>{view.boundary}</h2>}
      {group(true)}
      {view.boundary && view.nodes.some((n) => !n.inside) && <h2>Окружение</h2>}
      {group(false)}
    </div>
  )
}
function useRouteScroll(viewport, pinned, pannable) {
  const [position, setPosition] = useState(null)
  const previous = useRef(null)
  const grab = useRef(null)
  const frame = pinned ? position : null

  function moveTo(next) {
    const { scrollLeft, scrollTop } = viewport.current
    previous.current ??= { left: scrollLeft, top: scrollTop }
    setPosition(next)
  }

  React.useLayoutEffect(() => {
    const view = viewport.current
    if (frame) {
      // Поля в половину окна позволяют переместить к центру даже крайние блоки.
      view.scrollTo(view.clientWidth / 2 - frame.x, view.clientHeight / 2 - frame.y)
    } else if (previous.current) {
      view.scrollTo(previous.current)
      previous.current = null
    }
  }, [frame, viewport])

  function startDrag(event) {
    if (event.pointerType === 'touch' || event.button !== 0) return
    if (!event.currentTarget.contains(event.target)) return
    if (event.target.closest('button, .entity')) return
    event.preventDefault()
    const { scrollLeft, scrollTop } = event.currentTarget
    grab.current = { x: scrollLeft + event.clientX, y: scrollTop + event.clientY }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function drag(event) {
    const view = event.currentTarget
    if (event.pointerType === 'touch' || !view.hasPointerCapture(event.pointerId)) return
    view.scrollTo(grab.current.x - event.clientX, grab.current.y - event.clientY)
  }

  const handlers = frame || pannable ? { onPointerDown: startDrag, onPointerMove: drag } : {}
  return { frame, moveTo, handlers }
}

export function Drawing({ view, drill, toolSlot, listOnly = false, toggle }) {
  const audit = React.useContext(Review)
  const writing = writingBlock(view.nodes, React.useContext(Writing))
  const database = view.tables
  const ref = useRef(),
    [size, resize] = useState([800, 600]),
    [zoom, setZoom] = useState(1),
    [full, expand] = useState(Boolean(database))
  const narrow = size[0] < 620
  const largeView = view.nodes.length > 12 || view.edges.length > 24
  const preferList = narrow || (largeView && !view.overview)
  const small = preferList && !!(view.boundary || view.note)
  const bus = React.useContext(BusDock)
  const route = useRouteScroll(ref, bus.selection?.layer && bus.selection.pinned, database)
  const compact = listOnly || (small && !full && !bus.selection?.layer)
  function toggleDiagram() {
    bus.select(null)
    expand(compact)
  }
  useEffect(() => {
    if (!writing) return
    const node = ref.current.querySelector('[data-writing]')
    node?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [writing, compact])
  const vertical = narrow || (!database && view.note && !view.center && size[0] < 940)
  const groups = useMemo(() => connectionBuses(view), [view])
  const { focus, handlers } = useNeighborhood(view)
  const d = useMemo(
    () => (compact ? null : diagram(view, vertical, groups, size[0])),
    [view, vertical, compact, groups, size[0]],
  )
  const boxes = new Map(
    d?.nodes.map(({ id, x, y, width, height }) => [id, { x, y, w: width / 2, h: height / 2 }]),
  )
  useEffect(() => {
    const obs = new ResizeObserver(([e]) => resize([e.contentRect.width, e.contentRect.height]))
    obs.observe(ref.current)
    return () => obs.disconnect()
  }, [])
  const fitScale = d ? Math.min(1.12, size[0] / d.width, size[1] / d.height) : 1
  const readableScale = Math.max(view.note ? 0.78 : 0.82, fitScale)
  const tableScale = Math.max(0.82, fitScale)
  const initialScale = database ? tableScale : readableScale
  const scale = route.frame?.scale ?? initialScale * zoom
  const margin = route.frame ? `${size[1] / 2}px ${size[0] / 2}px` : undefined
  const minScale = Math.min(0.45 * initialScale, fitScale)

  function changeScale(next, center = false) {
    if (!route.frame) return setZoom(next / initialScale)
    const ratio = next / scale
    const { scrollLeft, scrollTop, clientWidth, clientHeight } = ref.current
    const x = center ? (d.width * next) / 2 : scrollLeft * ratio
    const y = center ? (d.height * next) / 2 : scrollTop * ratio
    route.moveTo({ scale: next, x: clientWidth / 2 - x, y: clientHeight / 2 - y })
  }

  const controls = (
    <div className="scale" role="group" aria-label="Масштаб C4">
      {(small || database) && (
        <button onClick={toggleDiagram}>{compact ? 'Диаграмма' : 'Список'}</button>
      )}
      {!compact && (
        <>
          <Tool
            label="Уменьшить C4"
            icon={Minus}
            onClick={() => changeScale(Math.max(minScale, scale / 1.3))}
          />
          {database && <small>{Math.round(scale * 100)}%</small>}
          <Tool label="Вписать C4" icon={Scan} onClick={() => changeScale(fitScale, true)} />
          <Tool
            label="Увеличить C4"
            icon={Plus}
            onClick={() => changeScale(Math.min(100 * initialScale, scale * 1.3))}
          />
        </>
      )}
    </div>
  )

  const rect = (n) => ({
    width: n.width,
    height: n.height,
    left: n.x - n.width / 2,
    top: n.y - n.height / 2,
  })
  return (
    <div className={view.overview ? 'drawing classDiagram' : 'drawing'} {...handlers}>
      <div className="viewport" ref={ref} tabIndex={0} {...route.handlers}>
        {compact ? (
          <Compact view={view} drill={drill} writing={writing} groups={groups} focus={focus} />
        ) : (
          <div className="bounds" style={{ width: d.width * scale, height: d.height * scale, margin }}>
            <div
              className="plot"
              style={{ width: d.width, height: d.height, transform: 'scale(' + scale + ')' }}
            >
              {d.scope && (
                <div className="boundary" style={rect(d.scope)}>
                  <span>{view.boundary}</span>
                </div>
              )}
              <svg aria-hidden="true" width={d.width} height={d.height}>
                <defs>
                  <marker id="tip" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto">
                    <path d="M0 0 L6 3 L0 6Z" fill="var(--muted)" />
                  </marker>
                </defs>
                {d.links.map((e, i) => {
                  const badge = audit?.mark(e)
                  const direction = directionOf(e, focus)
                  const marker = direction ? focus.prefix + direction : 'tip'
                  const line =
                    e.path || 'M' + e.points.map((point) => point.x + ',' + point.y).join('L')
                  return (
                    <path
                      className="plotLink"
                      data-state={badge?.current.status}
                      data-dim={badge?.dim || undefined}
                      key={i}
                      data-direction={direction}
                      d={line}
                      fill="none"
                      stroke="var(--muted)"
                      strokeWidth="1.7"
                      strokeDasharray={e.estimated ? '6 5' : undefined}
                      strokeLinejoin="round"
                      markerEnd={'url(#' + marker + ')'}
                    >
                      <title>{e.label}</title>
                    </path>
                  )
                })}
              </svg>
              {!database &&
                d.links.map((e, i) => (
                  <span
                    className="edgeCaption"
                    data-state={audit?.mark(e)?.current.status}
                    onClick={() => audit?.mark(e) && audit.inspect(e, audit.mark(e).current)}
                    data-direction={directionOf(e, focus)}
                    key={i}
                    title={e.label}
                    style={rect(e)}
                  >
                    {e.label}
                  </span>
                ))}
              <DirectionPaths focus={focus} buses={groups.buses} boxes={boxes} />
              <BusLayer
                groups={groups}
                boxes={boxes}
                nodes={view.nodes}
                moveTo={route.moveTo}
                choose={(_, peer) => peer?.open && (() => drill(peer))}
              />
              {d.nodes.map((n) => {
                const Tag = n.open ? 'button' : 'div'
                const icons = { person: UserRound, system: Boxes, part: Component }
                const Icon = n.drillable ? Braces : icons[n.kind]
                const internal = !n.outside && (n.inside || n.kind === 'system' || n.fields)
                return (
                  <Tag
                    key={n.id}
                    tabIndex={n.open ? undefined : 0}
                    data-id={n.id}
                    data-neighbor={focus?.roles.get(n.id)}
                    data-writing={writing === n.id || undefined}
                    title={n.description}
                    className={'entity ' + (internal ? 'internal' : '') + (database ? ' dbTable' : '')}
                    aria-current={view.center === n.id || undefined}
                    style={rect(n)}
                    onClick={n.open ? () => drill(n) : undefined}
                  >
                    {database ? (
                      <TableFields node={n} />
                    ) : (
                      <>
                        <span>
                          {Icon ? <Icon /> : <Badge kind={n.kind} />}
                          <strong>{n.name}</strong>
                          {!!n.open && <ChevronRight />}
                        </span>
                        <small>{n.role}</small>
                        <Mark id={n.id} />
                        {n.fields ? <FieldPreview node={n} /> : <span>{n.description}</span>}
                      </>
                    )}
                  </Tag>
                )
              })}
            </div>
          </div>
        )}
      </div>
      <DirectionKey focus={focus} />
      {toolSlot && createPortal(toggle || controls, toolSlot)}
    </div>
  )
}
function SymbolSearch({ catalog, locate, close }) {
  const [query, search] = useState('')
  const [count, show] = useState(40)
  const terms = query.toLowerCase().trim().split(/\s+/)
  const results = catalog.items.filter((item) => {
    const text = (item.name + ' ' + item.fn.file).toLowerCase()
    return terms.every((term) => text.includes(term))
  })
  return (
    <SheetDialog title="Поиск по коду" className="symbolSearch" close={close}>
      <input
        autoFocus
        type="search"
        aria-label="Класс, метод или путь"
        placeholder="Класс, метод или путь"
        value={query}
        onChange={(event) => {
          search(event.target.value)
          show(40)
        }}
      />
      <small role="status">
        Типов {catalog.types} · Методов и функций {catalog.methods} · Найдено {results.length}
      </small>
      <div className="symbolResults" key={query}>
        {results.slice(0, count).map((item) => (
          <button key={item.id} onClick={() => locate(item)}>
            <strong>{item.name}</strong>
            <small>
              {item.kind || item.fn.language} · {item.fn.file} · стр. {item.line}
            </small>
          </button>
        ))}
        {!results.length && <p>Совпадений нет. Попробуйте часть имени или пути.</p>}
        {count < results.length && (
          <button onClick={() => show(count + 40)}>
            Показать ещё · осталось {results.length - count}
          </button>
        )}
      </div>
    </SheetDialog>
  )
}

function ComponentDiagram({ c, live, toolSlot }) {
  const { indexed, current, view, drill } = c
  const [list, setList] = useState(false)
  const bus = React.useContext(BusDock)
  const graph = useMemo(
    () => insideGraph(indexed, current, live.functions, false, view),
    [indexed, current, live.functions, view],
  )
  const { visible, tools, destination } = useComponentView(indexed, current, graph)
  const writing = writingBlock(visible.nodes, React.useContext(Writing))
  const active = writing && { writing, follow: true }
  function pickComponent(id) {
    const node = view.nodes.find((item) => item.id === id)
    if (node?.open) drill(node)
  }
  const toggle = (
    <button
      onClick={() => {
        bus.select(null)
        setList(!list)
      }}
    >
      {list ? 'Диаграмма' : 'Список'}
    </button>
  )
  if (list) {
    return <Drawing view={view} drill={drill} toolSlot={toolSlot} listOnly toggle={toggle} />
  }
  return (
    <div className="inside drawing">
      <Canvas
        locked
        m={visible}
        active={active}
        destination={destination}
        epoch={visible.nodes.length}
        pick={pickComponent}
        chooseLink={(_, peer) => {
          const node = view.nodes.find((item) => item.id === peer.id)
          return node?.open && (() => drill(node))
        }}
      >
        {(zoom, legend) => (
          <>
            {toolSlot &&
              createPortal(
                <div className="row componentBar">
                  {toggle}
                  {tools}
                  {zoom}
                </div>,
                toolSlot,
              )}
            {legend}
          </>
        )}
      </Canvas>
    </div>
  )
}

export function Explorer({ c, go, live, report, m }) {
  const [toolSlot, setToolSlot] = useState(null)
  const [searching, search] = useState(false)
  const catalog = useMemo(() => searching && symbolCatalog(live.functions), [searching, live.functions])
  const { level, part, current, view } = c,
    adapter = ['database', 'queue'].includes(current?.kind)
  const entry = part || m.c4?.components.find((item) => item.unit === current?.id)
  function showLevel(next) {
    if (next === 4 && entry) {
      c.setLevel(3)
      c.inspect(part?.id || '@part:' + entry.id)
    } else {
      c.setLevel(next)
    }
  }
  return (
    <section className="explorer">
      <div className="levels">
        {levels.map((name, i) => (
          <button
            key={i}
            aria-current={level === i + 1 ? 'step' : undefined}
            disabled={(i > 1 && !current) || (i === 3 && !entry)}
            onClick={() => showLevel(i + 1)}
          >
            <em>{i + 1}</em>
            {name}
          </button>
        ))}
      </div>
      <div className="scope">
        {projectId && (
          <button aria-label="Поиск по коду" title="Поиск по коду" onClick={() => search(true)}>
            <Search size={17} /> <span>Поиск по коду</span>
          </button>
        )}
        {level > 1 && <LevelHelp level={level} />}
        {level <= 2 && <ScenariosButton model={m} />}
        {level < 4 && <ReplayButton live={live} />}
        <div ref={setToolSlot} />
        {level === 4 && part && <button onClick={() => c.inspect(part.id)}>Блоки C4</button>}
        <strong>{m.title}</strong>
        {level > 2 && current && (
          <>
            <ChevronRight />
            <select
              aria-label="Контейнер C4"
              value={current.id}
              onChange={(e) => {
                c.choose(e.target.value)
                c.setLevel(3)
              }}
            >
              {c.units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
            {adapter && <small>Клиентский адаптер</small>}
            {level === 4 && (
              <>
                <ChevronRight />
                {part?.name}
              </>
            )}
          </>
        )}
      </div>
      {catalog && <SymbolSearch catalog={catalog} locate={c.locate} close={() => search(false)} />}
      {level === 4 && c.selected ? (
        <CodeMap live={live} id={c.selected.id} go={go} report={report} members={part.members} />
      ) : level === 3 && current && view.nodes.length ? (
        <ComponentDiagram key={current.id} c={c} live={live} toolSlot={toolSlot} />
      ) : view.nodes.length ? (
        <Drawing key={level + current?.id} view={view} drill={c.drill} toolSlot={toolSlot} />
      ) : (
        <p className="hint">
          {current
            ? 'Не найдены исходники блока «' + current.name + '».'
            : 'Добавьте контейнер на схеме.'}
        </p>
      )}
    </section>
  )
}
