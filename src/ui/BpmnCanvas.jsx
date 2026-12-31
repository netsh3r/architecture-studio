import React, { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ReactFlow, ViewportPortal, Background, useViewport } from '@xyflow/react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowDownRight,
  ArrowUpRight,
  ChevronRight,
  Component,
  Crosshair,
  GitBranch,
  Map,
  Minus,
  Plus,
  Route,
  Scan,
  X,
} from 'lucide-react'
import { Tool } from './Canvas.jsx'
import { StepInfo } from './JourneyCanvas.jsx'
import { processBoard, processCursor } from './processGraph.mjs'
import '../styles/bpmn.css'

const originX = 30
const originY = 56
const empty = []
const kinds = {
  task: 'Действие',
  start: 'Стартовое событие',
  end: 'Завершающее событие',
  split: 'Развилка · один выход',
  join: 'Объединение веток',
}
const nodeAt = (lane, variant, position) =>
  lane.nodes.find(
    (n) => n.kind === 'task' && n.rows.some((r) => r.variant === variant && r.from === position),
  )
const center = (lane, node) => ({
  x: originX + node.x + node.width / 2,
  y: lane.top + originY + node.y + node.height / 2,
})

function Marker({ id, active }) {
  return (
    <marker
      id={id}
      markerWidth="9"
      markerHeight="9"
      refX="8"
      refY="4.5"
      orient="auto"
      markerUnits="userSpaceOnUse"
    >
      <path d="M0 0 L9 4.5 L0 9 Z" fill={active ? 'var(--accent)' : 'var(--wire)'} />
    </marker>
  )
}

function SymbolNode({ node }) {
  const gate = node.kind === 'split' || node.kind === 'join'
  return (
    <>
      {gate ? (
        <svg viewBox="0 0 54 54" aria-hidden="true">
          <path
            d="M27 1 53 27 27 53 1 27Z"
            fill="var(--gateFill)"
            stroke="currentColor"
            strokeWidth="2"
          />
          <path d="M20 20 34 34 M34 20 20 34" fill="none" stroke="currentColor" strokeWidth="3.5" />
        </svg>
      ) : (
        <span className="bpCircle" />
      )}
      <span className="bpCaption">{node.title}</span>
    </>
  )
}

function Task({ node, item, components, stale }) {
  const r = node.rows[0]
  const step = item.steps[r.order[r.from] - 1]
  const labels = step.components.map((id) => components.get(id)?.name).filter(Boolean)
  return (
    <>
      <strong>{node.title}</strong>
      <span title={labels.join(' · ')}>
        <Component aria-hidden="true" />
        <span>{stale ? 'Код изменился' : labels[0] || 'Без компонента'}</span>
        {!stale && labels.length > 1 && <b>+{labels.length - 1}</b>}
      </span>
    </>
  )
}

