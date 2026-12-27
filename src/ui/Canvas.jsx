import React, { useEffect, useMemo, useState } from 'react'
import {
  ReactFlow,
  BaseEdge,
  Handle,
  Position,
  MarkerType,
  applyNodeChanges,
  getBezierPath,
  ViewportPortal,
} from '@xyflow/react'
import { busRoute, connectionBuses, directionOf } from '../diagram/buses.mjs'
import { DirectionKey, DirectionPaths, useNeighborhood } from './Neighborhood.jsx'
import { BusDock, BusLayer } from './ConnectionBus.jsx'
import {
  PanelsTopLeft,
  Component,
  Smartphone,
  Box,
  Database,
  Table2,
  Layers,
  Settings2,
  Zap,
  Globe,
  Minus,
  Plus,
  Scan,
  Focus,
  Waypoints,
  GitFork,
  UserRound,
  FileCode,
  Braces,
  Boxes,
  ChevronRight,
} from 'lucide-react'
import { kinds } from '../shared/model.mjs'
import { edgeKey } from '../shared/graph.mjs'
import { nestedRoutes, outerLane, routeLink } from '../diagram/routing.mjs'
import { fileViewport } from './fileLayout.mjs'
import { MapBus, MapBusPanel, useMapBus } from './MapBus.jsx'
import { branchViewport, catalogViewport, focusViewport, restoreViewport } from './nested.mjs'
import { Mark, Review } from './Review.jsx'
const icons = {
  class: Box,
  system: Boxes,
  component: Component,
  file: FileCode,
  method: Braces,
  part: Component,
  client: PanelsTopLeft,
  mobile: Smartphone,
  native: PanelsTopLeft,
  service: Box,
  database: Database,
  table: Table2,
  area: Layers,
  queue: Layers,
  worker: Settings2,
  library: Component,
  cache: Zap,
  external: Globe,
  person: UserRound,
}
export function Badge({ kind }) {
  const Icon = icons[kind]
  return (
    <span className={'badge ' + kind}>
      <Icon aria-hidden size={19} />
    </span>
  )
}
export function Tool({ icon: Icon, label, ...props }) {
  return (
    <button type="button" aria-label={label} title={label} {...props}>
      <Icon aria-hidden size={17} />
    </button>
  )
}

function frameHandles({ w, h }) {
  if (!w || !h) return
  // При смене данных React Flow иначе убирает стрелки на кадр до повторного замера узлов.
  const center = { y: h / 2, width: 0, height: 0 }
  return [
    { ...center, type: 'target', position: Position.Left, x: 0 },
    { ...center, type: 'source', position: Position.Right, x: w },
  ]
}

const fileForms = { one: 'файл', few: 'файла', many: 'файлов' }
const fileCount = new Intl.PluralRules('ru')

function codeCaption(n) {
  if (n.delta) return { added: 'Добавлен', removed: 'Удалён', changed: 'Изменён' }[n.delta]
  if (n.kind === 'component')
    return n.files
      ? 'Компонент · ' + n.files + ' ' + fileForms[fileCount.select(n.files)]
      : 'Компонент'
  if (n.body && n.kind === 'file') return n.name
  if (n.kind === 'file') return n.languages?.[0] || 'Файл'
  if (n.kind === 'method') return n.source?.file?.split('/').at(-1) || n.tech
  return n.tech || kinds[n.kind]
}

function CodeBlock({ n, title }) {
  return (
    <div
      className={n.fileRow ? 'codeRow' : 'codeCard'}
      style={{ width: n.w, height: n.h }}
      data-kind={n.kind}
      data-planned={n.planned || undefined}
      title={title}
    >
      <Handle type="target" position={Position.Left} />
      <Mark id={n.id} />
      {n.fileRow ? (
        <>
          <span className="codeLineNumber">{n.source?.line}</span>
          <Badge kind={n.kind} />
          <strong>{n.name}</strong>
        </>
      ) : (
        <>
          <div className="codeMeta">
            <Badge kind={n.kind} />
            <span>{codeCaption(n)}</span>
            {n.expandable && (
              <span className="drillCue" title={'Открыть · ' + n.name}>
                <ChevronRight aria-hidden />
              </span>
            )}
          </div>
          <strong>{(n.body && n.source?.file?.split('/').at(-1)) || n.name}</strong>
        </>
      )}
      <Handle type="source" position={Position.Right} />
    </div>
  )
}

function Block({ data: { n, tall, language, diagram } }) {
  const person = n.kind === 'person'
  const description = n.purpose || n.tech || kinds[n.kind] || 'Компонент'
  const title = (n.original || n.name) + ' · ' + description
  if (n.fileRow || n.filePeer || n.codeCard)
    return <CodeBlock n={n} title={n.sectionPath ? n.sectionPath + '\n' + title : title} />
  let style = person ? 'block entryBlock' : 'block'
  if (n.w && n.depth !== -1) style += ' nestedBlock'
  if (n.kind === 'file' && n.name.length >= 16) style += ' codeName'
  if (n.planned) style += ' plannedBlock'
  if (!person && n.name.length > 20) style += ' longName'
  if (!person && n.name.length > 45) style += ' denseName'
  return (
    <div
      className={style}
      style={n.w ? { width: n.w, height: n.h } : undefined}
      title={n.sectionPath ? n.sectionPath + '\n' + title : title}
    >
      <Handle type="target" position={tall ? Position.Top : Position.Left} />
      <Badge kind={n.kind} />
      <Mark id={n.id} />
      <div>
        <strong>
          {diagram && /[_/]|[a-z][A-Z]/.test(n.name)
            ? n.name.split(/(?<=[_/])|(?<=[a-z])(?=[A-Z])/).map((part, i) => (
                <React.Fragment key={i}>
                  {i > 0 && <wbr />}
                  {part}
                </React.Fragment>
              ))
            : n.name}
        </strong>{' '}
        <small className={n.connectionHint && !n.delta ? 'connectionHint' : undefined}>
          {n.delta
            ? { added: 'Новый блок', removed: 'Удалён из кода', changed: 'Есть изменения' }[n.delta]
            : n.connectionHint || language || n.tech || kinds[n.kind]}
        </small>
      </div>
      {diagram && n.expandable && (
        <span className="srOnly">{kinds[n.kind] || 'Блок'}, открыть</span>
      )}
      {n.expandable && <ChevronRight className="drillCue" aria-hidden />}
      <Handle type="source" position={tall ? Position.Bottom : Position.Right} />
    </div>
  )
}

function sectionContents(frame) {
  if (frame.grouped) return 'Области данных'
  if (frame.catalog) return 'Таблицы'
  if (frame.level === 'C3') return 'Компоненты'
  if (frame.kind === 'class') return 'Методы'
  if (frame.kind === 'file') return 'Элементы'
  return 'Файлы'
}

