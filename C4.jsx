import React, { useEffect, useMemo, useRef, useState } from 'react'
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
import { Badge, Tool } from './Canvas.jsx'
import { CodeMap } from './Live.jsx'
import { LevelHelp } from './LevelHelp.jsx'
import { ReplayButton, Writing } from './Replay.jsx'
import { writingBlock } from './writing.mjs'
import { projectId } from './store.jsx'
import { architectureView, components, indexedModel } from './c4.mjs'
import { symbolCatalog } from './classes.mjs'
import { SheetDialog } from './SheetDialog.jsx'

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

function diagram(view, narrow) {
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
    const card = { width, height: height + extraTitle }
    g.setNode(n.id, card)
    if (n.inside) g.setParent(n.id, '@scope')
  }
  view.edges.forEach((e, i) => {
    const width = Math.min(view.overview ? 170 : 250, e.label.length * 8 + 18)
    const lines = Math.ceil(e.label.length / 19)
    const captionHeight = Math.max(1, lines) * 18 + 8
    const height = view.overview ? captionHeight : 27
    g.setEdge(e.source, e.target, { width, height, labelpos: 'c', ...e }, String(i))
  })
  layout(g)
  return {
    ...g.graph(),
    scope: g.node('@scope'),
    nodes: view.nodes.map((n) => ({ ...n, ...g.node(n.id) })),
    links: g.edges().map((id) => g.edge(id)),
  }
}
function ComponentLinks({ view, node, name }) {
  const outgoing = view.edges.filter((edge) => edge.source === node.id)
  if (!outgoing.length) return null

  return (
    <details open={outgoing.length <= 3}>
      <summary>Связи · {outgoing.length}</summary>
      {outgoing.map((edge, index) => (
        <div key={index}>
          {edge.label} → {name(edge.target)}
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

function Compact({ view, drill, writing }) {
  const name = (id) => view.nodes.find((n) => n.id === id)?.name
  const group = (inside) =>
    view.nodes
      .filter((n) => !!n.inside === inside)
      .map((n) => (
        <section key={n.id} data-writing={writing === n.id || undefined}>
          <small>{n.role}</small>
          {n.open ? (
            <button onClick={() => drill(n)}>
              {n.name}
              <ChevronRight />
            </button>
          ) : (
            <strong>{n.name}</strong>
          )}
          {n.fields ? <FieldPreview node={n} /> : <p>{n.description}</p>}
          <ComponentLinks view={view} node={n} name={name} />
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
export function Drawing({ view, drill }) {
  const writing = writingBlock(view.nodes, React.useContext(Writing))
  const database = !view.overview && view.note && view.nodes.some((node) => node.kind === 'database')
  const ref = useRef(),
    [size, resize] = useState([800, 600]),
    [zoom, setZoom] = useState(1),
    [full, expand] = useState(Boolean(database))
  const narrow = size[0] < 620
  const largeView = view.nodes.length > 12 || view.edges.length > 24
  const preferList = narrow || (largeView && !view.overview)
  const small = preferList && !!(view.boundary || view.note)
  const compact = small && !full
  useEffect(() => {
    if (!writing) return
    const node = ref.current.querySelector('[data-writing]')
    node?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [writing, compact])
  const branching = database && view.nodes.length > 2
  const vertical = !branching && (narrow || (view.note && !view.center && size[0] < 940))
  const d = useMemo(() => (compact ? null : diagram(view, vertical)), [view, vertical, compact])
  useEffect(() => {
    const obs = new ResizeObserver(([e]) => resize([e.contentRect.width, e.contentRect.height]))
    obs.observe(ref.current)
    return () => obs.disconnect()
  }, [])
  const fitScale = d ? Math.min(1.12, size[0] / d.width, size[1] / d.height) : 1
  const readableScale = Math.max(view.note ? 0.78 : 0.82, fitScale)
  const initialScale = database ? fitScale : readableScale
  const scale = initialScale * zoom
  const rect = (n) => ({
    width: n.width,
    height: n.height,
    left: n.x - n.width / 2,
    top: n.y - n.height / 2,
  })
  return (
    <div className={view.overview ? 'drawing classDiagram' : 'drawing'}>
      <div className="viewport" ref={ref} tabIndex={0}>
        {compact ? (
          <Compact view={view} drill={drill} writing={writing} />
        ) : (
          <div className="bounds" style={{ width: d.width * scale, height: d.height * scale }}>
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
                {d.links.map((e, i) => (
                  <polyline
                    key={i}
                    points={e.points.map((p) => p.x + ',' + p.y).join(' ')}
                    fill="none"
                    stroke="var(--muted)"
                    strokeWidth="1.7"
                    strokeDasharray={e.estimated ? '6 5' : undefined}
                    strokeLinejoin="round"
                    markerEnd="url(#tip)"
                  />
                ))}
              </svg>
              {d.links.map((e, i) => (
                <span className="edgeCaption" key={i} title={e.label} style={rect(e)}>
                  {e.label}
                </span>
              ))}
              {d.nodes.map((n) => {
                const Tag = n.open ? 'button' : 'div'
                const icons = { person: UserRound, system: Boxes, part: Component }
                const Icon = n.drillable ? Braces : icons[n.kind]
                const internal = !n.outside && (n.inside || n.kind === 'system' || n.fields)
                return (
                  <Tag
                    key={n.id}
                    data-writing={writing === n.id || undefined}
                    title={n.description}
                    className={'entity ' + (internal ? 'internal' : '')}
                    style={rect(n)}
                    onClick={n.open ? () => drill(n) : undefined}
                  >
                    <span>
                      {Icon ? <Icon /> : <Badge kind={n.kind} />}
                      <strong>{n.name}</strong>
                      {!!n.open && <ChevronRight />}
                    </span>
                    <small>{n.role}</small>
                    {n.fields ? <FieldPreview node={n} /> : <span>{n.description}</span>}
                  </Tag>
                )
              })}
            </div>
          </div>
        )}
      </div>
      <div className="scale">
        {small && <button onClick={() => expand(!full)}>{compact ? 'Диаграмма' : 'Список'}</button>}
        {!compact && (
          <>
            <Tool
              label="Уменьшить C4"
              icon={Minus}
              onClick={() => setZoom(Math.max(Math.min(0.45, fitScale / initialScale), zoom / 1.3))}
            />
            <Tool label="Вписать C4" icon={Scan} onClick={() => setZoom(fitScale / initialScale)} />
            <Tool label="Увеличить C4" icon={Plus} onClick={() => setZoom(Math.min(100, zoom * 1.3))} />
          </>
        )}
      </div>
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

export function Explorer({ c, go, live, report, m }) {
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
        {level < 4 && <ReplayButton live={live} />}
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
      ) : view.nodes.length ? (
        <Drawing key={level + current?.id} view={view} drill={c.drill} />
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
