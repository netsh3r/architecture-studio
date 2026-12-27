import { getBezierPath, Position } from '@xyflow/react'
import { roundedPath } from '../diagram/routing.mjs'
import { sectionRoutes } from './hierarchy.mjs'

// Все координаты относятся к файлу. Поля над и под схемой оставляем для кнопок.
const sizes = {
  regular: { header: 96, row: 46, file: 88, component: 126, arrow: 68, gap: 16 },
  compact: { header: 86, row: 40, file: 64, component: 82, arrow: 36, gap: 12 },
  mini: { header: 40, row: 34, file: 36, component: 50, arrow: 20, gap: 10 },
}

export function fileViewport({ nodes, activeFrame, fileSize, filePadding }, host, automatic) {
  const points = [...nodes, { ...activeFrame, x: -filePadding, w: activeFrame.w + 2 * filePadding }]
  const left = Math.min(...points.map((n) => n.x))
  const top = Math.min(...points.map((n) => n.y))
  const right = Math.max(...points.map((n) => n.x + n.w))
  const bottom = Math.max(...points.map((n) => n.y + n.h))
  const { clientWidth: width, clientHeight: height } = host
  const mini = fileSize === 'mini'
  const scale = Math.min(
    1.1,
    (width - 24) / (right - left),
    (height - (mini ? 108 : 176)) / (bottom - top),
  )
  const zoom = Math.max(automatic && !mini ? 0.72 : 0.05, scale)
  return {
    x: (width - (left + right) * zoom) / 2,
    y: (height - (top + bottom) * zoom) / 2 - (mini ? 2 : 18),
    zoom,
  }
}

// Внутренние вызовы обходят строки по внешнему краю листа.
function laneWidth(row, center) {
  return 14 + (Math.abs(row.y - center.y) / row.h) * 6
}

function rowLink(row, center, w, incoming, slot) {
  const x = incoming ? 4 : w - 4
  const lane = (incoming ? 0 : w) + (incoming ? -1 : 1) * laneWidth(row, center)
  const a = row.y + row.h / 2
  const b = center.y + center.h / 2 + slot
  const [start, end] = incoming ? [a, b] : [b, a]
  return roundedPath([
    { x, y: start },
    { x: lane, y: start },
    { x: lane, y: end },
    { x, y: end },
  ])
}

function peerLink(peer, file, mid, stacked, incoming, offset, count) {
  const { x, y, w, h } = peer
  const spread = offset * Math.min(18, 32 / Math.max(1, count - 1))
  const outside = stacked
    ? [x + w / 2, y + (incoming ? h + 3 : -4), incoming ? Position.Bottom : Position.Top]
    : [x + (incoming ? w + 3 : -4), y + h / 2, incoming ? Position.Right : Position.Left]
  const inside = stacked
    ? [
        file.w / 2 + offset * 100,
        incoming ? -4 : file.h + 3,
        incoming ? Position.Top : Position.Bottom,
      ]
    : [incoming ? -4 : file.w + 3, mid + spread, incoming ? Position.Left : Position.Right]
  const [sourceX, sourceY, sourcePosition] = incoming ? outside : inside
  const [targetX, targetY, targetPosition] = incoming ? inside : outside
  return getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition })
}