const Lane = memo(function Lane({ lane, variant, position, mark, components, stale, act }) {
  const [hover, over] = useState('')
  const { item, flows, nodes, index, top, width, height } = lane
  const focus = hover || mark
  const adjacent = new Set()
  const active = new Set()
  for (const f of flows) {
    if (f.id === focus || f.source === focus || f.target === focus) {
      adjacent.add(f.source)
      adjacent.add(f.target)
      active.add(f.id)
    }
    if (f.variants.includes(variant)) active.add(f.id)
  }
  const bind = (id) => ({ onMouseEnter: () => over(id), onMouseLeave: () => over('') })
  const arrow = 'bp-arrow-' + index
  const choose = (n, f) => act.current(lane, n, f)
  return (
    <section className="bpLane" aria-label={item.title} style={{ top, width, height }}>
      <button className="bpName" onClick={() => choose(nodes[0])}>
        <b>{String(index + 1).padStart(2, '0')}</b>
        <strong>{item.title}</strong>
        <span>{item.actor}</span>
      </button>
      <div className="bpDiagram" style={{ top: originY, left: originX }}>
        <svg
          className="bpWires"
          width={width - originX}
          height={height - originY}
          aria-hidden="true"
        >
          <defs>
            <Marker id={arrow} />
            <Marker id={arrow + '-on'} active />
          </defs>
          {[...flows]
            .sort((a, b) => Number(active.has(a.id)) - Number(active.has(b.id)))
            .map((f) => (
              <g key={f.id} data-active={active.has(f.id) || undefined}>
                <path
                  className="bpStroke"
                  d={f.d}
                  markerEnd={'url(#' + arrow + (active.has(f.id) ? '-on' : '') + ')'}
                />
                <path
                  className="bpHit"
                  d={f.d}
                  {...bind(f.id)}
                  onClick={() => choose(lane.lookup.get(f.target), f)}
                />
              </g>
            ))}
          {lane.trunks.map(({ node, d }) => (
            <path
              key={node.id}
              className="bpHit bpTrunk"
              d={d}
              {...bind(node.id)}
              onClick={() => choose(node)}
            />
          ))}
        </svg>
        {flows
          .filter((f) => f.condition)
          .map((f) => (
            <button
              key={f.id}
              className="bpCondition"
              style={{ left: f.labelX, top: f.labelY }}
              {...bind(f.id)}
              title={f.condition}
              aria-label={'Условие · ' + f.condition}
              data-active={active.has(f.id) || undefined}
              onClick={() => choose(lane.lookup.get(f.target), f)}
            >
              <span>{f.condition}</span>
            </button>
          ))}
        {nodes.map((n) => (
          <button
            className={'bpNode bp-' + n.kind}
            key={n.id}
            aria-label={kinds[n.kind] + ' · ' + n.title}
            title={n.title}
            {...bind(n.id)}
            style={{ left: n.x, top: n.y, width: n.width, height: n.height }}
            aria-pressed={mark === n.id}
            data-linked={adjacent.has(n.id) || undefined}
            data-current={
              (n.kind === 'task' &&
                n.rows.some((r) => r.variant === variant && r.from === position)) ||
              undefined
            }
            data-route={n.rows.some((r) => r.variant === variant) || undefined}
            onClick={() => choose(n)}
          >
            {n.kind === 'task' ? (
              <Task node={n} {...{ item, components, stale }} />
            ) : (
              <SymbolNode node={n} />
            )}
          </button>
        ))}
      </div>
    </section>
  )
})

function Inspector({ lane, node, variant, close, select, data, components, stale }) {
  const { item, flows, lookup } = lane
  const row = node.rows.find((r) => r.variant === variant) || node.rows[0]
  const step = item.steps[row.order[row.from] - 1]
  const path = item.paths[row.variant]
  function links(incoming) {
    const edges = flows.filter((f) => f[incoming ? 'target' : 'source'] === node.id)
    if (!edges.length) return null
    return (
      <>
        <h3>
          {incoming ? <ArrowDownRight /> : <ArrowUpRight />}
          {incoming ? 'Входящие' : 'Исходящие'} · {edges.length}
        </h3>
        {edges.map((f) => {
          const target = lookup.get(incoming ? f.source : f.target)
          return (
            <button className="bpLink" key={f.id} onClick={() => select(lane, target, f, true)}>
              <span>
                {f.condition && <b>{f.condition}</b>}
                {target.title}
              </span>
              <ChevronRight />
            </button>
          )
        })}
      </>
    )
  }
  return (
    <section className="bpInspector pathInfo" aria-label="Выбранный блок">
      <div className="row">
        {kinds[node.kind]}
        <i />
        <Tool icon={X} label="Закрыть описание" onClick={close} />
      </div>
      <h2>{node.title}</h2>
      {node.kind === 'start' && <p className="pathDetail">{item.description}</p>}
      {node.kind === 'end' &&
        node.rows.map((r) => (
          <div className="pathEnd" key={r.variant}>
            <strong>{item.paths[r.variant].name}</strong>
            <p>{item.paths[r.variant].outcome}</p>
          </div>
        ))}
      {node.kind === 'join' && (
        <p className="pathDetail">
          После любого из входящих переходов процесс продолжается по общей ветке.
        </p>
      )}
      {node.kind === 'task' && (
        <>
          <button className="bpToCjm" onClick={() => data.setViewMode('journeys')}>
            <Route />
            Шаг {row.from + 1} из {path.order.length} в CJM
            <ChevronRight />
          </button>
          <p className="pathDetail">{step.detail}</p>
        </>
      )}
      {links(true)}
      {links(false)}
      {node.kind === 'task' && (
        <StepInfo {...{ components, step, data, stale }} showDetail={false} />
      )}
    </section>
  )
}

