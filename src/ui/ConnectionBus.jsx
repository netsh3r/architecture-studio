import React, { useContext, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDownLeft, ArrowUpRight, ChevronRight, Pin, Waypoints, X } from 'lucide-react'
import { BusTrace, routeViewport } from './BusTrace.jsx'
import { busPaths } from '../diagram/buses.mjs'
import { edgeKey } from '../shared/graph.mjs'
import { Mark, Review } from './Review.jsx'
import '../styles/buses.css'

const plural = new Intl.PluralRules('ru')
const forms = { one: 'связь', few: 'связи', many: 'связей' }

export const BusDock = React.createContext(null)

export function useBusDock(onOpen) {
  const host = useRef(null)
  const [selection, select] = useState(null)
  function pin(pinned) {
    select((current) => current && { ...current, pinned })
  }
  function close() {
    select(null)
    requestAnimationFrame(() => selection?.trigger.focus({ preventScroll: true }))
  }
  return { host, selection, select, pin, close, onOpen }
}

export function BusLayer({ groups, boxes, nodes, choose, inlineId, moveTo, menu }) {
  const audit = useContext(Review)
  const { host, selection, select, close, onOpen } = useContext(BusDock)
  const owner = useId()
  const selected = selection?.owner === owner ? selection : null
  const group = groups.buses.get(selected?.id)
  const missing = selected && !group
  useLayoutEffect(() => {
    if (!selected) return
    // При смене шины старая панель не должна закрыть новую.
    const release = () => select((current) => (current === selected ? null : current))
    if (missing) release()
    return release
  }, [selected, missing, select])
  if (!groups.buses.size) return null
  const paths = inlineId ? [{ id: inlineId }] : busPaths(groups, boxes)
  // В общем обзоре мелкие метки дублирует один полноразмерный список.
  const Marker = menu ? 'span' : 'button'

  function showBus(id, trigger) {
    const layer =
      trigger.closest('.react-flow__viewport-portal, .plot') ??
      trigger.closest('.graph, .explorer')?.querySelector('.react-flow__viewport-portal')
    onOpen()
    select({ owner, id, layer, trigger })
  }

  return (
    <>
      {menu &&
        createPortal(
          <select
            aria-label="Шины связей"
            value=""
            onChange={(event) => showBus(event.currentTarget.value, event.currentTarget)}
          >
            <option value="" disabled>
              Шины
            </option>
            {[...groups.buses].map(([id, { node, links }]) => (
              <option key={id} value={id}>
                {node.name} · {links.length}
              </option>
            ))}
          </select>,
          menu,
        )}
      {paths.map(({ id, x, y, path }) => {
        const { node, links } = groups.buses.get(id)
        const count = links.length + ' ' + forms[plural.select(links.length)]
        const alerts = links.filter((edge) => audit?.mark(edge)?.issues.length).length
        const caption = alerts ? '⚠ ' + alerts + ' из ' + links.length : count
        const title = 'Шина · ' + node.name + ' · ' + caption
        function open(event) {
          const bus = event.currentTarget.closest('.connectionBus')
          const trigger = menu?.querySelector('select') ?? bus.querySelector('button')
          showBus(id, trigger)
        }
        return (
          <div className="connectionBus" key={id}>
            {path && (
              <svg aria-hidden="true" width="1" height="1">
                <path className="busWire" d={path} />
                <path className="busHit nopan" d={path} onClick={open} />
              </svg>
            )}
            <Marker
              className="busBar nodrag nopan"
              style={{ left: x, top: y, color: alerts ? 'var(--red)' : undefined }}
              aria-hidden={menu ? true : undefined}
              aria-label={menu ? undefined : title}
              aria-expanded={menu ? undefined : selected?.id === id}
              aria-controls={selected?.id === id ? 'bus-details' : undefined}
              title={title}
              onClick={open}
            >
              <span>
                {caption}
                <ChevronRight aria-hidden />
              </span>
            </Marker>
          </div>
        )
      })}
      {group &&
        createPortal(
          <BusDetails
            key={selected.id}
            layer={selected.layer}
            moveTo={moveTo}
            drawing={selected.trigger.closest('.drawing')}
            buses={groups.buses}
            boxes={boxes}
            group={group}
            nodes={new Map(nodes.map((node) => [node.id, node]))}
            close={close}
            choose={(edge, peer) => {
              const action = choose?.(edge, peer)
              if (!action) return
              return () => {
                select(null)
                action()
              }
            }}
          />,
          host.current,
        )}
    </>
  )
}