const nodeTypes = {
  block: Block,
  boundary: ({ data }) => <div className="containerFrame">{data.name}</div>,
  level: ({ data: { frame, collapse, visit } }) =>
    frame.fileDetail ? (
      <div
        className="layerFrame filePanel"
        data-current
        data-kind={frame.kind}
        data-level={frame.level}
      >
        <div className="filePanelHeading">
          <Badge kind={frame.kind} />
          <div>
            <strong title={frame.name}>{frame.name}</strong>
            <span title={frame.parentName}>{frame.parentName}</span>
          </div>
          <button
            type="button"
            className="nopan nodrag foldBranch"
            aria-label={'Свернуть ' + frame.name}
            title={'Свернуть ' + frame.name}
            onClick={() => collapse(frame)}
          >
            <Minus aria-hidden />
          </button>
        </div>
      </div>
    ) : (
      <div
        className="layerFrame"
        data-level={frame.level}
        data-kind={frame.kind}
        data-long={frame.header >= 92 || undefined}
        data-current={frame.current || undefined}
      >
        <Handle type="target" position={Position.Left} />
        <Handle type="source" position={Position.Right} />
        <button
          type="button"
          className="nopan nodrag foldBranch"
          aria-label={'Свернуть ' + frame.name}
          title={'Свернуть ' + frame.name}
          onClick={(event) => {
            event.stopPropagation()
            collapse(frame)
          }}
        >
          <Minus aria-hidden />
        </button>
        <button
          type="button"
          className="nopan nodrag"
          title={'Выбрать блок ' + frame.name}
          aria-pressed={frame.current}
          onClick={(event) => {
            event.stopPropagation()
            if (!frame.current) visit(frame.key)
          }}
        >
          <b>{{ file: 'Файл', class: 'Класс' }[frame.kind] || frame.level}</b>{' '}
          <span>{frame.kind === 'database' ? frame.name.split(' · ')[0] : frame.name}</span>
          {frame.level !== 'C2' && (
            <small>
              {sectionContents(frame)} · {frame.shown}
              {frame.shown < frame.total ? ' из ' + frame.total : ''}
            </small>
          )}
        </button>
      </div>
    ),
}

function boundaryNode(name, parts) {
  const xs = parts.map((part) => part.position.x)
  const ys = parts.map((part) => part.position.y)
  return {
    id: '@boundary',
    type: 'boundary',
    data: { name },
    position: { x: Math.min(...xs) - 36, y: Math.min(...ys) - 58 },
    style: {
      width: Math.max(...xs) - Math.min(...xs) + 284,
      height: Math.max(...ys) - Math.min(...ys) + 182,
      pointerEvents: 'none',
    },
    zIndex: -1,
    draggable: false,
    selectable: false,
    focusable: false,
  }
}
function branchPath(p) {
  const { boxes, tall } = p.data
  const from = boxes.find((n) => n.id === p.source)
  const to = boxes.find((n) => n.id === p.target)
  if (!from || !to) return routeLink(p)
  const sign = Math.sign(tall ? to.y - from.y : to.x - from.x)
  if (!sign || (tall ? Math.abs(to.y - from.y) < 95 : Math.abs(to.x - from.x) < 225))
    return routeLink(p)
  const dx = tall ? 0 : sign * 108
  const dy = tall ? sign * 46 : 0
  const sides = tall ? [Position.Bottom, Position.Top] : [Position.Right, Position.Left]
  if (sign < 0) sides.reverse()
  return getBezierPath({
    sourceX: from.x + dx,
    sourceY: from.y + dy,
    sourcePosition: sides[0],
    targetX: to.x - dx,
    targetY: to.y - dy,
    targetPosition: sides[1],
  })
}

// У большой схемы React Flow убирает рёбра за пределами экрана. Общая
// шина должна оставаться видимой, даже если первая пара узлов ушла из окна.
function FrameBus({ bus, style, inspect, direction }) {
  const [hovered, point] = useState()
  const active = bus.ends?.find((end) => end.owner === hovered)
  const arrowId = React.useId()
  const markerEnd = 'url(#' + arrowId + ')'
  function click(event, part) {
    event.stopPropagation()
    inspect(part)
  }
  return (
    <svg className="frameBus" data-direction={direction} width="1" height="1">
      <defs>
        <marker
          id={arrowId}
          markerWidth="5"
          markerHeight="5"
          refX="5"
          refY="2.5"
          orient="auto-start-reverse"
        >
          <path d="M0 0 L5 2.5 L0 5Z" fill={style.stroke} style={{ fill: 'context-stroke' }} />
        </marker>
      </defs>
      <g className="branchStem" onClick={(event) => click(event, bus)}>
        <BaseEdge path={bus.spine} interactionWidth={16} style={style} />
        {bus.stem && (
          <BaseEdge
            path={bus.stem}
            interactionWidth={16}
            style={style}
            markerEnd={bus.incoming ? markerEnd : undefined}
            markerStart={!bus.incoming && bus.edges[0].both ? markerEnd : undefined}
          />
        )}
        {bus.dots.map((p) => (
          <circle key={p.y} cx={p.x} cy={p.y} r="3.3" fill={style.stroke} />
        ))}
      </g>
      {bus.ends?.map((end) => (
        <g
          key={end.owner}
          className="busTap"
          data-end={end.owner}
          onPointerEnter={() => point(end.owner)}
          onPointerLeave={() => point(undefined)}
          onClick={(event) => click(event, end)}
        >
          <BaseEdge
            path={end.path}
            style={style}
            markerEnd={end.incoming ? markerEnd : undefined}
            interactionWidth={16}
          />
        </g>
      ))}
      {active?.traces.map((d) => (
        <path key={d} className="branchTrace" d={d} markerEnd={markerEnd} />
      ))}
    </svg>
  )
}

function labelLimit(p) {
  const { contextWidth, branch, singleColumn, tall, crowded } = p.data
  if (contextWidth != null) {
    const available = Math.floor((contextWidth - 36) / 9)
    return available >= p.label?.length ? available : 0
  }
  if (branch) return singleColumn ? 26 : 9
  if (tall) return crowded ? 10 : 16
  if (Math.abs(p.sourceY - p.targetY) >= 70) return 16
  const gap = Math.abs(p.targetX - p.sourceX)
  return Math.max(4, Math.min(16, Math.floor((gap - 36) / 8)))
}