const Miniature = memo(function Miniature({ lanes }) {
  return lanes.map((lane) => (
    <g key={lane.item.id} transform={'translate(0 ' + lane.top + ')'}>
      <rect width={lane.width} height={lane.height - 30} fill="var(--hover)" />
      {lane.nodes.map((n) => (
        <rect
          key={n.id}
          x={originX + n.x}
          y={originY + n.y}
          width={n.width}
          height={n.height}
          fill="var(--muted)"
        />
      ))}
    </g>
  ))
})

// Только навигатор подписан на изменение масштаба и координат при движении.
function Navigator({ board, flow, home, fit, host, follow }) {
  const { x, y, zoom } = useViewport()
  const [show, toggle] = useState(true)
  const [{ w, h }, size] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = host.current
    const resize = () => size({ w: el.clientWidth, h: el.clientHeight })
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    resize()
    return () => ro.disconnect()
  }, [host])
  function move(e) {
    const rect = e.currentTarget.getBoundingClientRect()
    const a = (e.clientX - rect.left) / rect.width
    const b = (e.clientY - rect.top) / rect.height
    const view = { x: w / 2 - a * board.width * zoom, y: h / 2 - b * board.height * zoom, zoom }
    flow.setViewport(view)
    follow(e, view)
  }
  return (
    <>
      <div className="bpControls tools" role="group" aria-label="Масштаб процессов">
        <Tool icon={Minus} label="Уменьшить" onClick={() => flow.zoomOut()} />
        <button title="Масштаб 100%" onClick={() => flow.zoomTo(1)}>
          {Math.round(zoom * 100)}%
        </button>
        <Tool icon={Plus} label="Увеличить" onClick={() => flow.zoomIn()} />
        <Tool icon={Scan} label="Вписать все процессы" onClick={fit} />
        <Tool icon={Crosshair} label="К началу процесса" onClick={home} />
        <Tool
          icon={Map}
          label={show ? 'Скрыть мини-карту' : 'Показать мини-карту'}
          onClick={() => toggle(!show)}
        />
      </div>
      {show && (
        <div className="bpOverview">
          <svg
            viewBox={'0 0 ' + board.width + ' ' + board.height}
            preserveAspectRatio="none"
            aria-label="Мини-карта процессов"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              move(e)
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e)
            }}
          >
            <Miniature lanes={board.lanes} />
            <rect
              x={-x / zoom}
              y={-y / zoom}
              width={w / zoom}
              height={h / zoom}
              fill="var(--accent)"
              fillOpacity=".15"
              stroke="var(--accent)"
              strokeWidth="1.6"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        </div>
      )}
    </>
  )
}

