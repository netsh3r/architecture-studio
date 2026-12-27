function ownsBranch(buses, source, target) {
  return buses.has(source) && (!buses.has(target) || source < target)
}

export function traceFrame(view, a, b, current) {
  // Сетка уже выделила панели свою область за пределами холста.
  const { left, bottom } = view
  const width = view.right - left
  const height = bottom - view.top
  if (width <= 0 || height <= 0) return

  const x1 = Math.min(a.x - a.w, b.x - b.w) - 30
  const y1 = Math.min(a.y - a.h, b.y - b.h) - 16
  const x2 = Math.max(a.x + a.w, b.x + b.w) + 32
  const y2 = Math.max(a.y + a.h, b.y + b.h) + 40
  const fits =
    current.left + x1 * current.scale >= left &&
    current.top + y1 * current.scale >= view.top &&
    current.left + x2 * current.scale <= view.right &&
    current.top + y2 * current.scale <= bottom
  // В общем обзоре оба блока могут помещаться, но названия уже трудно прочитать.
  if (fits && current.scale >= 0.75) return

  const scale = Math.min(1, width / (x2 - x1), height / (y2 - y1))
  const x = left + (width - (x1 + x2) * scale) / 2
  const y = view.top + (height - (y1 + y2) * scale) / 2
  return { x, y, scale }
}

export function connectionBuses({ nodes, edges }) {
  const index = new Map(nodes.map((node) => [node.id, { node, links: [] }]))
  for (const edge of edges) {
    index.get(edge.source)?.links.push(edge)
    if (edge.target !== edge.source) {
      index.get(edge.target)?.links.push(edge)
    }
  }
  const buses = new Map([...index].filter(([, group]) => group.links.length > 3))
  const single = []
  const branches = new Map()
  for (const edge of edges) {
    if (!buses.has(edge.source) && !buses.has(edge.target)) {
      single.push(edge)
      continue
    }
    if (edge.source === edge.target) continue

    // У двух шин общая ветка, но в обеих доступны все направления и подписи.
    const owner = ownsBranch(buses, edge.source, edge.target) ? edge.source : edge.target
    const peer = owner === edge.source ? edge.target : edge.source
    const key = JSON.stringify([owner, peer])
    if (!branches.has(key)) branches.set(key, { owner, peer, edge })
  }
  return { buses, single, branches: [...branches.values()] }
}

export function neighborhood({ nodes, edges }, id) {
  if (!id || !nodes.some((node) => node.id === id)) return null
  const roles = new Map()
  // На шине рисуем одну ветку к соседу в каждом направлении, но считаем все операции.
  const sources = new Set()
  const targets = new Set()
  let incoming = 0
  let outgoing = 0
  for (const edge of edges) {
    if (edge.target === id || (edge.both && edge.source === id)) {
      sources.add(edge.target === id ? edge.source : edge.target)
      incoming++
    }
    if (edge.source === id || (edge.both && edge.target === id)) {
      targets.add(edge.source === id ? edge.target : edge.source)
      outgoing++
    }
  }
  for (const source of sources) roles.set(source, 'incoming')
  for (const target of targets) {
    roles.set(target, sources.has(target) ? 'both' : 'outgoing')
  }
  roles.set(id, 'center')
  return { id, roles, sources, targets, incoming, outgoing }
}

export function directionOf(edge, focus) {
  if (edge.target === focus?.id) return 'incoming'
  if (edge.source === focus?.id) return 'outgoing'
}

export function busRoute(buses, boxes, source, target, offset = 0) {
  const forward = ownsBranch(buses, source, target)
  const owner = forward ? source : target
  const peer = forward ? target : source
  const box = boxes.get(owner)
  const end = boxes.get(peer)
  if (!box || !end || source === target) return

  // На общей части шины встречные запросы идут рядом по разным полосам.
  const y = box.y + box.h + 24 + offset
  const joined = buses.has(peer)
  const targetY = (joined ? end.y + end.h + 24 : end.y) + offset
  const side = end.x < box.x ? -1 : 1
  const stacked = Math.abs(end.x - box.x) < box.w + end.w + 36
  // К дальнему блоку спускаемся возле него, а соседям оставляем один общий поворот.
  const distant = Math.abs(end.x - box.x) > box.w + end.w + 200
  const nearOwner = box.x + side * (box.w + 18)
  const nearPeer = end.x - side * (end.w + 18)
  const gutter = distant ? nearPeer : nearOwner
  const outside = Math.max(box.x + box.w, end.x + end.w) + 22
  const turn = (stacked ? outside : gutter) + offset
  const port = end.x + Math.sign(turn - end.x) * end.w
  const targetX = joined ? end.x + offset : port
  const points = [
    [box.x + offset, box.y + box.h],
    [box.x + offset, y],
    [turn, y],
    [turn, targetY],
    [targetX, targetY],
  ]
  if (joined) points.push([end.x + offset, end.y + end.h])
  if (!forward) points.reverse()
  return ['M' + points.join('L'), turn, (y + targetY) / 2]
}

export function busPaths({ buses, branches }, boxes) {
  const taps = Map.groupBy(branches, (branch) => branch.owner)
  const ready = [...buses.keys()].filter((id) => boxes.has(id))
  return ready.map((id) => {
    const box = boxes.get(id)
    const x = box.x
    const y = box.y + box.h + 24
    const stem = box.y + box.h
    let path = 'M' + x + ' ' + stem + 'V' + y
    for (const { peer } of taps.get(id) || []) {
      const route = busRoute(buses, boxes, id, peer)
      if (route) path += route[0]
    }
    return { id, x, y, path }
  })
}