function Link(p) {
  const audit = React.useContext(Review)
  const badge = audit?.mark(p.id)
  const state = badge?.current.status
  const dashed = ['inferred', 'planned', 'unknown'].includes(state)
  const tint = { conflict: 'var(--red)', new: 'var(--accent)' }[state]
  const { hot, reverse, playing, speed, step, wiring } = p.data
  const bus = wiring?.bus
  const trace = bus && (hot || p.selected || p.data.trace)
  if (bus?.ends && !trace) return null
  const [path, x, y] =
    (trace ? wiring.trace : wiring?.arm) ||
    p.data.busRoute ||
    (p.data.branch ? branchPath(p) : routeLink(p))
  const limit = labelLimit(p)
  const text = limit ? p.label || '' : ''
  const label = text.length > limit ? text.slice(0, limit - 1) + '…' : text
  const packets = p.data.streams?.filter((stream) => stream.line === p.id) || [{}]
  const color = packets[0]?.color || 'var(--accent)'
  const style = {
    ...p.style,
    opacity: badge?.dim ? 0.24 : undefined,
    strokeDasharray: dashed ? '6 5' : p.style.strokeDasharray,
    stroke: hot ? color : tint || p.style.stroke,
  }
  return (
    <>
      {bus && !trace && (
        <path className="branchTrace" d={wiring.trace[0]} markerEnd={p.markerEnd} />
      )}
      <BaseEdge
        {...{
          id: p.id,
          label,
          labelStyle: p.labelStyle,
          labelBgStyle: p.labelBgStyle,
          labelBgPadding: p.labelBgPadding,
          markerEnd: reverse || (bus?.incoming && !trace) ? undefined : p.data.arrow || p.markerEnd,
          markerStart:
            reverse || (p.data.both && (!bus || bus.incoming || trace))
              ? p.data.backArrow || p.markerEnd
              : undefined,
          interactionWidth: 24,
        }}
        path={path}
        labelX={x}
        labelY={y}
        style={style}
      />
      {badge && state !== 'code' && (
        <foreignObject className="auditEdge" x={x - 13} y={y - 38} width="26" height="26">
          <Mark id={p.id} inline />
        </foreignObject>
      )}
      {hot &&
        speed &&
        packets.map((packet, index) => (
          <circle
            className="packet"
            key={step + '-' + index}
            r="6"
            style={{
              fill: packet.color,
              animationDelay: index * 0.22 + 's',
              offsetPath: 'path("' + path + '")',
              animationDuration: (1.55 - (packets.length - 1) * 0.22) / speed + 's',
              animationDirection: reverse ? 'reverse' : 'normal',
              animationPlayState: playing ? 'running' : 'paused',
            }}
          />
        ))}
    </>
  )
}
const edgeTypes = { stream: Link }
// Между колонками оставляем место для обеих полос шины.
const portraitColumnScale = 1.52
const portraitRowScale = 0.52

function needsPortraitLayout(model) {
  if (!model.boundary && model.nodes[0]?.kind !== 'part') return true
  const xs = model.nodes.map((node) => node.x)
  const ys = model.nodes.map((node) => node.y)
  const width = Math.max(...xs) - Math.min(...xs)
  const rotatedWidth = (Math.max(...ys) - Math.min(...ys)) * portraitColumnScale
  return rotatedWidth < width
}

const point = (n, tall) =>
  tall ? { x: n.y * portraitColumnScale, y: n.x * portraitRowScale } : { x: n.x, y: n.y }
const original = (p, tall) => ({
  x: Math.round(tall ? p.y / portraitRowScale : p.x),
  y: Math.round(tall ? p.x / portraitColumnScale : p.y),
})

function placePeople(people, nodes, tall) {
  if (!people?.length) return []
  const positions = new Map(nodes.map((node) => [node.id, point(node, tall)]))
  const occupied = [...positions.values()]
  const blocks = []
  for (const person of people) {
    const entry = person.entries.find(({ target }) => positions.has(target.id))
    if (!entry) continue
    const { x, y } = positions.get(entry.target.id)
    const top = Math.min(...occupied.map((position) => position.y))
    const candidates = [
      { x, y: y - 164 },
      { x: x - 336, y },
      { x: x + 336, y },
      { x, y: y + 164 },
      { x, y: top - 164 },
    ]
    const position = candidates.find((candidate) =>
      occupied.every((other) => {
        const horizontalGap = Math.abs(other.x - candidate.x)
        const verticalGap = Math.abs(other.y - candidate.y)
        // Учитываем размер карточки 212 × 88 и место для стрелок.
        return horizontalGap >= 252 || verticalGap >= 122
      }),
    )
    occupied.push(position)
    blocks.push({
      id: person.id,
      type: 'block',
      position,
      draggable: false,
      connectable: false,
      selectable: false,
      focusable: true,
      ariaRole: 'button',
      domAttributes: {
        'aria-haspopup': 'dialog',
        'aria-describedby': undefined,
        'aria-description': 'Открыть взаимодействия',
      },
      data: { n: { id: person.id, kind: 'person', name: person.name, tech: 'Человек' }, tall },
    })
  }
  return blocks
}

function recordedPair(model, ids) {
  const route = [...new Set(ids)]
  const participants = route.map((id) => model.nodes.find((node) => node.id === id))
  if (participants.some((node) => !node)) return model
  const nodes = participants.map((node, index) => ({ ...node, x: index * 310, y: 0 }))
  const edges = model.edges.filter((edge) => edge.source === route[0] && edge.target === route[1])
  return { nodes, edges }
}

function writingNeighborhood(model, id, tall) {
  const current = model.nodes.find((node) => node.id === id)
  if (!current || tall) return [id]
  const adjacent = new Set()
  for (const edge of model.edges) {
    if (edge.source === id) adjacent.add(edge.target)
    if (edge.target === id) adjacent.add(edge.source)
  }
  function distance(node) {
    return Math.max(Math.abs(node.x - current.x) / 720, Math.abs(node.y - current.y) / 540)
  }
  const nearby = model.nodes
    .filter((node) => adjacent.has(node.id) && distance(node) < 1)
    .sort((a, b) => distance(a) - distance(b))
    .slice(0, 2)
  return [id, ...nearby.map((node) => node.id)]
}

function blockClass(node, active, problem) {
  if (problem?.exact) {
    const contains = node.members?.some(
      (fn) => fn.file === problem.file && fn.line <= problem.line && fn.end >= problem.line,
    )
    if (node.id === problem.unit || contains) return 'lit warning'
  }
  if (!active?.ids?.includes(node.id)) return ''
  return active.issue ? 'lit warning' : 'lit'
}

export const StageFocus = React.createContext(null)