export function BpmnCanvas({
  items,
  current,
  selected,
  cursor,
  open,
  navigation,
  viewport,
  stale,
  data,
  components,
}) {
  const host = useRef()
  const act = useRef()
  const [flow, init] = useState()
  const board = useMemo(() => processBoard(items), [items])
  const lane = board.lanes.find((l) => l.item === current)
  const [mark, markNode] = useState('')
  const [trace, highlight] = useState(false)
  const variant = Math.min(cursor.variant, current.paths.length - 1)
  const path = current.paths[variant]
  const position = Math.min(cursor.position, path.order.length - 1)
  const node = lane.lookup.get(mark)
  const zoomMin = 0.005
  const key = [selected, variant, position, navigation, current.version].join('/')
  const [last] = useState(viewport.current)
  const started = useRef(false)
  const close = () => markNode('')
  function home() {
    close()
    flow.setViewport({ x: 16, y: 10 - lane.top, zoom: 1 })
  }
  function fit() {
    close()
    const { clientWidth: w, clientHeight: h } = host.current
    const zoom = Math.max(zoomMin, Math.min(1, (w - 64) / board.width, (h - 88) / board.height))
    flow.setViewport({
      x: (w - board.width * zoom) / 2,
      y: (h - board.height * zoom - 40) / 2,
      zoom,
    })
  }
  function focus(l, n, always, inspect) {
    const { x, y } = center(l, n)
    const v = flow.getViewport()
    const w = host.current.clientWidth
    const h = host.current.clientHeight
    const available = inspect && w > 710 ? w - 324 : w
    const height = inspect && w <= 710 ? h * 0.48 : h
    const left = x * v.zoom + v.x,
      top = y * v.zoom + v.y
    if (
      !always &&
      v.zoom >= 0.75 &&
      left > 110 &&
      left < available - 112 &&
      top > 75 &&
      top < height - 98
    )
      return
    const zoom = Math.max(1, v.zoom)
    flow.setViewport({ x: available / 2 - x * zoom, y: (height - 28) / 2 - y * zoom, zoom })
  }
  function select(l, n, edge, always = false) {
    const v = l === lane ? variant : 0
    const index = edge && !edge.variants.includes(v) ? edge.variants[0] : v
    const next = processCursor(n, index)
    open(l.item.id, next)
    if (l !== lane) highlight(false)
    markNode(n.id)
    focus(l, n, always, true)
  }
  act.current = select
  function step(v, i) {
    const next = nodeAt(lane, v, i)
    if (!next) return
    highlight(true)
    open(current.id, { variant: v, position: i })
    if (node) markNode(next.id)
    focus(lane, next, true, !!node)
  }
  useLayoutEffect(() => {
    if (!flow) return
    if (!started.current && last?.key === key) {
      flow.setViewport(last.view)
      highlight(last.trace)
      markNode(last.mark)
    } else if (!started.current && selected) {
      const target = nodeAt(lane, variant, position)
      highlight(true)
      focus(lane, target, true, false)
    } else {
      highlight(false)
      home()
    }
    started.current = true
  }, [flow, navigation])
  useLayoutEffect(() => {
    if (!flow) return
    return () => {
      viewport.current = { key, view: flow.getViewport(), trace, mark }
    }
  }, [flow, key, trace, mark])
  useEffect(() => {
    if (!node) return
    function escape(e) {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) close()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [node])
  function follow(e, v) {
    if (!e || v.zoom < 0.25) return
    const y = (host.current.clientHeight / 2 - v.y) / v.zoom
    const next = board.lanes.find((l) => y >= l.top && y < l.top + l.height)
    if (next && next !== lane) {
      open(next.item.id)
      close()
      highlight(false)
    }
  }
  return (
    <div className="bpCanvas">
      <div className="bpToolbar">
        <GitBranch />
        <select
          aria-label="Вариант процесса"
          value={trace ? variant : ''}
          onChange={(e) => {
            if (e.target.value === '') {
              highlight(false)
              close()
            } else step(+e.target.value, 0)
          }}
        >
          <option value="">Все варианты · {current.paths.length}</option>
          {current.paths.map((p, i) => (
            <option key={i} value={i}>
              {p.name}
            </option>
          ))}
        </select>
        {trace ? (
          <>
            <Tool
              label="Предыдущий шаг"
              icon={ArrowLeft}
              disabled={!position}
              onClick={() => step(variant, position - 1)}
            />
            <span>
              {position + 1} / {path.order.length}
            </span>
            <Tool
              label="Следующий шаг"
              icon={ArrowRight}
              disabled={position === path.order.length - 1}
              onClick={() => step(variant, position + 1)}
            />
            <span className="bpResult" title={path.outcome}>
              {path.outcome}
            </span>
          </>
        ) : (
          <div className="bpLegend">
            <span>Начало</span>
            <span>Действие</span>
            <span>Условие</span>
            <span>Конец</span>
          </div>
        )}
      </div>
      <div className="bpArea" ref={host}>
        <ReactFlow
          nodes={empty}
          edges={empty}
          onInit={init}
          onMoveEnd={follow}
          onPaneClick={close}
          minZoom={zoomMin}
          maxZoom={2.5}
          panOnScroll
          zoomOnScroll={false}
          zoomOnDoubleClick={false}
          deleteKeyCode={null}
          nodesConnectable={false}
          elementsSelectable={false}
          paneClickDistance={4}
        >
          <Background id="process-grid" color="var(--dot)" gap={20} size={1.5} />
          <ViewportPortal>
            {board.lanes.map((l) => (
              <Lane
                key={l.item.id}
                lane={l}
                variant={trace && l === lane ? variant : -1}
                position={trace && l === lane ? position : -1}
                mark={l === lane ? mark : ''}
                components={components}
                stale={stale(l.item)}
                act={act}
              />
            ))}
          </ViewportPortal>
          {flow && <Navigator {...{ board, flow, home, fit, host, follow }} />}
        </ReactFlow>
        {node && (
          <Inspector
            key={lane.item.id + node.id}
            stale={stale(current)}
            {...{ lane, node, variant, close, select, data, components }}
          />
        )}
      </div>
    </div>
  )
}
