import React, { useEffect, useMemo, useState } from 'react'
import { ReactFlow, BaseEdge, Handle, Position, MarkerType, applyNodeChanges } from '@xyflow/react'
import {
  PanelsTopLeft,
  Component,
  Smartphone,
  Box,
  Database,
  Layers,
  Settings2,
  Zap,
  Globe,
  Minus,
  Plus,
  Scan,
} from 'lucide-react'
import { kinds } from './model.mjs'
import { edgeKey } from './graph.mjs'
import { routeLink } from './routing.mjs'
const icons = {
  part: Component,
  client: PanelsTopLeft,
  mobile: Smartphone,
  service: Box,
  database: Database,
  queue: Layers,
  worker: Settings2,
  cache: Zap,
  external: Globe,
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

function Block({ data: { n, tall, language } }) {
  let style = 'block'
  if (n.name.length > 20) style += ' longName'
  if (n.name.length > 45) style += ' denseName'
  return (
    <div className={style} title={n.name + ' · ' + (n.tech || kinds[n.kind] || 'Компонент')}>
      <Handle type="target" position={tall ? Position.Top : Position.Left} />
      <Badge kind={n.kind} />
      <div>
        <strong>{n.name}</strong>
        <small>{language || n.tech || kinds[n.kind]}</small>
      </div>
      <Handle type="source" position={tall ? Position.Bottom : Position.Right} />
    </div>
  )
}
const nodeTypes = {
  block: Block,
  boundary: ({ data }) => <div className="containerFrame">{data.name}</div>,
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
function Link(p) {
  const { hot, reverse, playing, speed, step } = p.data
  const [path, x, y] = routeLink(p)
  const gap = Math.abs(p.targetX - p.sourceX)
  const short = !p.data.tall && Math.abs(p.sourceY - p.targetY) < 70
  const limit = short ? Math.max(4, Math.floor((gap - 36) / 8)) : 16
  const text = p.label || ''
  const label = text.length > limit ? text.slice(0, limit - 1) + '…' : text
  const packets = p.data.streams?.filter((stream) => stream.line === p.id) || [{}]
  const color = packets[0]?.color || 'var(--accent)'
  const style = hot ? { ...p.style, stroke: color, strokeWidth: 3 } : p.style
  return (
    <>
      <BaseEdge
        {...{
          id: p.id,
          label,
          labelStyle: p.labelStyle,
          labelBgStyle: p.labelBgStyle,
          labelBgPadding: p.labelBgPadding,
          markerEnd: reverse ? undefined : p.markerEnd,
          markerStart: reverse ? p.markerEnd : undefined,
          interactionWidth: 24,
        }}
        path={path}
        labelX={x}
        labelY={y}
        style={style}
      />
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
const point = (n, tall) => (tall ? { x: n.y * 1.28, y: n.x * 0.52 } : { x: n.x, y: n.y })
const original = (p, tall) => ({
  x: Math.round(tall ? p.y / 0.52 : p.x),
  y: Math.round(tall ? p.x / 1.28 : p.y),
})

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

export function Canvas({ m: model, sel, pick, edit, wire, locked, epoch, active, problem }) {
  const [flow, init] = useState(null),
    [percent, zoom] = useState(100)
  const portrait = () => innerWidth < 680 || (innerWidth <= 1000 && innerHeight > innerWidth)
  const [tall, vertical] = useState(portrait)
  const compact = tall && active?.recorded
  const m = useMemo(
    () => (compact ? recordedPair(model, active.ids) : model),
    [compact, model, active?.ids],
  )
  useEffect(() => {
    const on = () => vertical(portrait())
    addEventListener('resize', on)
    return () => removeEventListener('resize', on)
  }, [])
  const data = useMemo(() => {
    const blocks = m.nodes.map((n) => ({
      id: n.id,
      type: 'block',
      draggable: !n.context && !locked,
      connectable: !n.context && !locked,
      domAttributes: {
        'data-context': n.context && n.id !== '@empty' ? 'true' : undefined,
        'data-writing': active?.writing === n.id || undefined,
      },
      position: point(n, tall),
      data: { n, tall, language: active?.languages?.get(n.id) },
      selected: n.id === sel,
      style: {
        '--arrival': active?.streams?.find((stream) => stream.frame.node.id === n.id)?.color,
      },
      className: blockClass(n, active, problem),
      ariaLabel: n.name + ', ' + (kinds[n.kind] || 'Компонент'),
    }))
    if (!m.boundary) return blocks
    const parts = blocks.filter((block) => !block.data.n.context || block.id === '@empty')
    return [boundaryNode(m.boundary, parts), ...blocks]
  }, [m, tall, sel, active, locked, problem])
  const [nodes, setNodes] = useState(data)
  React.useLayoutEffect(() => setNodes(data), [data])
  const edges = useMemo(() => {
    const boxes = m.nodes.map((node) => {
      const position = point(node, tall)
      const large = node.context && node.id !== '@empty'
      const w = large ? 126 : 106
      const h = large ? 56 : 44
      return { id: node.id, x: position.x + w, y: position.y + h, w, h }
    })
    const groups = Map.groupBy(m.edges, (e) => e.source + ':' + e.target)
    return m.edges.map((e) => {
      const peers = groups.get(e.source + ':' + e.target),
        back = groups.get(e.target + ':' + e.source)
      const chosen = peers.find((x) => x.label === active?.label) || peers[0]
      const lane = peers.indexOf(e) + (back && e.source > e.target ? back.length : 0)
      const count = peers.length + (back?.length || 0)
      const spacing = Math.min(28, 64 / Math.max(1, count - 1))
      const limit = tall && m.nodes.length > 4 ? 10 : 16
      const shortLabel = e.label.length > limit ? e.label.slice(0, limit - 1) + '…' : e.label
      const dir = active?.paths?.find(
        ([a, b]) => (a === e.source && b === e.target) || (!back && a === e.target && b === e.source),
      )
      const reverse = dir?.[0] === e.target
      const hot =
        (dir && e === chosen) ||
        active?.lines?.includes(edgeKey(e)) ||
        (active?.fn && (active.fn === e.fn || e.callers?.includes(active.fn)))
      return {
        ...e,
        type: 'stream',
        data: {
          ...active,
          reverse,
          hot,
          observed: Boolean(e.proof),
          tall,
          boxes,
          shift: (lane - (count - 1) / 2) * spacing,
        },
        id: edgeKey(e),
        selected: edgeKey(e) === sel,
        ariaLabel: e.source + ' → ' + e.target + ' ' + e.label,
        interactionWidth: 30,
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 18,
          height: 18,
          color: edgeKey(e) === sel ? '#20879a' : '#87949f',
        },
        style: {
          strokeWidth: 1.75,
          strokeDasharray: e.proof || e.estimated ? '7 5' : undefined,
          stroke: e.proof || e.fn || edgeKey(e) === sel ? 'var(--accent)' : '#87949f',
        },
        label: shortLabel,
        labelStyle: { fontSize: 14, fontWeight: 500, fill: 'var(--muted)' },
        labelBgStyle: { fill: 'var(--paper)' },
        labelBgPadding: [6, 4],
      }
    })
  }, [m, sel, active, tall])
  const follow = active?.follow && (active.writing || tall || m.nodes.length > 10)
  const focusIds = active?.writing ? writingNeighborhood(m, active.writing, tall) : active?.ids
  const focusKey = follow ? JSON.stringify([...new Set(focusIds)]) : ''
  const viewportOptions = useMemo(() => {
    const padding = tall ? 0.09 : 0.12
    if (!focusKey) return { padding, maxZoom: 1.2 }
    return {
      nodes: JSON.parse(focusKey).map((id) => ({ id })),
      padding: { left: '60px', right: '16px', y: '18px' },
      maxZoom: active?.writing ? 0.96 : 1.2,
    }
  }, [focusKey, tall, active?.writing])
  const fit = (automatic = false) =>
    flow?.fitView({
      ...(automatic === true ? viewportOptions : { padding: 0.12, maxZoom: 1.2 }),
      duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180,
    })
  useEffect(() => {
    const t = setTimeout(() => fit(true), 70)
    return () => clearTimeout(t)
  }, [flow, epoch, tall, focusKey])
  useEffect(() => {
    if (!flow) return
    let timer
    const observer = new ResizeObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(() => fit(true), 130)
    })
    const host = document.querySelector('.graph')
    if (host) observer.observe(host)
    return () => {
      clearTimeout(timer)
      observer.disconnect()
    }
  }, [flow, tall, focusKey])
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
  return (
    <div
      className="graph"
      data-overview={percent < 68 || undefined}
      onKeyDownCapture={(e) => {
        if (e.key === 'Enter' && e.target.dataset.id) pick(e.target.dataset.id)
      }}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onInit={init}
        minZoom={0.08}
        maxZoom={2.2}
        deleteKeyCode={null}
        fitView
        fitViewOptions={viewportOptions}
        onMove={(_, v) => zoom(Math.round(v.zoom * 100))}
        elevateEdgesOnSelect
        nodesDraggable={!locked}
        nodesConnectable={!locked}
        onNodesChange={move}
        onConnect={wire}
        multiSelectionKeyCode={null}
        onNodeClick={(_, n) => pick(n.id)}
        onEdgeClick={(_, e) => pick(e.id)}
        onPaneClick={() => pick('')}
      ></ReactFlow>
      <div className="zoom tools">
        <Tool label="Уменьшить" icon={Minus} onClick={() => flow?.zoomOut()} />
        <button title="Масштаб 100%" onClick={() => flow?.zoomTo(1)}>
          {percent}%
        </button>
        <Tool label="Увеличить" icon={Plus} onClick={() => flow?.zoomIn()} />
        <Tool icon={Scan} label="Вписать в окно" onClick={fit} />
      </div>
    </div>
  )
}
