import React, { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, ArrowLeftRight, Waypoints, X } from 'lucide-react'
import { edgeKey } from '../shared/graph.mjs'
import { busLabels, busNetwork } from '../diagram/busNetwork.mjs'
import { routeEndpoint } from '../diagram/routing.mjs'
import { BusEntry } from './ConnectionBus.jsx'
import '../styles/map-bus.css'

export function useMapBus({ enabled, edges, boxes, frames, graph, flow, cameraKey }) {
  const network = useMemo(
    () => enabled && busNetwork(edges, boxes, frames),
    [enabled, edges, boxes, frames],
  )
  const [menu, setMenu] = useState()
  const [hover, preview] = useState()
  const [branch, point] = useState()
  const [pin, lock] = useState()
  const previous = useRef()
  const open = !!menu && menu.key === cameraKey
  const links = open && (menu.keys ? edges.filter((e) => menu.keys.has(edgeKey(e))) : edges)
  const pair = open
    ? links.find((e) => edgeKey(e) === (pin || hover))
    : network && branch && network.paths.has(branch)
      ? branch
      : undefined
  const trigger = useRef()

  function close() {
    setMenu()
    preview()
    lock()
    if (previous.current && flow) flow.setViewport(previous.current)
    previous.current = undefined
    trigger.current?.focus({ preventScroll: true })
  }
  function show(list) {
    if (!open) previous.current = flow?.getViewport()
    preview()
    lock()
    point()
    setMenu({ key: cameraKey, keys: list && new Set(list.map(edgeKey)) })
  }
  function toggle(edge) {
    preview()
    const key = edgeKey(edge)
    lock(pin === key ? undefined : key)
  }

  useLayoutEffect(() => {
    if (!menu) return
    if (!open || !links.length) {
      setMenu()
      lock()
      preview()
      previous.current = undefined
      return
    }
    function escape(event) {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close()
      }
    }
    document.addEventListener('keydown', escape, true)
    return () => document.removeEventListener('keydown', escape, true)
  }, [menu, open, links?.length, flow])

  // Только закрепление меняет камеру. Примерка строк мышью не двигает схему.
  useLayoutEffect(() => {
    if (!flow || !pin || !pair) return
    const host = graph.current
    const source = routeEndpoint(pair.source, boxes, frames)
    const target = routeEndpoint(pair.target, boxes, frames)
    if (!source || !target) return
    const points = [source, target, ...(network?.paths.get(pair) || [])]
    const left = Math.min(...points.map((p) => p.x - (p.w || 0))),
      right = Math.max(...points.map((p) => p.x + (p.w || 0)))
    const top = Math.min(...points.map((p) => p.y - (p.h || 0))),
      bottom = Math.max(...points.map((p) => p.y + (p.h || 0)))
    function fit() {
      const { clientWidth: w, clientHeight: h } = host
      const zoom = Math.max(
        0.05,
        Math.min(1.08, (w - 38) / (right - left), (h - 98) / (bottom - top)),
      )
      flow.setViewport({
        x: (w - (right + left) * zoom) / 2,
        y: (h - (bottom + top) * zoom) / 2 - 23,
        zoom,
      })
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(host)
    return () => observer.disconnect()
  }, [pin, pair, flow, network, boxes, frames])
  return { network, open, links, pair, pin, trigger, preview, point, show, close, toggle }
}

function path(points) {
  return 'M' + points.map((p) => p.x + ' ' + p.y).join(' L')
}