// Проекция готовой схемы сохраняет идентификаторы, объекты связей и ручную раскладку обзора.
export function fileLayout(model, selected, width, height, all = false) {
  const file = model.activeFrame
  if (!selected || !['file', 'class'].includes(file?.kind)) return
  const members = model.nodes.filter((n) => n.frameKey === file.key)
  if (!members.some((n) => n.id === selected && n.kind === 'method')) return
  // Большие списки, планы и сравнение версий требуют полной схемы.
  if (members.length > 10 || model.nodes.some((n) => n.delta || n.planned)) return
  if (model.allEdges.some((e) => e.delta || e.items.some((item) => item.planned))) return
  const edges = sectionRoutes(model.allEdges, model, { filter: true, focus: selected })
  const byPeer = new Map(edges.map((e) => [e.source === selected ? e.target : e.source, e]))
  if (byPeer.has(selected) || byPeer.size !== edges.length) return
  const peers = model.nodes.filter((n) => n.frameKey !== file.key && byPeer.has(n.id))
  const inputs = peers.filter((n) => byPeer.get(n.id).target === selected)
  const outputs = peers.filter((n) => byPeer.get(n.id).source === selected)
  // Если есть локальный вызов, оставляем обе стороны свободными для дуг между строками.
  const local = members.some((n) => byPeer.has(n.id))
  const stacked = width < 900 || local
  if (Math.max(inputs.length, outputs.length) > (stacked ? 2 : 6)) return
  const size =
    stacked && (height < 520 || (all && height < 640))
      ? 'mini'
      : stacked && (width < 460 || height < 740)
        ? 'compact'
        : 'regular'
  const { header, row, gap, arrow } = sizes[size]
  const visible = members.filter(
    (n) => size !== 'mini' || all || n.id === selected || byPeer.has(n.id),
  )
  const w = stacked
    ? Math.min(404, Math.max(local ? 282 : 308, width - (local || size === 'regular' ? 100 : 32)))
    : 340
  const h = header + row * visible.length + (size === 'mini' ? 6 : 10)
  const parent = model.frames.find((f) => f.key === file.scope)
  const activeFrame = {
    ...file,
    x: 0,
    y: 0,
    w,
    h,
    width: w,
    height: h,
    header,
    fileDetail: true,
    shown: visible.length,
    parentName: parent?.name,
  }
  visible.sort((a, b) => (a.source?.line ?? 0) - (b.source?.line ?? 0))
  const nodes = visible.map((n, i) => ({
    ...n,
    x: 10,
    y: header + i * row,
    w: w - 20,
    h: row,
    fileRow: true,
  }))
  const center = nodes.find((n) => n.id === selected)
  const mid = center.y + row / 2
  const fileWiring = new Map()
  let filePadding = 0
  // Ближние дуги заканчиваются у краёв строки, дальние ближе к её середине.
  for (const incoming of [true, false]) {
    const rows = nodes.filter((n) => {
      const e = byPeer.get(n.id)
      return e && (e.target === selected) === incoming
    })
    const above = rows.filter((n) => n.y < center.y).reverse()
    const below = rows.filter((n) => n.y > center.y).reverse()
    const step = Math.min(12, 26 / Math.max(1, rows.length - 1))
    above.concat(below).forEach((n, i) => {
      const slot = (i - (rows.length - 1) / 2) * step
      filePadding = Math.max(filePadding, laneWidth(n, center))
      fileWiring.set(byPeer.get(n.id), { arm: rowLink(n, center, w, incoming, slot) })
    })
  }
  // В узкой панели поток идёт сверху вниз. В широкой стрелки подходят к строке метода.
  function place(list, incoming) {
    const pairWidth = Math.min(232, Math.max(156, (width - 24 - gap) / 2))
    const cardWidth = stacked ? (list.length === 1 ? w : pairWidth) : 244
    const component = list.some((n) => n.kind === 'component')
    const cardHeight = component
      ? cardWidth >= 320 && size === 'regular'
        ? 104
        : sizes[size].component
      : sizes[size].file
    list.forEach((n, i) => {
      const offset = i - (list.length - 1) / 2
      const x = stacked
        ? (w - cardWidth) / 2 + (cardWidth + gap) * offset
        : incoming
          ? -cardWidth - 96
          : w + 96
      const y = stacked
        ? incoming
          ? -cardHeight - arrow
          : h + arrow
        : mid - cardHeight / 2 + offset * (cardHeight + gap)
      const peer = { ...n, x, y, w: cardWidth, h: cardHeight, filePeer: true }
      nodes.push(peer)
      const arm = peerLink(peer, activeFrame, mid, stacked, incoming, offset, list.length)
      fileWiring.set(byPeer.get(n.id), { arm })
    })
  }
  place(inputs, true)
  place(outputs, false)
  if (fileWiring.size !== edges.length) return
  return {
    ...model,
    nodes,
    edges,
    activeFrame,
    frames: [activeFrame],
    fileWiring,
    fileSize: size,
    filePadding,
  }
}