export function Canvas({
  m: model,
  layout,
  cameraKey,
  plainLinks,
  sel,
  routeMode,
  pick,
  collapse,
  visit: activateFrame,
  edit,
  wire,
  locked,
  epoch,
  active,
  problem,
  destination,
  chooseLink,
  people,
  onPerson,
  children,
}) {
  const generation = React.useContext(StageFocus)
  const phaseFor = (id, original) => {
    if (generation?.ids.has(id) || generation?.ids.has(original)) return generation.phase
  }
  const graph = React.useRef(null)
  const camera = useMemo(() => {
    if (!cameraKey) return
    try {
      const v = JSON.parse(localStorage.getItem(cameraKey))
      if (Number.isFinite(v?.x) && Number.isFinite(v.y) && v.zoom >= 0.01 && v.zoom <= 2.2) return v
    } catch {}
  }, [cameraKey])
  const manualCamera = React.useRef(!!camera)
  const anchoredCatalog = React.useRef(false)
  const catalogOrigin = React.useRef()
  const cameraScope = React.useRef()
  const viewportSize = React.useRef()
  const [busMenu, mountMenu] = useState(null)
  const audit = React.useContext(Review)
  const allRoutes = routeMode?.all ?? !layout?.focusRoutes
  const dockPinned = !!React.useContext(BusDock)?.selection?.pinned
  const [flow, init] = useState(null),
    [percent, zoom] = useState(Math.round((camera?.zoom || 1) * 100))
  const portrait = () =>
    layout
      ? (graph.current?.clientWidth || innerWidth) < 835
      : innerWidth < 680 || (innerWidth <= 1000 && innerHeight > innerWidth)
  const [portraitScreen, vertical] = useState(portrait)
  const tall = useMemo(
    () =>
      portraitScreen &&
      !layout?.frames &&
      !layout?.horizontal &&
      needsPortraitLayout(layout || model),
    [portraitScreen, model, layout],
  )
  const compact = tall && active?.recorded
  const m = useMemo(
    () => (compact ? recordedPair(model, active.ids) : model),
    [compact, model, active?.ids],
  )
  const peopleBlocks = useMemo(() => placePeople(people, m.nodes, tall), [people, m.nodes, tall])
  const entries = useMemo(() => {
    const visible = new Set(m.nodes.map(({ id }) => id))
    const shown = new Set(peopleBlocks.map(({ id }) => id))
    const links = []
    for (const person of people || []) {
      if (!shown.has(person.id)) continue
      for (const { target, scenarios } of person.entries) {
        if (!visible.has(target.id)) continue
        const action = scenarios[0]?.steps[0].action || person.action
        links.push({
          source: person.id,
          target: target.id,
          label: 'Вход',
          entry: true,
          ariaLabel: 'Вход · ' + person.name + ' → ' + target.name + '. ' + action,
        })
      }
    }
    return links
  }, [m.nodes, people, peopleBlocks])
  useEffect(() => {
    const on = () => vertical(portrait())
    if (layout && graph.current) {
      const observer = new ResizeObserver(on)
      observer.observe(graph.current)
      return () => observer.disconnect()
    }
    addEventListener('resize', on)
    return () => removeEventListener('resize', on)
  }, [])
  const data = useMemo(() => {
    const blocks = m.nodes.map((n) => ({
      id: n.id,
      type: 'block',
      initialWidth: n.w || (layout ? 212 : undefined),
      initialHeight: n.h || (layout ? 88 : undefined),
      handles: layout?.frames ? frameHandles(n) : undefined,
      draggable: !n.context && !locked,
      connectable: !n.context && !locked && !!wire,
      domAttributes: {
        'aria-description': n.sectionPath,
        'data-change': n.delta,
        'data-context': n.context && n.id !== '@empty' ? 'true' : undefined,
        'data-writing': active?.writing === n.id || undefined,
        'data-generating': phaseFor(n.id, n.originalId),
      },
      position: point(n, tall),
      data: { n, tall, language: active?.languages?.get(n.id), diagram: !!layout },
      selected: n.id === sel || n.id === destination?.id,
      style: {
        '--arrival': active?.streams?.find((stream) => stream.frame.node.id === n.id)?.color,
      },
      className: (layout ? 'nopan ' : '') + blockClass(n, active, problem),
      ariaRole: layout ? 'button' : undefined,
      // На схеме имя берём из карточки вместе с числом сущностей или полей.
      ariaLabel: layout ? undefined : n.name + ', ' + (kinds[n.kind] || n.tech || 'Компонент'),
    }))
    if (layout?.frames) {
      const frames = layout.frames.map((frame, i) => ({
        id: frame.id,
        type: 'level',
        initialWidth: frame.width,
        initialHeight: frame.height,
        handles: frameHandles(frame),
        data: { frame, collapse, visit: activateFrame },
        domAttributes: {
          'data-writing': active?.writing === frame.key || undefined,
          'data-generating': phaseFor(frame.key, frame.id),
        },
        position: { x: frame.x, y: frame.y },
        style: { width: frame.width, height: frame.height, pointerEvents: 'none' },
        zIndex: i - layout.frames.length,
        draggable: false,
        connectable: false,
        selectable: false,
        focusable: false,
      }))
      return [...frames, ...blocks]
    }
    if (!m.boundary) return [...blocks, ...peopleBlocks]
    const parts = blocks.filter((block) => !block.data.n.context || block.id === '@empty')
    return [boundaryNode(m.boundary, parts), ...blocks]
  }, [
    m,
    tall,
    sel,
    active,
    locked,
    problem,
    destination,
    peopleBlocks,
    layout,
    generation,
    collapse,
    activateFrame,
  ])
  const [nodes, setNodes] = useState(data)
  React.useLayoutEffect(() => setNodes(data), [data])
  const connections = useMemo(() => {
    if (plainLinks) return { buses: new Map() }
    return connectionBuses(m)
  }, [m, plainLinks])
  const { buses } = connections
  const fileWiring = layout?.fileWiring
  const canFocusRoutes =
    layout?.allEdges &&
    (fileWiring || layout.frames.length > 1) &&
    !active?.lines &&
    !active?.writing &&
    m.nodes.length === layout.nodes.length
  const neighborhood = useMemo(() => {
    if (canFocusRoutes) return { nodes: m.nodes, edges: layout.allEdges }
    if (!entries.length) return m
    return {
      nodes: [...m.nodes, ...peopleBlocks.map(({ data }) => data.n)],
      edges: [...m.edges, ...entries],
    }
  }, [m, entries, peopleBlocks, canFocusRoutes, layout?.allEdges])
  const [marked, markBlock] = useState()
  const markedId =
    marked?.key === cameraKey && marked?.scope === layout?.activeFrame?.key && marked?.id
  const { focus: around, handlers } = useNeighborhood(
    neighborhood,
    canFocusRoutes ? markedId || sel : undefined,
    !!fileWiring,
  )
  const bounds = useMemo(() => {
    const result = new Map()
    for (const { id, position, data } of nodes) {
      if (!data.n) continue
      const large = data.n.context && id !== '@empty'
      const w = data.n.w / 2 || (large ? 126 : 106)
      const h = data.n.h / 2 || (large ? 56 : 44)
      result.set(id, {
        id,
        x: position.x + w,
        y: position.y + h,
        w,
        h,
        overflow: data.n.overflow,
        kind: data.n.kind,
        frameKey: data.n.frameKey,
      })
    }
    // Зарезервировать место под ещё не показанные блоки, в том числе для обхода стрелок.
    for (const n of layout?.nodes || []) {
      if (result.has(n.id)) continue
      const p = point(n, tall)
      const w = n.w / 2 || 106,
        h = n.h / 2 || 44
      result.set(n.id, {
        id: n.id,
        x: p.x + w,
        y: p.y + h,
        w,
        h,
        overflow: n.overflow,
        kind: n.kind,
        frameKey: n.frameKey,
      })
    }
    return result
  }, [nodes, layout, tall])
  // Наведение меняет только подсветку. Сеть и список рёбер не зависят от курсора.
  const visible = fileWiring ? layout.edges : neighborhood.edges
  const shared =
    canFocusRoutes &&
    !fileWiring &&
    !audit &&
    !allRoutes &&
    !visible.some((e) => e.delta || e.items.some((l) => l.planned))
  const route = useMapBus({
    enabled: shared,
    edges: visible,
    boxes: bounds,
    frames: layout?.frames,
    graph,
    flow,
    cameraKey,
  })
  const { network } = route
  const highlight =
    active?.highlight && !route.open
      ? visible.find((e) => e.items?.some((item) => item.id === active.highlight))
      : undefined
  const pair = route.pair || (network && !markedId ? highlight : undefined)
  const pinned = dockPinned || (route.open && !!route.pin)
  const focus = route.open || pair ? null : around
  const displayNodes = useMemo(() => {
    if (!focus && !pair) return nodes
    return nodes.map((node) => ({
      ...node,
      domAttributes: {
        ...node.domAttributes,
        'data-neighbor': focus?.roles.get(node.id),
        'data-trace':
          pair &&
          (node.id === pair.source ? 'source' : node.id === pair.target ? 'target' : undefined),
      },
    }))
  }, [nodes, focus, pair])
  const wiring = useMemo(() => {
    if (fileWiring) return fileWiring
    if (network || (!layout?.frames && !layout?.reserve)) return null
    return nestedRoutes(visible, bounds, layout.frames || [])
  }, [visible, bounds, layout?.frames, layout?.reserve, fileWiring, network])
  const edges = useMemo(() => {
    if (network) return []
    const boxes = [...bounds.values()]
    const singleColumn = tall && layout?.compact && boxes.every((box) => box.x === boxes[0].x)
    const groups = Map.groupBy(visible, (e) => e.source + ':' + e.target)
    return visible
      .map((e) => {
        const peers = groups.get(e.source + ':' + e.target),
          back = groups.get(e.target + ':' + e.source)
        const selected = pair ? pair === e : edgeKey(e) === sel
        const dir = active?.paths?.find(
          ([a, b]) =>
            (a === e.source && b === e.target) || (!back && a === e.target && b === e.source),
        )
        const reverse = dir?.[0] === e.target
        const chosen = dir && (peers.find((item) => item.label === active.label) || peers[0])
        const hot =
          e === chosen ||
          e === highlight ||
          active?.lines?.includes(edgeKey(e)) ||
          (active?.fn && (active.fn === e.fn || e.callers?.includes(active.fn)))
        const bundled = !e.entry && (buses.has(e.source) || buses.has(e.target))
        const reveal = hot || selected
        const direction = directionOf(e, focus)
        if (bundled && (focus || !reveal)) return null
        const wire = wiring?.get(e)
        const activeRoute = hot && wire?.bus?.ends
        const idleClass = bundled || wire?.bus?.ends ? 'busFlow' : undefined
        const emphasis = direction && {
          stroke: 'var(--' + direction + ')',
          strokeWidth: fileWiring ? 2 : 3,
        }
        // Общая часть принадлежит владельцу шины. Остальные узлы выделяют только свой путь.
        const busDirection = direction && focus.id === wire?.bus?.owner ? direction : undefined
        const arrow = direction && 'url(#' + focus.prefix + direction + ')'
        const lineStyle = {
          strokeWidth: 1.75,
          strokeDasharray: e.delta === 'added' || e.proof || e.estimated ? '7 5' : undefined,
          stroke:
            e.delta === 'removed'
              ? 'var(--red)'
              : e.delta || e.entry || e.proof || e.fn
                ? 'var(--accent)'
                : '#87949f',
        }

        const lane = bundled
          ? 0
          : peers.indexOf(e) + (back && e.source > e.target ? back.length : 0)
        const count = peers.length + (back?.length || 0)
        const spacing = Math.min(28, 64 / Math.max(1, count - 1))
        return {
          ...e,
          type: 'stream',
          data: {
            ...active,
            reverse: !focus && reverse,
            hot: !focus && hot,
            arrow,
            backArrow:
              direction && e.both
                ? 'url(#' +
                  focus.prefix +
                  (direction === 'incoming' ? 'outgoing' : 'incoming') +
                  ')'
                : undefined,
            observed: Boolean(e.proof),
            branch: layout?.compact,
            contextWidth: layout?.reserve && wire?.arm?.[3],
            crowded: m.nodes.length > 4,
            singleColumn,
            both: e.both,
            tall,
            boxes,
            wiring: wire,
            busDirection,
            busStyle: busDirection ? { ...lineStyle, ...emphasis } : lineStyle,
            stem: wire?.bus?.edges[0] === e,
            trace: direction && !busDirection,
            inspectBus: (bus) =>
              canFocusRoutes && !audit ? route.show(bus.edges) : pick(edgeKey(e), bus),
            busRoute: bundled && busRoute(buses, bounds, e.source, e.target),
            shift: bundled ? 0 : (lane - (count - 1) / 2) * spacing,
          },
          id: edgeKey(e),
          selected,
          selectable: !e.entry,
          focusable: !bundled,
          ariaRole: e.entry ? 'button' : undefined,
          domAttributes: e.entry
            ? { 'aria-haspopup': 'dialog', 'aria-describedby': undefined }
            : undefined,
          className: [
            e.delta && 'edge-' + e.delta,
            e.entry && 'entryLink',
            focus && !direction ? 'fadedLink' : idleClass,
          ]
            .filter(Boolean)
            .join(' '),
          ariaLabel: e.ariaLabel || e.source + ' → ' + e.target + ' ' + e.label,
          interactionWidth: 30,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            ...(layout?.frames && { markerUnits: 'userSpaceOnUse', orient: 'auto-start-reverse' }),
            width: layout?.frames ? 14 : 18,
            height: layout?.frames ? 14 : 18,
            color: e.entry || selected || activeRoute ? 'var(--accent)' : '#87949f',
          },
          style: {
            ...lineStyle,
            ...(activeRoute && { strokeWidth: 3 }),
            ...(selected && e.delta !== 'removed' && { stroke: 'var(--accent)', strokeWidth: 3 }),
            ...emphasis,
          },
          label:
            fileWiring ||
            wire?.bus ||
            (bundled && hot) ||
            (layout?.frames && (!e.caption || layout.narrow))
              ? ''
              : e.label,
          labelStyle: { fontSize: layout ? 16 : 14, fontWeight: 500, fill: 'var(--muted)' },
          labelBgStyle: { fill: 'var(--paper)' },
          labelBgPadding: [6, 4],
        }
      })
      .filter(Boolean)
  }, [
    m,
    visible,
    sel,
    active,
    tall,
    buses,
    bounds,
    focus,
    layout,
    wiring,
    pick,
    network,
    pair,
    highlight,
    canFocusRoutes,
    audit,
  ])
  const follow = active?.follow && (active.writing || tall || m.nodes.length > 10)
  const focusIds = active?.writing ? writingNeighborhood(m, active.writing, tall) : active?.ids
  const focusKey = follow ? JSON.stringify([...new Set(focusIds)]) : ''
  const viewportOptions = useMemo(() => {
    const padding = tall ? 0.09 : 0.12
    if (destination && !follow) {
      return { nodes: [destination], padding, maxZoom: 1.1 }
    }
    if (!focusKey) return { padding, maxZoom: 1.2 }
    return {
      nodes: JSON.parse(focusKey).map((id) => ({ id })),
      padding: { left: '60px', right: '16px', y: '18px' },
      maxZoom: active?.writing ? 0.96 : 1.2,
    }
  }, [focusKey, tall, active?.writing, destination, follow])
  const layoutRef = React.useRef(layout)
  const fit = (automatic = false) => {
    if (automatic !== true) manualCamera.current = !!cameraKey
    const layout = layoutRef.current
    if (layout?.nodes.length) {
      const host = graph.current
      if (!host?.clientWidth || !host.clientHeight) return
      if (layout.fileWiring)
        return flow?.setViewport(fileViewport(layout, host, automatic === true))
      const points = layout.nodes
        .filter((n) => !n.overflow || !automatic)
        .map((n) => ({ ...point(n, tall), w: n.w || 212, h: n.h || 88 }))
      const outer = layout.frames?.[0] || layout.reserve
      if (layout.frames?.length) points.push(...layout.frames)
      else if (outer) points.push(outer)
      const x = Math.min(...points.map((p) => p.x)),
        y = Math.min(...points.map((p) => p.y))
      const width = Math.max(...points.map((p) => p.x + p.w)) - x
      const height = Math.max(...points.map((p) => p.y + p.h)) - y
      // Проходы обратных стрелок масштабируются вместе с холстом, поля окна — нет.
      const widthWithRoutes = outer?.stacked ? width + 2 * outerLane : width
      const sideSpace = outer && host.clientWidth > 800 ? 50 : 26
      const paddingX = outer?.stacked ? 16 : sideSpace
      let controls = outer ? 136 : 144
      let offsetY = outer ? 12 : 0
      if (network) {
        controls = 166
        offsetY = 26
      } else if (generation && host.clientHeight < 480) {
        controls = 72
        offsetY = 24
      }
      const keepReadable = !generation && automatic === true && !outer && !layout.horizontal
      let zoom = Math.max(
        keepReadable ? 0.82 : 0.03,
        Math.min(
          1.12,
          (host.clientWidth - paddingX) / widthWithRoutes,
          (host.clientHeight - controls) / height,
        ),
      )
      const frame = layout.activeFrame
      const selected = layout.nodes.find((n) => n.id === sel && n.frameKey === frame?.key)
      if (automatic === true && frame?.catalog) {
        flow?.setViewport(catalogViewport(frame, host, selected))
        return
      }
      // На большом холсте сохраняем читаемым открытый блок. Весь граф
      // остаётся доступен панорамированием и по кнопке «Вписать в окно».
      const comparingSystems = layout.frames?.filter((item) => item.depth === 0).length > 1
      const canFocus = automatic === true && !comparingSystems && !route.open
      const focusSelection = selected && canFocusRoutes && !allRoutes
      if (canFocus && focusSelection && zoom < 0.6) {
        const viewport = focusViewport(layout, host, sel)
        if (viewport) return flow?.setViewport(viewport)
      }
      const selectedOverview = frame?.depth === 0 && layout.frames.length > 1 && selected
      const focusBranch = frame?.depth > 0 || selectedOverview
      if (canFocus && focusBranch && zoom < 0.48) {
        // Показываем родителя целиком, только если для этого не придётся мельчить текст.
        const parent = layout.frames.find((section) => section.key === frame.scope)
        if (parent && frame.depth > 1) {
          const parentZoom = Math.min(
            1,
            (host.clientWidth - 48) / parent.width,
            (host.clientHeight - 136) / parent.height,
          )
          if (parentZoom >= 0.8) {
            flow?.setViewport({
              x: host.clientWidth / 2 - (parent.x + parent.width / 2) * parentZoom,
              y: host.clientHeight / 2 - (parent.y + parent.height / 2) * parentZoom,
              zoom: parentZoom,
            })
            return
          }
        }
        zoom = Math.min(1, Math.max(0.64, (host.clientWidth - 80) / Math.max(frame.width, 600)))
        const px = selected
          ? selected.x + selected.w / 2
          : frame.x + Math.min(frame.width / 2, host.clientWidth / (2 * zoom))
        const py = selected
          ? selected.y + selected.h / 2
          : frame.y + Math.min(frame.height / 2, (host.clientHeight - 130) / (2 * zoom))
        flow?.setViewport({
          x: host.clientWidth / 2 - px * zoom,
          y: host.clientHeight / 2 - py * zoom,
          zoom,
        })
        return
      }
      const center = layout.nodes.find((n) => n.id === layout.hub)
      const focus =
        center &&
        automatic === true &&
        (width * zoom > host.clientWidth || height * zoom > host.clientHeight)
      const px = focus ? point(center, tall).x + 106 : x + width / 2
      const py = focus ? point(center, tall).y + 44 : y + height / 2
      flow?.setViewport({
        x: host.clientWidth / 2 - px * zoom,
        y: host.clientHeight / 2 - py * zoom - offsetY,
        zoom,
      })
      return
    }
    const options = automatic === true ? viewportOptions : { padding: 0.12, maxZoom: 1.2 }
    const tools = graph.current?.querySelector('.mapTools')
    let padding = options.padding
    if (tools) {
      const chat = graph.current.querySelector('.requestSlot')
      const clearance = buses.size ? 52 : 20
      // Отступ нужен только при вписывании. Перетаскивать схему можно по всей площади.
      padding = {
        x: '16px',
        top: tools.offsetTop + tools.offsetHeight + 12 + 'px',
        bottom: (chat?.offsetHeight ?? 0) + clearance + 'px',
      }
    }
    flow?.fitView({
      ...options,
      padding,
      duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180,
    })
  }
  function canvasSize() {
    const host = graph.current
    return { width: host.clientWidth, height: host.clientHeight }
  }

  function restoreCamera(saved) {
    const position = restoreViewport(layout, saved, graph.current)
    manualCamera.current = !!position
    if (position) flow.setViewport(position)
    else fit(true)
  }

  React.useLayoutEffect(() => {
    const previous = layoutRef.current
    layoutRef.current = layout
    if (pinned || !flow) return
    if (layout) {
      if (cameraScope.current !== cameraKey) {
        const firstView = cameraScope.current === undefined
        const fromOverview = previous?.activeFrame?.depth === 0 && previous.frames.length > 1
        if (fromOverview && layout.activeFrame?.catalog) {
          catalogOrigin.current = {
            key: cameraScope.current,
            viewport: flow.getViewport(),
            manual: manualCamera.current,
            ...canvasSize(),
          }
        }
        cameraScope.current = cameraKey
        viewportSize.current = canvasSize()
        anchoredCatalog.current = false
        // Масштаб раскрытой базы не должен заменять исходный обзор C2.
        const returningFromCatalog =
          previous?.activeFrame?.catalog && layout.activeFrame?.depth === 0
        if (firstView || returningFromCatalog) {
          const origin = catalogOrigin.current
          catalogOrigin.current = undefined
          const { width, height } = viewportSize.current
          const sameSize = origin && origin.width === width && origin.height === height
          if (sameSize && origin.key === cameraKey) {
            manualCamera.current = origin.manual
            flow.setViewport(origin.viewport)
            return
          }
          return restoreCamera(camera)
        }
        // Только общий C2 использует те же координаты, что и контекст.
        const sharedOverview = (model) => model?.frames?.length === 1 && model.frames[0].key === ''
        if (
          (previous?.reserve && sharedOverview(layout)) ||
          (layout.reserve && sharedOverview(previous))
        )
          return
        // Карточку базы удерживаем и при первом раскрытии с общего плана C2.
        const openingCatalog = layout.activeFrame?.catalog
        const keepPosition = openingCatalog || manualCamera.current || previous?.frames?.length > 1
        const anchor =
          flow && keepPosition
            ? branchViewport(
                previous,
                layout,
                flow.getViewport(),
                graph.current,
                !manualCamera.current,
                sel,
              )
            : undefined
        if (anchor) {
          if (openingCatalog) anchoredCatalog.current = true
          else manualCamera.current = true
          flow.setViewport(anchor)
          return
        }
        // При переходе из списка к невидимой базе старая позиция может увести за край.
        if (openingCatalog) {
          manualCamera.current = false
          fit(true)
          return
        }
        return restoreCamera(camera)
      }
      if (!manualCamera.current && !anchoredCatalog.current) fit(true)
      return
    }
    const t = setTimeout(() => fit(true), 70)
    return () => clearTimeout(t)
  }, [
    flow,
    epoch,
    tall,
    focusKey,
    pinned,
    destination,
    layout?.nodes.length,
    layout?.narrow,
    fileWiring,
    cameraKey,
  ])
  React.useLayoutEffect(() => {
    layoutRef.current = layout
  }, [layout])

  function revealCatalog() {
    const frame = layout?.activeFrame
    const host = graph.current
    if (!frame?.catalog || !flow || !host || pinned) return
    // После «Все сущности» возвращаем заголовок базы вместе с кнопкой сворачивания.
    const target = layout.nodes.find((n) => n.id === sel && n.frameKey === frame.key) || frame
    const { x, y, zoom } = flow.getViewport()
    const next = catalogViewport(target, host, null, {
      x: x + (target.x + target.w / 2) * zoom,
      y: y + (target.y + target.h / 2) * zoom,
      zoom,
      manual: manualCamera.current || target !== frame,
    })
    if (!next) return
    const samePosition = Math.abs(x - next.x) < 0.5 && Math.abs(y - next.y) < 0.5
    if (samePosition && zoom === next.zoom) return
    flow.setViewport(next)
  }

  // Список или слежение могут выбрать блок за пределами окна. Видимый блок
  // оставляем на месте, даже если выделение изменило набор подсвеченных стрелок.
  React.useLayoutEffect(() => {
    if (layout?.activeFrame?.catalog) return revealCatalog()
    if (!flow || !layout?.frames || !sel || pinned) return
    const node = layout.nodes.find((n) => n.id === sel)
    const host = graph.current
    if (!host || !node) return
    const { x, y, zoom } = flow.getViewport()
    const px = x + (node.x + node.w / 2) * zoom
    const py = y + (node.y + node.h / 2) * zoom
    if (px >= 0 && py >= 0 && px <= host.clientWidth && py <= host.clientHeight) return
    flow.setCenter(node.x + node.w / 2, node.y + node.h / 2, { zoom })
  }, [flow, sel, layout?.activeFrame?.key, active?.writing])
  const resizeCamera = React.useEffectEvent(() => {
    const before = viewportSize.current
    const size = canvasSize()
    viewportSize.current = size
    const resized = before && (before.width !== size.width || before.height !== size.height)
    if (resized && manualCamera.current && layout?.frames?.length === 1) {
      return restoreCamera({ ...flow.getViewport(), ...before })
    }
    if (!layout || (!manualCamera.current && !anchoredCatalog.current)) fit(true)
    else revealCatalog()
  })
  useEffect(() => {
    if (!flow || pinned) return
    let timer
    const observer = new ResizeObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(resizeCamera, 130)
    })
    const host = graph.current
    if (host) observer.observe(host)
    const chat = host?.querySelector('.requestSlot')
    if (chat) observer.observe(chat)
    const tools = host?.querySelector('.mapTools')
    if (tools) observer.observe(tools)
    return () => {
      clearTimeout(timer)
      observer.disconnect()
    }
  }, [flow, tall, focusKey, pinned, destination])
  function move(changes) {
    setNodes((old) => applyNodeChanges(changes, old))
    const done = changes.filter((c) => c.type === 'position' && !c.dragging && c.position)
    if (!locked && done.length)
      edit({
        ...m,
        nodes: m.nodes.map((n) => {
          const c = done.find((c) => c.id === n.id)
          return c ? { ...n, ...original(c.position, tall) } : n
        }),
      })
  }
  function visit(id) {
    markBlock()
    if (route.open) route.close()
    const person = peopleBlocks.find((block) => block.id === id)
    const entry = entries.find((edge) => edgeKey(edge) === id)
    if (person || entry) onPerson(person?.id || entry.source)
    else pick(id)
  }
  function clickBlock(event, node) {
    if (node.type === 'level') return
    const item = node.data.n
    if (
      network &&
      item.codeCard &&
      item.expandable &&
      !route.open &&
      markedId !== node.id &&
      !event.target.closest('.drillCue')
    ) {
      markBlock({ key: cameraKey, scope: layout.activeFrame?.key, id: node.id })
      return
    }
    visit(node.id)
  }
  const legend = <DirectionKey focus={focus} />
  const showBusMenu = children && buses.size > 0 && (percent < 20 || m.nodes.length >= 80)
  const scaleTools = (
    <div className="zoom tools" role="group" aria-label="Масштаб и связи">
      <Tool
        label="Уменьшить"
        icon={Minus}
        onClick={() => {
          manualCamera.current = true
          flow?.zoomOut()
        }}
      />
      <button
        title="Масштаб 100%"
        onClick={() => {
          manualCamera.current = true
          flow?.zoomTo(1)
        }}
      >
        {percent}%
      </button>
      <Tool
        label="Увеличить"
        icon={Plus}
        onClick={() => {
          manualCamera.current = true
          flow?.zoomIn()
        }}
      />
      <Tool icon={Scan} label="Вписать в окно" onClick={fit} />
      {layout?.frames?.length > 1 && (
        <Tool
          icon={Focus}
          label={'Приблизить блок · ' + layout.activeFrame.name}
          onClick={() => {
            const { x, y, width, height } = layout.activeFrame
            manualCamera.current = true
            flow.fitBounds({ x, y, width, height }, { padding: 0.16, maxZoom: 1.25 })
          }}
        />
      )}
      {network && (
        <>
          <button
            type="button"
            className="routeMode"
            ref={route.trigger}
            title="Показать все связи шины"
            aria-expanded={route.open}
            aria-label={'Шина · ' + visible.length}
            onClick={() => (route.open ? route.close() : route.show())}
          >
            <Waypoints aria-hidden size={17} />
            <span className="routeLabel">Шина ·</span> {visible.length}
          </button>
          <Tool
            label="Показать отдельные линии"
            icon={GitFork}
            onClick={() => {
              markBlock()
              if (route.open) route.close()
              routeMode.setAll(true)
            }}
          />
        </>
      )}
      {!network && canFocusRoutes && routeMode && neighborhood.edges.length > 0 && (
        <button
          type="button"
          className="routeMode"
          aria-expanded={!fileWiring && (!allRoutes || audit) ? route.open : undefined}
          title={
            fileWiring
              ? `Показать все связи · сейчас видно ${visible.length} из ${neighborhood.edges.length}`
              : allRoutes && !audit
                ? 'Собрать связи в шину или открыть фокус файла'
                : 'Показать список связей'
          }
          onClick={() => {
            if (!fileWiring && (!allRoutes || audit))
              return route.open ? route.close() : route.show()
            if (route.open) route.close()
            routeMode.setAll(!allRoutes)
          }}
        >
          <Waypoints aria-hidden size={17} />
          <span className="routeLabel">{fileWiring ? 'В фокусе' : 'Все связи'}</span>{' '}
          <span>
            {visible.length}
            {!!fileWiring && ' / ' + neighborhood.edges.length}
          </span>
        </button>
      )}
      {showBusMenu && <div ref={mountMenu} className="busMenu" />}
    </div>
  )
  return (
    <div
      ref={graph}
      className="graph"
      {...(route.open ? {} : handlers)}
      data-network={!!network || undefined}
      data-bus-panel={route.open || undefined}
      data-map-pair={!!pair || undefined}
      data-file-detail={layout?.fileSize}
      data-overview={percent < (layout?.frames ? 85 : 68) || undefined}
      data-tiny={percent < 68 || undefined}
      style={
        layout?.frames
          ? {
              visibility: camera && !flow ? 'hidden' : undefined,
              '--fold-size': Math.ceil(2400 / Math.max(1, percent)) + 'px',
              '--label-size':
                Math.min(23, Math.max(16, Math.ceil(1300 / Math.max(1, percent)))) + 'px',
            }
          : undefined
      }
      onKeyDownCapture={(e) => {
        const id = e.target.dataset.id
        const opensDialog = id && e.target.getAttribute('aria-haspopup') === 'dialog'
        if (opensDialog && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          e.stopPropagation()
          visit(id)
        } else if ((e.key === 'Enter' || (layout && e.key === ' ')) && id) {
          if (layout) {
            e.preventDefault()
            e.stopPropagation()
          }
          pick(id)
        }
      }}
    >
      <ReactFlow
        nodes={displayNodes}
        onlyRenderVisibleElements={!!layout && displayNodes.length > 80}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onInit={init}
        minZoom={children ? 0.01 : 0.08}
        maxZoom={2.2}
        deleteKeyCode={null}
        fitView={!layout}
        defaultViewport={camera}
        onMoveEnd={(event, v) => {
          if (route.open || !cameraKey || (!event && !manualCamera.current)) return
          try {
            const saved = { ...v, ...canvasSize() }
            localStorage.setItem(cameraKey, JSON.stringify(saved))
          } catch {}
        }}
        autoPanOnNodeFocus={!layout}
        fitViewOptions={viewportOptions}
        onMove={(event, v) => {
          if (event && layout) manualCamera.current = true
          zoom(Math.round(v.zoom * 100))
        }}
        elevateEdgesOnSelect
        nodesDraggable={!locked}
        nodesConnectable={!locked && !!wire}
        onNodesChange={move}
        onConnect={wire}
        multiSelectionKeyCode={null}
        onNodeClick={clickBlock}
        onEdgeClick={(_, e) => {
          const bus = e.data?.wiring?.bus
          if (bus && canFocusRoutes && !audit) route.show(bus.edges)
          else visit(e.id)
        }}
        onPaneClick={() => {
          markBlock()
          if (route.open) route.close()
          else pick('')
        }}
      >
        <ViewportPortal>
          {network && <MapBus bus={route} percent={percent} focus={focus} pair={pair} />}
          {edges.map(({ id, data }) =>
            data.stem ? (
              <FrameBus
                key={id}
                bus={data.wiring.bus}
                direction={data.busDirection}
                style={data.busStyle}
                inspect={data.inspectBus}
              />
            ) : null,
          )}
          <DirectionPaths focus={focus} buses={buses} boxes={bounds} />
          {!plainLinks && (
            <BusLayer
              menu={busMenu}
              groups={connections}
              boxes={bounds}
              nodes={m.nodes}
              moveTo={({ x, y, scale }) => flow?.setViewport({ x, y, zoom: scale })}
              choose={chooseLink ?? (locked ? undefined : (edge) => () => pick(edgeKey(edge)))}
            />
          )}
        </ViewportPortal>
      </ReactFlow>
      {route.open && (
        <MapBusPanel
          key={JSON.stringify(route.links.map(edgeKey))}
          bus={route}
          nodes={[...m.nodes, ...(layout?.frames || [])]}
          total={visible.length}
          pick={pick}
        />
      )}
      {!children && legend}
      {children ? children(scaleTools, legend) : scaleTools}
    </div>
  )
}