export function MapBus({ bus, focus, percent, pair }) {
  const prefix = React.useId()
  const { network } = bus
  const { sections, junctions, paths } = network
  const scale = Math.min(2.2, 100 / Math.max(1, percent))
  const labels = useMemo(() => busLabels(network, percent / 100), [network, percent])
  const active = (edge) =>
    pair ? edge === pair : focus && (edge.source === focus.id || edge.target === focus.id)
  const tips = new Map()
  const strokes = sections.map(({ edges, a, b }) => {
    const selectedEdges = edges.filter(active)
    if (!selectedEdges.length) return
    if (pair) return 'selected'
    // На встречной ветке направление задаёт наконечник у конкретного блока.
    const end = a.terminal ? a : b.terminal ? b : undefined
    if (end && end.id !== focus.id && focus.targets.has(end.id)) return 'outgoing'
    return selectedEdges.every((e) => !e.both && e.source === focus.id) ? 'outgoing' : 'incoming'
  })
  const ink = (id) => (pair ? 'selected' : id === focus.id ? 'incoming' : 'outgoing')
  for (const [edge, points] of paths) {
    if (!active(edge)) continue
    tips.set(edge.target, { points: points.slice(-2), color: ink(edge.target) })
    if (edge.both)
      tips.set(edge.source, { points: [points[1], points[0]], color: ink(edge.source) })
  }
  return (
    <>
      <svg className="mapBus" width="1" height="1" aria-hidden="true">
        <defs>
          {['incoming', 'outgoing', 'selected'].map((color) => (
            <marker
              key={color}
              id={prefix + color}
              data-ink={color}
              orient="auto"
              markerUnits="userSpaceOnUse"
              markerWidth={Math.min(14, 10 * scale)}
              markerHeight={Math.min(14, 10 * scale)}
              viewBox="0 0 10 10"
              refX="10"
              refY="5"
            >
              <path d="M0 0 L10 5 L0 10 Z" fill="currentColor" />
            </marker>
          ))}
        </defs>
        <path className="busBase" d={sections.map(({ a, b }) => path([a, b])).join(' ')} />
        {junctions.map((p) => (
          <circle key={p.id} cx={p.x} cy={p.y} r={3.5 * scale} />
        ))}
        {sections.map(
          ({ a, b }, i) =>
            strokes[i] && (
              <path className="busAccent" key={i} data-ink={strokes[i]} d={path([a, b])} />
            ),
        )}
        {[...tips].map(([id, { points, color }]) => (
          <path
            key={id}
            className="busTip"
            d={path(points)}
            markerEnd={'url(#' + prefix + color + ')'}
          />
        ))}
        {sections.map((section, i) => (
          <path
            key={i}
            d={path([section.a, section.b])}
            className="busSegment nopan nodrag"
            data-count={section.edges.length}
            onPointerEnter={(event) => {
              if (
                !bus.open &&
                event.pointerType !== 'touch' &&
                !event.buttons &&
                section.edges.length === 1
              )
                bus.point(section.edges[0])
            }}
            onPointerLeave={() => bus.point()}
            onClick={(event) => {
              event.stopPropagation()
              bus.show(section.edges)
            }}
          >
            <title>Показать связи на участке · {section.edges.length}</title>
          </path>
        ))}
      </svg>
      {!bus.open &&
        labels.map(({ x, y, edges }) => (
          <button
            type="button"
            className="busCount nopan nodrag"
            key={x + ',' + y}
            style={{
              left: x,
              top: y,
              transform: 'translate(-50%, -50%) scale(' + 100 / percent + ')',
            }}
            aria-label={'Связи на участке · ' + edges.length}
            title={'Показать связи на участке · ' + edges.length}
            onClick={(e) => {
              e.stopPropagation()
              bus.show(edges)
            }}
          >
            {edges.length}
          </button>
        ))}
    </>
  )
}

export function MapBusPanel({ bus, nodes, total, pick }) {
  const [query, search] = useState('')
  const names = new Map(
    nodes.map((n) => {
      if (n.kind === 'person' && n.inferred) return [n.id, n.name.split('. ')[0]]
      return [n.id, n.body && n.source?.file ? n.source.file.split('/').at(-1) : n.name]
    }),
  )
  const rows = bus.links
    .map((edge) => {
      const name = names.get(edge.source) + (edge.both ? ' ↔ ' : ' → ') + names.get(edge.target)
      return { edge, name, key: edgeKey(edge) }
    })
    .filter(({ name, edge }) =>
      (name + ' ' + edge.label).toLowerCase().includes(query.trim().toLowerCase()),
    )
  return (
    <section className="busDetails mapBusPanel" aria-label="Связи на шине">
      <header>
        <Waypoints aria-hidden />
        <h2>
          {total === bus.links.length ? 'Все связи' : 'На участке'} · {bus.links.length}
        </h2>
        {total !== bus.links.length && <button onClick={() => bus.show()}>Все · {total}</button>}
        <button autoFocus title="Закрыть связи" aria-label="Закрыть связи" onClick={bus.close}>
          <X aria-hidden />
        </button>
      </header>
      {bus.links.length > 6 && (
        <input
          type="search"
          aria-label="Поиск по связям"
          placeholder="Блок или тип связи"
          value={query}
          onChange={(e) => {
            search(e.target.value)
            bus.preview()
            if (bus.pin && bus.pair) bus.toggle(bus.pair)
          }}
        />
      )}
      <div className="busList" role="region" aria-label="Состав шины" tabIndex={0}>
        {rows.map(({ edge, name, key }) => (
          <BusEntry
            key={key}
            name={name}
            edge={edge}
            Icon={edge.both ? ArrowLeftRight : ArrowRight}
            active={bus.pair === edge}
            pressed={bus.pin === key}
            preview={(show) => bus.preview(show ? key : undefined)}
            toggle={() => bus.toggle(edge)}
            action={() => {
              bus.close()
              pick(key)
            }}
          />
        ))}
        {!rows.length && <p role="status">Таких связей нет</p>}
      </div>
    </section>
  )
}
