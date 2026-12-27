import React, { useId, useMemo, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react'
import { BusDock } from './ConnectionBus.jsx'
import { busRoute, neighborhood } from '../diagram/buses.mjs'

const cards = '.react-flow__node-block, .entity[data-id], .compactGraph section[data-id]'

function blockId(element) {
  if (element?.closest?.('.connectionBus, .react-flow__handle, dialog')) return
  return element?.closest?.(cards)?.dataset.id
}

export function useNeighborhood(view, selected, fixed = false) {
  const pinned = React.useContext(BusDock)?.selection?.pinned
  const [id, point] = useState()
  const prefix = useId()
  const focus = useMemo(() => {
    const neighbors = neighborhood(view, id) || neighborhood(view, selected)
    return neighbors && { ...neighbors, prefix }
  }, [view, id, selected, prefix])
  // Пока маршрут закреплён, наведение на блоки не должно его перекрывать.
  if (pinned) return { focus: null, handlers: {} }

  if (fixed) return { focus, handlers: { 'data-neighborhood': focus?.id } }

  const clear = () => point(undefined)
  const handlers = {
    'data-neighborhood': focus?.id,
    onPointerOver(event) {
      if (event.pointerType !== 'touch' && !event.buttons) point(blockId(event.target))
    },
    onPointerOut(event) {
      if (blockId(event.target) !== blockId(event.relatedTarget)) clear()
    },
    onPointerDownCapture: clear,
    onFocusCapture(event) {
      if (event.target.matches(':focus-visible')) point(blockId(event.target))
    },
    onBlurCapture: clear,
  }
  return { focus, handlers }
}

export function DirectionKey({ focus }) {
  if (!focus) return null
  return (
    <div className="directionKey" role="status">
      <span data-direction="incoming">
        <ArrowDownLeft aria-hidden />
        Входящие · {focus.incoming}
      </span>
      <span data-direction="outgoing">
        <ArrowUpRight aria-hidden />
        Исходящие · {focus.outgoing}
      </span>
    </div>
  )
}

export function DirectionPaths({ focus, buses, boxes }) {
  if (!focus) return null
  const gap = focus.incoming && focus.outgoing ? 6 : 0
  const groups = [
    { direction: 'incoming', peers: focus.sources, offset: -gap },
    { direction: 'outgoing', peers: focus.targets, offset: gap },
  ]
  return (
    <svg className="directionPaths" width="1" height="1" aria-hidden="true">
      {groups.map(({ direction, peers, offset }) => (
        <g key={direction} data-direction={direction}>
          <defs>
            <marker
              id={focus.prefix + direction}
              markerWidth="5"
              markerHeight="5"
              refX="5"
              refY="2.5"
              orient="auto-start-reverse"
            >
              <path d="M0 0 L5 2.5 L0 5Z" />
            </marker>
            <marker
              id={focus.prefix + direction + 'Dot'}
              markerWidth="4"
              markerHeight="4"
              refX="2"
              refY="2"
            >
              <circle cx="2" cy="2" r="1.5" />
            </marker>
          </defs>
          {[...peers].map((peer) => {
            const incoming = direction === 'incoming'
            const source = incoming ? peer : focus.id
            const target = incoming ? focus.id : peer
            const bus = buses.get(peer) || buses.get(focus.id)
            const linked = bus?.links.some((edge) => edge.source === source && edge.target === target)
            if (!linked) return null
            const route = busRoute(buses, boxes, source, target, offset)
            if (!route) return null
            return (
              <path
                key={peer}
                d={route[0]}
                markerStart={`url(#${focus.prefix}${direction}Dot)`}
                markerEnd={`url(#${focus.prefix}${direction})`}
              />
            )
          })}
        </g>
      ))}
    </svg>
  )
}
