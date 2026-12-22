import React, { useId, useLayoutEffect, useRef } from 'react'
import { busRoute, traceFrame } from '../diagram/buses.mjs'

export function routeViewport(layer, source, target, relativeTo) {
  const scene = layer?.closest('.plot, .react-flow__viewport')
  if (!scene || !source || !target) return
  // Каждый раз измеряем исходный ракурс, чтобы сдвиги при наведении не накапливались.
  scene.style.removeProperty('--trace-view')
  const bounds = scene.closest('.viewport, .react-flow').getBoundingClientRect()
  const tools = scene.closest('.graph')?.querySelector('.mapTools')
  // Вписываем под панелью, а координаты перемещения считаем от полного холста.
  const visible = bounds.toJSON()
  if (tools) visible.top = tools.getBoundingClientRect().bottom + 8
  const chat = scene.closest('.graph, .levelFour')?.querySelector('.requestSlot')
  if (chat) visible.bottom = Math.min(visible.bottom, chat.getBoundingClientRect().top)
  const { left, top } = scene.getBoundingClientRect()
  const scale = new DOMMatrix(getComputedStyle(scene).transform).a
  const frame = traceFrame(visible, source, target, { left, top, scale }) ?? {
    x: left,
    y: top,
    scale,
  }
  const origin = relativeTo?.getBoundingClientRect() ?? bounds
  return { x: frame.x - origin.left, y: frame.y - origin.top, scale: frame.scale }
}

function fitTrace(scene, source, target) {
  const { x, y, scale } = routeViewport(scene, source, target, scene.parentElement)
  const transform = `translate(${x}px, ${y}px) scale(${scale})`
  scene.style.setProperty('--trace-view', transform)
}

export function BusTrace({ edge, buses, boxes, pinned }) {
  const wire = useRef(null)
  const id = useId()
  const source = boxes.get(edge.source)
  const target = boxes.get(edge.target)
  const path = busRoute(buses, boxes, edge.source, edge.target)?.[0]
  useLayoutEffect(() => {
    if (!wire.current) return
    const scene = wire.current.closest('.plot, .react-flow__viewport')
    if (!scene) return
    const card = (key) => scene.querySelector('[data-id="' + CSS.escape(key) + '"]')
    const from = card(edge.source)
    const to = card(edge.target)
    from?.setAttribute('data-trace', 'source')
    to?.setAttribute('data-trace', 'target')

    const fit = () => fitTrace(scene, source, target)
    // После закрепления холстом управляет пользователь, даже при обновлении потоков.
    const observer = pinned ? null : new ResizeObserver(fit)
    observer?.observe(scene.closest('.viewport, .react-flow'))
    return () => {
      observer?.disconnect()
      scene.style.removeProperty('--trace-view')
      from?.removeAttribute('data-trace')
      to?.removeAttribute('data-trace')
    }
  }, [source, target, path, edge.source, edge.target, pinned])
  if (!path) return null
  return (
    <svg
      ref={wire}
      className="busTrace"
      data-pinned={pinned || undefined}
      aria-hidden="true"
      width="1"
      height="1"
    >
      <defs>
        <marker id={id + 'start'} markerWidth="5" markerHeight="5" refX="2.5" refY="2.5">
          <circle cx="2.5" cy="2.5" r="1.5" />
        </marker>
        <marker id={id + 'end'} markerWidth="5" markerHeight="5" refX="4.5" refY="2.5" orient="auto">
          <path d="M0 0 L5 2.5 L0 5Z" />
        </marker>
      </defs>
      <path d={path} markerStart={`url(#${id}start)`} markerEnd={`url(#${id}end)`} />
    </svg>
  )
}