function BusDetails({ group, nodes, choose, close, layer, drawing, buses, boxes, moveTo }) {
  const { selection, pin } = useContext(BusDock)
  const pinned = selection.pinned
  const [query, search] = useState('')
  const [preview, highlight] = useState(null)
  const term = query.trim().toLowerCase()
  const rows = group.links
    .map((edge) => {
      const incoming = edge.target === group.node.id
      const id = incoming ? edge.source : edge.target
      const peer = nodes.get(id)
      const name = peer?.name || id
      return { edge, incoming, peer, name, key: edgeKey(edge) }
    })
    .filter(({ name, edge }) => (name + ' ' + edge.label).toLowerCase().includes(term))
  const active = pinned ?? preview
  const link = rows.find((row) => row.key === active)?.edge

  useLayoutEffect(() => {
    if (pinned && !link) pin(null)
  }, [pinned, link, pin])

  function previewLink(key) {
    if (!pinned) highlight(key)
  }

  function togglePin(key, edge) {
    highlight(null)
    if (pinned === key) {
      pin(null)
      return
    }

    const frame = routeViewport(layer, boxes?.get(edge.source), boxes?.get(edge.target))
    if (frame) moveTo(frame)
    pin(key)
  }

  const directions = [
    { incoming: true, title: 'Входящие', Icon: ArrowDownLeft },
    { incoming: false, title: 'Исходящие', Icon: ArrowUpRight },
  ]
  const title = 'Связи · ' + group.node.name
  return (
    <section id="bus-details" className="busDetails dock" aria-label={title}>
      <div className="row">
        <h2 className="sourceTab">
          <Waypoints aria-hidden />
          <span>{title}</span>
        </h2>
        <button autoFocus aria-label="Закрыть связи" title="Закрыть связи" onClick={close}>
          <X aria-hidden />
        </button>
      </div>
      {link &&
        layer &&
        createPortal(<BusTrace edge={link} buses={buses} boxes={boxes} pinned={!!pinned} />, layer)}
      {link &&
        !layer &&
        drawing &&
        createPortal(
          <div className="compactRoute">
            <strong>{nodes.get(link.source)?.name}</strong>
            <span>→</span>
            <strong>{nodes.get(link.target)?.name}</strong>
          </div>,
          drawing,
        )}
      {group.links.length > 8 && (
        <input
          type="search"
          aria-label="Поиск по связям"
          placeholder="Название блока или связи"
          value={query}
          onChange={(event) => {
            highlight(null)
            search(event.target.value)
          }}
        />
      )}
      <div className="busList" tabIndex={0} role="region" aria-label="Состав шины">
        {directions.map(({ incoming, title, Icon }) => {
          const matches = rows.filter((item) => item.incoming === incoming)
          if (!matches.length) return null
          return (
            <section key={title}>
              <h3>
                {title} · {matches.length}
              </h3>
              {matches.map(({ edge, name, peer, key }) => {
                const action = choose?.(edge, peer)
                const pressed = key === pinned
                const label = edge.label || edge.basis || 'Без подписи'
                const openTitle = 'Открыть · ' + name + ' · ' + label
                return (
                  <div className="busEntry" key={key}>
                    <button
                      className="busRow"
                      aria-pressed={pressed}
                      title={pressed ? 'Снять закрепление' : 'Закрепить подсветку'}
                      data-preview={key === active || undefined}
                      onPointerEnter={() => previewLink(key)}
                      onPointerLeave={() => highlight(null)}
                      onFocus={() => previewLink(key)}
                      onBlur={() => highlight(null)}
                      onClick={() => togglePin(key, edge)}
                    >
                      <Icon aria-hidden />
                      <Mark id={edge} inline />
                      <span>
                        <strong>{name}</strong>
                        <small>{edge.estimated ? 'Предположение · ' + label : label}</small>
                      </span>
                      <Pin aria-hidden />
                    </button>
                    {action && (
                      <button
                        className="busOpen"
                        title={openTitle}
                        aria-label={openTitle}
                        onClick={action}
                      >
                        <ChevronRight aria-hidden />
                      </button>
                    )}
                  </div>
                )
              })}
            </section>
          )
        })}
        {!rows.length && <p role="status">Таких связей нет</p>}
      </div>
    </section>
  )
}
