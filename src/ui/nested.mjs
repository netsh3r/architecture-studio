import { neighborhood } from '../diagram/buses.mjs'

// Каждая раскрытая карточка заменяется рамкой. Считаем размеры от листа
// к корню, затем переводим локальные координаты в координаты одного холста.
const resource = (n) => n.deviceLocal || ['database', 'cache', 'queue'].includes(n.kind)
const entry = (e) => ['ENTRY', 'PAGE', 'HTTP_REQUEST', 'STARTS', 'CONSUMES'].includes(e.type)
const operation = (e) => !['CALLS', 'IMPORTS'].includes(e.type)
const weight = (rows) => rows.reduce((sum, e) => sum + e.count * (e.type === 'IMPORTS' ? 1 : 5), 0)
const ranked = (links, side) =>
  Array.from(
    Map.groupBy(links, (l) => l[side]),
    ([id, rows]) => ({ id, score: weight(rows) }),
  ).sort((a, b) => b.score - a.score)

function boundary(ids, links) {
  const inputs = links.filter((l) => !ids.has(l.from) && ids.has(l.to))
  const outputs = links.filter((l) => !ids.has(l.to) && ids.has(l.from))
  const exits = new Set()
  for (const rows of Map.groupBy(outputs.filter(operation), (l) => l.to).values())
    exits.add(ranked(rows, 'from')[0].id)
  return { inputs, outputs, exits, starts: ranked(inputs.filter(entry), 'to') }
}

// Идём от подключения против стрелок до ближайшего реального вызова извне.
function connectionPath(inputs, target, links, local) {
  const inbound = new Set(inputs.filter((e) => e.type === 'CALLS').map((e) => e.to))
  const callers = Map.groupBy(
    links.filter((e) => e.type === 'CALLS' && local.has(e.from)),
    (e) => e.to,
  )
  const paths = [[target]]
  const seen = new Set([target])
  for (const path of paths) {
    if (inbound.has(path[0])) return path
    if (path.length >= 5) continue
    for (const e of callers.get(path[0]) || []) {
      if (seen.has(e.from)) continue
      seen.add(e.from)
      paths.push([e.from, ...path])
    }
  }
  return [target]
}

// Выбор мышью не участвует в сортировке, размещении и выборе соседей.
// Состав видимой части ветки определяется только её собственными связями.
function overview(nodes, port, depth, links, external, stores, through) {
  const local = new Set(nodes.map((n) => n.id))
  if (nodes.some((n) => n.kind === 'area')) return { chosen: local }
  const degree = new Map()
  for (const l of links)
    for (const id of [l.from, l.to])
      if (local.has(id)) degree.set(id, (degree.get(id) || 0) + l.count)
  const hub = nodes.reduce(
    (a, n) => (!a || (degree.get(n.id) || 0) > (degree.get(a.id) || 0) ? n : a),
    null,
  )?.id
  const limit = nodes.some((n) => n.kind === 'table') ? 15 : depth === 0 ? 12 : depth === 1 ? 5 : 4
  const chosen = new Set()
  function add(id) {
    if (local.has(id) && chosen.size < limit) chosen.add(id)
  }
  for (const l of port.inputs) if (l.type === 'ENTRY') add(l.to)
  for (const n of nodes) if (n.entry) add(n.id)
  // Подключение сохраняет свой вход и при большом числе чтений из других модулей.
  for (const l of port.outputs)
    if (l.type === 'ACCESSES' && stores.some((n) => n.id === l.to && n.tableCount))
      for (const id of connectionPath(port.inputs, l.from, links, local)) {
        chosen.add(id)
        through.add(id)
      }
  const pages = links.filter((l) => l.type === 'PAGE')
  for (const l of pages) if (local.has(l.from)) add(l.from)
  if (pages.length <= 8)
    for (const l of pages)
      if (local.has(l.to)) {
        chosen.add(l.to)
        // Страница может делегировать все запросы отдельному компоненту.
        if (
          depth === 1 &&
          !port.outputs.some((e) => e.from === l.to && e.type === 'HTTP_REQUEST')
        ) {
          const client = links.find(
            (e) =>
              e.from === l.to &&
              e.to !== l.from &&
              e.type === 'CALLS' &&
              local.has(e.to) &&
              port.outputs.some((out) => out.from === e.to && out.type === 'HTTP_REQUEST'),
          )
          if (client) chosen.add(client.to)
        }
      }
  if (nodes.some((n) => n.kind === 'table')) add(nodes.find((n) => n.body)?.id)
  for (const n of external.slice(0, 6)) {
    const id = ranked(
      port.outputs.filter((l) => l.to === n.id),
      'from',
    )[0]?.id
    if (local.has(id)) chosen.add(id)
  }
  add(hub)
  const arrivals = port.starts.length ? port.starts : ranked(port.inputs, 'to')
  add(arrivals[0]?.id)
  for (const id of port.exits) add(id)
  if (depth === 1) for (const n of arrivals.slice(1, 3)) add(n.id)
  for (const n of ranked(
    links.flatMap((l) =>
      l.from === hub ? [{ ...l, id: l.to }] : l.to === hub ? [{ ...l, id: l.from }] : [],
    ),
    'id',
  ))
    add(n.id)
  for (const n of arrivals) add(n.id)
  for (const n of nodes) add(n.id)
  // У хранилища может быть единственный клиент за пределами обычной выборки.
  for (const n of stores) {
    if (port.outputs.some((l) => l.to === n.id && l.type === 'ACCESSES' && chosen.has(l.from)))
      continue
    const source = ranked(
      port.outputs.filter((l) => l.to === n.id),
      'from',
    )[0]
    if (source) chosen.add(source.id)
  }
  return { chosen, hub }
}

// Общие сервисы ставим между их клиентами, локальные базы рядом со своим клиентом.
function clientColumns(items, links) {
  const clients = items.filter((n) => n.kind === 'mobile' || n.kind === 'client')
  if (clients.length < 2 || !clients.every((n) => n.planned)) return

  const order = new Map(clients.map((n, i) => [n.id, i]))
  const sources = new Map()
  for (const { from, to } of links) {
    if (!order.has(from)) continue
    sources.set(to, [...(sources.get(to) || []), order.get(from)])
  }
  const others = items.filter((n) => !order.has(n.id))
  const rank = (n) => sources.get(n.id).reduce((a, b) => a + b, 0) / sources.get(n.id).length
  const direct = others.filter((n) => sources.has(n.id)).sort((a, b) => rank(a) - rank(b))
  const rest = others.filter((n) => !sources.has(n.id))
  return [clients, direct, rest].filter((column) => column.length)
}

function columnsFor(items, port, i, links, focus, attachments) {
  const first = [],
    middle = [],
    last = []
  const starts = new Set(port.starts.map((n) => n.id))
  if (!i) {
    const clients = clientColumns(items, links)
    if (clients) return clients
    const client = items.find(
      (n) => n.actor || starts.has(n.id) || n.kind === 'client' || n.kind === 'mobile',
    )
    // Колонку задаёт связь на C2, даже когда вместо карточки уже видны таблицы.
    const attached = (n) => links.some((l) => l.from === client?.id && l.to === n.id)
    for (const item of items) {
      if (item === client) first.push(item)
      else if (attached(item) && item.kind === 'native') first.unshift(item)
      else if (attached(item) && resource(item)) first.push(item)
      else if (resource(item)) last.push(item)
      else middle.push(item)
    }
    if (middle.length === 2 && client) {
      const proxy = middle.find(
        (n) =>
          links.some((l) => l.type === 'HTTP_REQUEST' && l.from === client.id && l.to === n.id) &&
          links.some(
            (l) =>
              l.type === 'HTTP_REQUEST' && l.from === n.id && middle.some((m) => m.id === l.to),
          ),
      )
      if (proxy)
        return [first, [proxy], middle.filter((n) => n !== proxy), last].filter((col) => col.length)
    }
    // У серверной базы сбоку нужен проход для общей линии запросов к таблицам.
    const singleStorage = last.length === 1 && ['database', 'cache'].includes(last[0].kind)
    if (middle.length === 1 && last.length === 1 && !singleStorage) middle.push(last.pop())
    return [first, middle, last].filter((col) => col.length)
  }
  // Не растягиваем всю колонку до ширины раскрытого файла или компонента.
  const expanded = items.filter((n) => n.frame)
  if (
    expanded.length === 1 &&
    !starts.has(expanded[0].id) &&
    items.length > 2 &&
    items.every((n) => ['component', 'file'].includes(n.kind) && !attachments.has(n.id))
  ) {
    return [items.filter((n) => !n.frame), expanded]
  }
  const entryId = port.inputs.find((l) => l.type === 'ENTRY')?.to
  const root = items.find((n) => n.id === entryId)
  // От входа в интерфейс до общей шины сервиса оставляем прямой проход.
  if (root && items.length > 2) {
    const above = items.filter((n) => n !== root && attachments.get(n.id) === 'native')
    const below = items.filter((n) => n !== root && attachments.get(n.id) === 'below')
    if (i === 1 || above.length || below.length) {
      const peers = items.filter((n) => n !== root && !attachments.has(n.id))
      const pages = new Set(links.filter((l) => l.type === 'PAGE').map((l) => l.to))
      if (pages.size) {
        // Помещаем обработчик рядом с его страницей, не меняя порядок при наведении.
        for (const page of peers.filter((n) => pages.has(n.id))) {
          if (port.outputs.some((l) => l.from === page.id && l.type === 'HTTP_REQUEST')) continue
          const client = peers.find(
            (n) =>
              !pages.has(n.id) &&
              links.some((l) => l.type === 'CALLS' && l.from === page.id && l.to === n.id),
          )
          if (client) {
            peers.splice(peers.indexOf(client), 1)
            peers.splice(peers.indexOf(page) + 1, 0, client)
          }
        }
      }
      return [[...above, root, ...below], peers].filter((col) => col.length)
    }
  }
  const parallel = items.every((n) => n.kind === 'method' && !n.frame)
  const outputFiles = items.filter(
    (n) => n.frame && n.kind === 'file' && n.outputs.some((l) => l.type === 'HTTP_REQUEST'),
  )
  if (
    outputFiles.length &&
    outputFiles.length < items.length &&
    items.every((n) => n.kind === 'file')
  )
    return [items.filter((n) => !outputFiles.includes(n)), outputFiles]
  if (parallel && items.length > 1) {
    const ids = new Set(items.map((n) => n.id))
    const exits = new Set(port.outputs.filter(operation).map((l) => l.from))
    // Независимые обработчики подключаются к общей шине с одной стороны.
    if (
      (items.every((n) => exits.has(n.id)) || items.every((n) => starts.has(n.id))) &&
      !links.some((l) => ids.has(l.from) && ids.has(l.to))
    )
      return [items]
  }
  const direction = (n) =>
    weight(links.filter((e) => e.from === n.id && e.to === focus)) -
    weight(links.filter((e) => e.to === n.id && e.from === focus))
  const connects = (n) => port.exits.has(n.id) || n.id === focus
  for (const item of items) {
    if (port.exits.has(item.id)) last.push(item)
    else if (starts.has(item.id)) first.push(item)
    else if (item.id === focus || direction(item) < 0) last.push(item)
    else first.push(item)
  }
  const half = Math.ceil(items.length / 2)
  first.sort(
    (a, b) => Number(starts.has(b.id)) - Number(starts.has(a.id)) || direction(b) - direction(a),
  )
  if (first.length > half && !first.every((n) => starts.has(n.id))) last.push(...first.splice(half))
  if (last.length > half) {
    last.sort((a, b) => Number(connects(b)) - Number(connects(a)))
    first.push(...last.splice(half))
  }
  const storage = port.outputs.find((l) => l.type === 'ACCESSES')?.from
  if (storage && first.some((n) => n.id === storage) && first.length > 1) {
    last.push(
      ...first.splice(
        first.findIndex((n) => n.id === storage),
        1,
      ),
    )
    const caller = last.find((n) =>
      links.some((l) => l.type === 'CALLS' && l.from === n.id && l.to === storage),
    )
    if (caller) first.push(...last.splice(last.indexOf(caller), 1))
  }
  const exitRank = (n) =>
    port.outputs.some((e) => e.from === n.id && e.type === 'HTTP_REQUEST')
      ? -1
      : port.exits.has(n.id)
        ? 1
        : 0
  last.sort((a, b) => exitRank(a) - exitRank(b))
  // Выравниваем связанные пары по строкам перед прокладкой стрелок.
  const preferred = (n) => {
    const scores = last.map((b) =>
      weight(
        links.filter(
          (e) => (e.from === n.id && e.to === b.id) || (e.to === n.id && e.from === b.id),
        ),
      ),
    )
    return scores.reduce((s, w, j) => s + w * j, 0) / (scores.reduce((s, w) => s + w, 0) || 1)
  }
  first.sort((a, b) => preferred(a) - preferred(b))
  return [first, last].filter((col) => col.length)
}

const contextCard = { w: 212, h: 88 }

function referenceTable(items, links) {
  if (items.length < 5 || items.some((n) => n.kind !== 'table')) return
  const ids = new Set(items.map((n) => n.id))
  const sources = new Map()
  for (const link of links) {
    if (link.type !== 'FOREIGN_KEY' || link.from === link.to) continue
    if (!ids.has(link.from) || !ids.has(link.to)) continue
    if (!sources.has(link.to)) sources.set(link.to, new Set())
    sources.get(link.to).add(link.from)
  }
  const largest = [...sources].sort((a, b) => b[1].size - a[1].size)[0]
  if (!largest || largest[1].size < 4) return
  return items.find((n) => n.id === largest[0])
}

// Карточки и раскрытые области занимают разные ряды. В каждом ряду
// отступы совпадают, поэтому у таблиц есть общий проход для шины.
function catalogRows(items, gap, reserved) {
  const cards = items.filter((n) => !n.frame)
  const areas = items.filter((n) => n.frame)
  const rows = []
  function append(nodes, columns) {
    for (let i = 0; i < nodes.length; i += columns) {
      const row = nodes.slice(i, i + columns)
      const width = row.reduce((sum, n) => sum + n.w + gap, -gap)
      const header = Math.max(...row.map((n) => n.header || 0))
      rows.push({ row, width, header })
    }
  }
  const columns = Math.min(7, Math.ceil(Math.sqrt((cards.length + reserved) * 0.78)))
  const cols = columns - reserved
  if (cards[0]?.body && cards.length % cols === 1) append([cards.shift()], 1)
  append(cards, cols)
  append(areas, Math.ceil(Math.sqrt(areas.length / 2)))
  return rows
}

// На узком холсте разворачиваем те же колонки в строки и на C1, и на C2.
function stackClients(frame, nodes, links) {
  const inside = nodes.filter((n) => n.depth === 0)
  const columns = clientColumns(inside, links)
  if (!columns) return
  const people = nodes.filter((n) => n.depth < 0 && n.kind === 'person')
  const services = nodes.filter((n) => n.depth < 0 && n.kind !== 'person')
  const step = contextCard.w + 32
  const width = 2 * step

  function rows(items, top) {
    for (let i = 0; i < items.length; i += 2) {
      const pair = items.slice(i, i + 2)
      const start = (width - (pair.length - 1) * step) / 2
      pair.forEach((item, j) => {
        item.x = start + j * step - item.w / 2
        item.y = top
      })
      top += Math.max(...pair.map((n) => n.h)) + 42
    }
    return top
  }

  rows(people, -Math.ceil(people.length / 2) * (contextCard.h + 42))
  let top = rows(columns[0], frame.header)
  for (const column of columns.slice(1)) {
    if (column.length <= 2) {
      top = rows(column, top)
      continue
    }
    top = rows(column.filter(resource), top)
    top = rows(
      column.filter((n) => !resource(n)),
      top,
    )
  }
  frame.stacked = true
  frame.w = width
  frame.width = width
  frame.h = top - 18
  frame.height = frame.h
  rows(services, frame.h + 42)
}

const clientSystem = (n) => ['mobile', 'client', 'native'].includes(n.kind)

function componentColumns(items, port) {
  const ordered = [...items]
  const inputs = new Set(port.inputs.map((link) => link.to))
  const first = ordered.findIndex((item) => inputs.has(item.id))
  if (first >= 0) {
    const [entryPoint] = ordered.splice(first, 1)
    ordered.splice(1, 0, entryPoint)
  }
  const columns = [[], [], []]
  ordered.forEach((item, index) => columns[index % columns.length].push(item))
  return columns
}

// Раскрытая система занимает место своего блока среди остальных участников C1.
function placeSystems(frames, outside, tiny, place) {
  const systems = [...frames, ...outside.filter((n) => n.contextSystem)]
  const people = outside.filter((n) => n.kind === 'person')
  const clients = systems.filter(clientSystem)
  clients.sort((a, b) => Number(b.kind === 'mobile') - Number(a.kind === 'mobile'))
  const servers = systems.filter((n) => !clientSystem(n))
  const others = outside.filter((n) => n.kind !== 'person' && !n.contextSystem)

  if (tiny) {
    for (const frame of frames) frame.stacked = true
    let top = 0
    for (const group of [people, clients, servers, others]) {
      for (let i = 0; i < group.length; i += 2) {
        const row = group.slice(i, i + 2)
        const width = row.reduce((sum, n) => sum + n.w + 32, -32)
        let left = -width / 2
        for (const node of row) {
          place(node, left, top)
          left += node.w + 32
        }
        top += Math.max(...row.map((n) => n.h)) + 42
      }
    }
    return
  }

  const openClient = frames.some(clientSystem)
  const inputs = openClient ? people : [...clients, ...people]
  const center = openClient ? clients : servers
  const outputs = openClient ? [...servers, ...others] : others
  let left = 0
  for (const column of [inputs, center, outputs].filter((group) => group.length)) {
    const width = Math.max(...column.map((n) => n.w))
    const height = column.reduce((sum, n) => sum + n.h + 52, -52)
    let top = -height / 2
    for (const node of column) {
      place(node, left + (width - node.w) / 2, top)
      top += node.h + 52
    }
    left += width + 76
  }
}

// На C1 сохраняем центры приложений внутри будущей рамки C2.
export function contextLayout(view, nodes, edges, narrow) {
  const system = nodes.find((n) => n.kind === 'system')
  const separate = nodes.some((n) => n.contextSystem)
  if (!view.outline || Boolean(system) === separate) return
  const surroundings = nodes.filter((n) => n !== system && !n.contextSystem)
  const person = nodes.find((n) => n.kind === 'person')
  const { nodes: inside, links } = view.outline
  const root = system || { id: '@system', name: view.trail[0].name }
  const canvas = { surroundings, levels: [{ ...root, level: 'C2', nodes: inside }], links }
  const plan = nestedLayout({ canvas }, [], '', false, narrow)
  const reserve = plan.frames[0]
  const clientCard = narrow === true ? { ...contextCard, w: 184 } : contextCard
  const positions = new Map(
    plan.nodes.map((n) => {
      const client = n.kind === 'mobile' || n.kind === 'client'
      const card = client && n.depth === 0 ? clientCard : contextCard
      const position = {
        ...card,
        x: n.x + (n.w - card.w) / 2,
        y: n.y + (n.h - card.h) / 2,
      }
      return [n.id, position]
    }),
  )
  if (system) {
    positions.set(system.id, {
      x: (reserve.w - contextCard.w) / 2,
      y: positions.get(person?.id)?.y ?? (reserve.h - contextCard.h) / 2,
    })
  }
  if (nodes.some((n) => !positions.has(n.id))) return
  return {
    nodes: nodes.map((n) => ({ ...n, ...contextCard, ...positions.get(n.id), depth: -1 })),
    edges,
    reserve,
    compact: true,
    horizontal: true,
    narrow,
  }
}

function layoutMetrics(narrow, plannedComponents) {
  if (plannedComponents) return { w: 156, h: 82, gap: 48, dy: 36, pad: 24 }
  if (narrow === 'small') return { w: 156, h: 94, gap: 43, dy: 42, pad: 24 }
  if (narrow) return { w: 156, h: 84, gap: 62, dy: 46, pad: 24 }
  return { w: 184, h: 88, gap: 94, dy: 52, pad: 32 }
}

export function nestedLayout(view, internal, selection, all, narrow) {
  const { canvas } = view
  const levels = canvas.levels.map((l, i) => ({
    ...l,
    nodes: l.nodes || view.nodes,
    key: l.key ?? (i ? l.id : ''),
    scope: l.scope ?? (i > 1 ? canvas.levels[i - 1].id : i === 1 ? '' : '@context'),
    current: l.current ?? i === canvas.levels.length - 1,
  }))
  // Самостоятельные системы C1 раскрываются рядом, у обычного дерева корень один.
  const roots = levels.filter((level) => level.scope === '@context')
  const byParent = Map.groupBy(levels, (level) => level.scope)
  const tiny = narrow === 'small'
  const plannedComponents = view.systemId && levels.some((level) => level.level === 'C3')
  const { w, h, gap, dy, pad } = layoutMetrics(narrow, plannedComponents)
  const surroundings = canvas.surroundings ?? (canvas.person ? [canvas.person] : [])
  const people = surroundings.filter((n) => n.kind === 'person')
  const rootNodes = roots.flatMap((root) => root.nodes)
  const stores = rootNodes.filter(resource)
  const outsideSystem = (n) => n.kind === 'external' && !n.deviceLocal
  const services = surroundings.filter((n) => n.kind !== 'person')
  const byService = new Map(services.map((n) => [n.id, n]))
  for (const n of rootNodes.filter(outsideSystem)) {
    if (!byService.has(n.id)) byService.set(n.id, n)
  }
  const external = [...byService.values()]
  for (const root of roots) root.nodes = root.nodes.filter((n) => !outsideSystem(n))
  const refined = new Set(canvas.refined)
  const links = [...canvas.links, ...internal].filter((link) => !refined.has(link.id))
  const attachments = new Map()
  for (const n of rootNodes.filter((n) => n.kind === 'native' || resource(n))) {
    for (const l of canvas.links) {
      const destination = l.to.startsWith('@body:') ? l.to.slice(6) : l.to
      if (destination === n.id) attachments.set(l.from, resource(n) ? 'below' : 'native')
    }
  }
  const revealed = new Set([...(view.revealed || []), selection])
  const through = new Set()
  const nodes = [],
    frames = []
  function leaf(n, level, depth) {
    const codeCard = depth > 0 && ['component', 'file'].includes(n.kind)
    return {
      ...n,
      depth,
      codeCard,
      frameKey: level?.key,
      parentScope: level?.current ? undefined : (level?.key ?? '@context'),
      w: codeCard ? (n.kind === 'component' ? 236 : 208) : w,
      h: codeCard
        ? n.kind === 'component'
          ? 126
          : 88
        : ['database', 'table', 'area'].includes(n.kind)
          ? h + 18
          : h,
    }
  }
  function branch(layer, depth) {
    const { key } = layer
    const ids = new Set(layer.nodes.map((n) => n.id))
    const topology = layer.topology || links
    const port = boundary(ids, topology)
    if (view.systemId && !depth) port.starts = [{ id: key }]
    const { chosen, hub } = overview(layer.nodes, port, depth, topology, external, stores, through)
    if (view.systemId && layer.level === 'C3') {
      for (const id of ids) chosen.add(id)
    }
    if (depth === 1 && !resource(layer)) {
      // После раскрытия базы сохраняем хотя бы одного клиента для каждой области.
      const clients = links.filter((e) => ids.has(e.from) && e.to.startsWith('area:'))
      for (const rows of Map.groupBy(clients, (e) => e.to).values())
        if (!rows.some((e) => chosen.has(e.from))) chosen.add(ranked(rows, 'from')[0].id)
    }
    const opened = (byParent.get(key) || []).map((child) => branch(child, depth + 1))
    // Рамка занимает место своей карточки в той же колонке и том же порядке.
    const byId = new Map(opened.map((n) => [n.id, n]))
    const items = layer.nodes
      .filter((n) => chosen.has(n.id) || byId.has(n.id))
      .map((n) => byId.get(n.id) || leaf(n, layer, depth))
    for (const child of opened) {
      const attachment = [...child.members].find((id) => attachments.has(id))
      if (attachment) attachments.set(child.id, attachments.get(attachment))
      if (!ids.has(child.id)) items.push(child)
      for (const id of child.members) ids.add(id)
    }
    const full = layer.current ? all : view.fullScopes?.includes(key)
    const rest = layer.nodes.filter(
      (n) => !chosen.has(n.id) && !byId.has(n.id) && (full || revealed.has(n.id)),
    )
    const title = layer.kind === 'database' ? layer.name.split(' · ')[0] : layer.name
    const shortHeader = tiny ? 76 : 70
    const compactSystem = tiny && view.systemId && clientSystem(layer)
    const header = compactSystem || (!plannedComponents && title.length > 17) ? 92 : shortHeader
    const entryLane = plannedComponents && layer.level === 'C3' ? 24 : 0
    const bodyTop = header + entryLane
    const grouped = layer.nodes.some((n) => n.kind === 'area')
    const catalog = ['database', 'area', 'cache'].includes(layer.kind)
    const connection = catalog && layer.nodes[0]?.body
    const catalogItems = catalog ? items.concat(rest.map((n) => leaf(n, layer, depth))) : []
    const anchor = referenceTable(catalogItems, links)
    const gutter = anchor ? anchor.w + gap : 0
    const peers = catalogItems.filter((n) => n !== anchor)
    const rows = catalogRows(peers, gap, anchor ? 1 : 0)
    const stackResources = plannedComponents && !depth && opened.length
    const compare = plannedComponents && depth === 1 && !tiny && items.length >= 7
    let columns = []
    if (stackResources) columns = [items]
    else if (compare) columns = componentColumns(items, port)
    else if (!catalog) columns = columnsFor(items, port, depth, topology, hub, attachments)
    if (catalog) rest.length = 0
    const height = (col) => col.reduce((sum, n) => sum + n.h + dy, 0) - dy
    const widths = columns.map((col) => Math.max(...col.map((n) => n.w)))
    const innerHeight = Math.max(0, ...columns.map(height))
    const contentWidth = widths.reduce((sum, v) => sum + v + gap, -gap)
    const titleWidth = Math.min(compactSystem ? 264 : 440, layer.name.length * 11 + 160)
    const innerWidth = Math.max(
      w,
      contentWidth,
      ...rows.map((r) => r.width + gutter),
      (catalog ? 338 : titleWidth) - 2 * pad,
      (!catalog && rest.length) ||
        (items[0]?.kind === 'method' && layer.nodes.length > items.length)
        ? 2 * w + gap
        : 0,
    )
    const children = []
    let x = pad
    for (const [j, col] of columns.entries()) {
      let y = bodyTop + (innerHeight - height(col)) / 2
      if (!depth && columns.length < 4 && col.every(resource))
        y = header + innerHeight - height(col)
      if (columns.length === 1) x += (innerWidth - contentWidth) / 2
      if (j && j === columns.length - 1) x = pad + innerWidth - widths[j]
      for (const n of col) {
        n.x = x + (widths[j] - n.w) / 2
        n.y = y
        y += n.h + dy
        children.push(n)
      }
      x += widths[j] + gap
    }
    let bottom = bodyTop + innerHeight
    const gridWidth = Math.max(0, ...rows.filter((r) => !r.header).map((r) => r.width))
    for (const { row, width, header: inset } of rows) {
      const rowWidth = inset || row[0].body ? width : gridWidth
      let left = pad + (innerWidth + gutter - rowWidth) / 2
      const top = bottom + (children.length ? dy : 34)
      for (const n of row) {
        n.x = left
        n.y = top + inset - (n.header || 0)
        children.push(n)
        left += n.w + gap
        bottom = Math.max(bottom, n.y + n.h)
      }
    }
    if (anchor) {
      anchor.x = pad
      anchor.y = (header + 34 + bottom - anchor.h) / 2
      children.push(anchor)
    }
    const extraNodes = rest.map((n) => leaf(n, layer, depth))
    const cellWidth = Math.max(w, ...extraNodes.map((n) => n.w))
    const cellHeight = Math.max(h, ...extraNodes.map((n) => n.h))
    const cols = Math.max(1, Math.floor((innerWidth + gap) / (cellWidth + gap)))
    extraNodes.forEach((n, j) =>
      children.push({
        ...n,
        overflow: !!full && !revealed.has(n.id),
        x: pad + (cols === 1 ? (innerWidth - n.w) / 2 : (j % cols) * (cellWidth + gap)),
        y: bottom + dy + Math.floor(j / cols) * (cellHeight + dy),
      }),
    )
    const extra = Math.ceil(rest.length / cols) * (cellHeight + dy)
    return {
      id: layer.id,
      frame: true,
      key,
      scope: layer.scope,
      name: layer.name.replace(/^(frontend|backend) · /, ''),
      level: layer.level,
      depth,
      actor: port.inputs.some((l) => l.type === 'ENTRY') || opened.some((f) => f.actor),
      children,
      w: innerWidth + 2 * pad,
      h: bottom + pad + extra,
      header,
      current: layer.current,
      kind: layer.kind,
      catalog,
      grouped,
      total: layer.nodes.length - Number(!!connection),
      shown: children.length - Number(!!connection),
      members: ids,
      ...boundary(ids, links),
    }
  }
  function place(item, x, y, sectionPath) {
    if (!item.frame) {
      nodes.push({ ...item, x, y, sectionPath })
      return
    }
    const { children, members, ...frame } = item
    frames.push({ ...frame, x, y, width: item.w, height: item.h })
    // Принадлежность задают открытые разделы, даже если все вызовы приходят извне.
    const path = sectionPath ? sectionPath + ' › ' + item.name : item.name
    for (const child of children) place(child, x + child.x, y + child.y, path)
  }
  const systems = roots.map((root) => branch(root, 0))
  const [system] = systems
  const outside = (n) => ({ ...leaf(n, null, -1), ...contextCard })
  if (view.systemId) {
    const stackSystems = tiny || plannedComponents
    placeSystems(systems, [...people, ...external].map(outside), stackSystems, place)
  } else place(system, 0, 0)
  const ids = new Map(nodes.map((n) => [n.id, n]))
  // Если в колонке одно хранилище под раскрытой рамкой, ставим его
  // под реальным клиентом, чтобы соединить их короткой вертикалью.
  for (const n of nodes.filter((n) => n.depth === 0 && (resource(n) || n.kind === 'native'))) {
    const source = ids.get(links.find((l) => l.to === n.id && ids.has(l.from))?.from)
    const frame = source && frames.find((f) => f.depth === 1 && f.x < n.x && f.x + f.w > n.x + n.w)
    if (frame && source.x >= frame.x && source.x + source.w <= frame.x + frame.w) n.x = source.x
  }
  if (!view.systemId) {
    const target = ids.get(links.find((e) => e.type === 'ENTRY')?.to)
    const entryY = target ? target.y + target.h / 2 : system.h / 2
    const step = contextCard.h + dy
    const peopleTop = entryY - contextCard.h / 2 - ((people.length - 1) * step) / 2
    people.forEach((p, i) => place(outside(p), -contextCard.w - gap, peopleTop + i * step))
    const source = ids.get(
      links.find((l) => external.some((n) => n.id === l.to) && ids.has(l.from))?.from,
    )
    const center = levels.length === 1 || !source ? entryY : source.y + source.h / 2
    const start = Math.max(0, center - contextCard.h / 2 - ((external.length - 1) * step) / 2)
    external.forEach((n, i) => place(outside(n), system.w + gap, start + i * step))
    if (tiny && frames.length === 1) stackClients(frames[0], nodes, links)
  }
  for (const n of nodes) ids.set(n.id, n)
  const live = new Set(nodes.filter((n) => !n.overflow).map((n) => n.id))
  for (const frame of frames) {
    ids.set(frame.id, frame)
    live.add(frame.id)
  }
  const shown = links.filter(
    (l) =>
      (live.has(l.from) && live.has(l.to)) ||
      (l.type === 'PAGE' && ids.has(l.from) && ids.has(l.to)) ||
      (selection &&
        (l.from === selection || l.to === selection) &&
        ids.has(l.from) &&
        ids.has(l.to)),
  )
  // Выбор конкретной связи не раскрывает заодно прочие импорты её источника.
  const visible = visibleConnections(
    shown,
    ids,
    view.highlight ? '' : selection,
    view.highlight,
    through,
  )
  const linked = new Set(visible.flatMap((l) => [l.from, l.to]))
  const degree = new Map()
  for (const l of links) for (const id of [l.from, l.to]) degree.set(id, (degree.get(id) || 0) + 1)
  for (const n of nodes) {
    if (n.depth >= 0 && !linked.has(n.id) && !n.planned && !['table', 'area'].includes(n.kind)) {
      n.connectionHint = degree.has(n.id) ? 'Связи · ' + degree.get(n.id) : 'Связи не найдены'
    }
  }
  return { nodes, links: visible, connections: links, frames, compact: true, narrow }
}

// При открытии файла оставляем в кадре оба конца его выделенных связей.
// Если места мало, сохраняем читаемый масштаб выбранного блока.
export function focusViewport({ nodes, allEdges, activeFrame }, host, selection) {
  const focus = neighborhood({ nodes, edges: allEdges }, selection)
  if (!focus || focus.roles.size < 2) return
  const boxes = nodes.filter((n) => focus.roles.has(n.id))
  if (activeFrame.kind === 'file') boxes.push(activeFrame)
  const left = Math.min(...boxes.map((n) => n.x))
  const top = Math.min(...boxes.map((n) => n.y))
  const right = Math.max(...boxes.map((n) => n.x + n.w))
  const bottom = Math.max(...boxes.map((n) => n.y + n.h))
  const { clientWidth: width, clientHeight: height } = host
  const spanX = right - left
  const spanY = bottom - top
  // На границе двух режимов сначала уменьшаем поля вокруг схемы.
  const zoom = Math.max(0.6, Math.min(1, (width - 32) / spanX, (height - 160) / spanY))
  if (spanX * zoom > width - 10 || spanY * zoom > height - 144) return
  return {
    x: (width - (left + right) * zoom) / 2,
    y: (height - (top + bottom) * zoom) / 2 - 24,
    zoom,
  }
}

export function restoreViewport(layout, saved, host) {
  if (!saved || layout?.frames?.length !== 1) return saved
  const { clientWidth: width, clientHeight: height } = host
  if (!width || !height) return
  const [frame] = layout.frames
  const { zoom } = saved
  const measured = Number.isFinite(saved.width) && Number.isFinite(saved.height)
  const resized = saved.width !== width || saved.height !== height

  // При смене размера окна удерживаем прежнюю точку в центре холста.
  const x = saved.x + (measured ? (width - saved.width) / 2 : 0)
  const y = saved.y + (measured ? (height - saved.height) / 2 : 0)
  const left = x + frame.x * zoom
  const top = y + frame.y * zoom
  const w = frame.w * zoom
  const h = frame.h * zoom

  // В старых записях нет размера окна. Отличаем съехавший обзор от крупного плана.
  const fits = w <= width && h <= height
  const clipped = left < 0 || top < 0 || left + w > width || top + h > height
  if (resized && fits && clipped) return

  const visible = layout.nodes.some((node) => {
    const cx = x + (node.x + node.w / 2) * zoom
    const cy = y + (node.y + node.h / 2) * zoom
    return cx >= 0 && cx <= width && cy >= 0 && cy <= height
  })
  if (visible) return { x, y, zoom }
}

export function catalogViewport(frame, host, selected, anchor) {
  const { clientWidth: width, clientHeight: height } = host
  if (!width || !height) return
  const side = height < 460 ? 10 : 12
  const top = height < 460 ? 6 : 12
  const availableWidth = width - 2 * side
  const availableHeight = height - top - (height < 460 ? 54 : 66)
  const fit = Math.min(availableWidth / frame.w, availableHeight / frame.h)
  const minimum = anchor || height < 460 ? 0.6 : 0.78
  const automatic = Math.max(minimum, Math.min(anchor?.zoom ?? 1.08, fit))
  let zoom = anchor?.manual ? anchor.zoom : automatic
  // На узком экране ограничиваем приближение, пока рамка помещается вокруг карточки.
  if (!anchor?.manual && anchor?.x != null && anchor.zoom < zoom) {
    const centeredWidth = 2 * (Math.min(anchor.x, width - anchor.x) - side)
    zoom = Math.max(0.54, anchor.zoom, Math.min(zoom, centeredWidth / frame.w))
  }

  // Сдвигаем рамку только по той оси, по которой она выходит за край.
  function offset(axis, size, margin, space) {
    const center = anchor?.[axis] ?? margin + space / 2
    const span = frame[size] * zoom
    if (span > space) {
      const target = selected ? selected[axis] - frame[axis] + selected[size] / 2 : 0
      // Не прокручиваем дальше последней строки или колонки таблиц.
      const shift = Math.min(span - space, Math.max(0, target * zoom - space / 2))
      return margin - frame[axis] * zoom - shift
    }
    const start = center - span / 2
    const lastStart = margin + space - span
    return Math.max(margin, Math.min(start, lastStart)) - frame[axis] * zoom
  }
  return {
    x: offset('x', 'w', side, availableWidth),
    y: offset('y', 'h', top, availableHeight),
    zoom,
  }
}

// При замене карточки рамкой и обратно удерживаем центр в экранных координатах.
// Для рамки больше окна оставляем видимыми заголовок и начало первой колонки.
export function branchViewport(previous, next, viewport, host, auto = false, selection) {
  if (!previous?.frames || !next?.frames || !host?.clientWidth || !host.clientHeight) return
  // При сравнении вписываем все системы, пока пользователь сам не поменял масштаб.
  if (auto && next.frames.filter((frame) => frame.depth === 0).length > 1) return
  let after = next.activeFrame
  let before = previous.nodes.find((n) => n.id === after?.id)
  if (after?.catalog && previous.activeFrame?.id === after.id) {
    before = previous.activeFrame
  }
  if (!before) {
    before = previous.frames.find((f) => next.nodes.some((n) => n.id === f.id))
    if (!before) return
    after = next.nodes.find((n) => n.id === before.id)
  }
  let px = viewport.x + (before.x + before.w / 2) * viewport.zoom
  const py = viewport.y + (before.y + before.h / 2) * viewport.zoom
  const visibleX = px >= 0 && px <= host.clientWidth
  const visibleY = py >= 0 && py <= host.clientHeight
  if (after.catalog) {
    const selected = next.nodes.find((n) => n.id === selection && n.frameKey === after.key)
    const touchesCanvas =
      px + (before.w * viewport.zoom) / 2 > 0 &&
      px - (before.w * viewport.zoom) / 2 < host.clientWidth &&
      py + (before.h * viewport.zoom) / 2 > 0 &&
      py - (before.h * viewport.zoom) / 2 < host.clientHeight
    return catalogViewport(after, host, selected, {
      x: touchesCanvas ? px : undefined,
      y: touchesCanvas ? py : undefined,
      zoom: viewport.zoom,
      manual: !auto,
    })
  }
  if (!visibleX || !visibleY) return
  // В автоматическом обзоре оставляем место пользователю и внешним сервисам.
  // После ручного масштаба или панорамирования масштаб принадлежит пользователю.
  let zoom = viewport.zoom
  if (auto && after.frame) {
    const outside = next.nodes.filter((n) => n.depth < 0)
    const left = Math.min(0, ...outside.map((n) => n.x))
    const right = Math.max(next.frames[0].w, ...outside.map((n) => n.x + n.w))
    const center = after.x + after.w / 2
    const fit = Math.min(
      (px - 12) / (center - left),
      (host.clientWidth - px - 12) / (right - center),
    )
    const overviewZoom = (host.clientWidth - 24) / (right - left)
    if (fit >= 0.45) zoom = Math.min(zoom, fit)
    else if (overviewZoom >= 0.42 && fit >= 0.36) {
      zoom = Math.min(zoom, overviewZoom)
      px = Math.max(
        12 + (center - left) * zoom,
        Math.min(px, host.clientWidth - 12 - (right - center) * zoom),
      )
    }
  }
  const offset = (center, origin, size, min, max) =>
    Math.max(min, Math.min(center - (size * zoom) / 2, max - size * zoom)) - origin * zoom
  return {
    x: offset(px, after.x, after.w, 12, host.clientWidth - 12),
    y: offset(py, after.y, after.h, 60, host.clientHeight - 66),
    zoom,
  }
}

// Между двумя блоками рисуется одна линия. У плотных ветвей сохраняются
// входы, выход к каждому хранилищу и ближайшие внутренние связи.
function visibleConnections(shown, ids, selection, highlight, through) {
  const pairs = Map.groupBy(shown, (e) => JSON.stringify([e.from, e.to].sort()))
  const edges = Array.from(pairs.values(), (rows) => {
    const a = ids.get(rows[0].from),
      b = ids.get(rows[0].to)
    return { rows, a, b, score: weight(rows), channel: rows.some(operation) }
  }).sort((a, b) => b.score - a.score)
  const keep = new Set(),
    connected = new Set()
  function show(e) {
    keep.add(e)
    connected.add(e.a.id)
    connected.add(e.b.id)
  }
  const exits = new Set()
  const routers = new Set(shown.filter((l) => l.type === 'PAGE').map((l) => l.from))
  const clients = new Set(shown.filter((l) => l.type === 'HTTP_REQUEST').map((l) => l.from))
  for (const e of edges) {
    if (e.rows.some((l) => l.type === 'ACCESSES') && e.b.tableCount && !e.a.overflow) {
      show(e)
      exits.add(e.b.id)
    }
  }
  for (const e of edges) {
    const { a, b, rows, channel } = e
    if (
      a.depth < 0 ||
      b.depth < 0 ||
      (a.depth === 0 && b.depth === 0) ||
      rows.some((l) => l.type === 'FOREIGN_KEY') ||
      rows.some((l) => l.planned || l.type === 'PAGE' || (highlight && highlight === l.id))
    )
      show(e)
    else if (a.overflow || b.overflow) continue
    else if (
      rows.some((l) => l.type === 'CALLS' && through.has(l.to)) ||
      rows.some((l) => routers.has(l.to) && ids.get(l.from).entry) ||
      rows.some(
        (l) =>
          l.type === 'CALLS' &&
          ids.get(l.from).page &&
          !clients.has(l.from) &&
          clients.has(l.to) &&
          !routers.has(l.to) &&
          ids.get(l.to).kind === 'component',
      )
    )
      show(e)
    else if (channel) {
      if (b.kind === 'table' || b.kind === 'area') {
        if (!connected.has(b.id)) show(e)
        continue
      }
      if (resource(b) && exits.has(b.id)) continue
      if (resource(b)) exits.add(b.id)
      if (
        !resource(b) &&
        a.role !== 'proxy' &&
        a.x + a.w + 180 < b.x &&
        b.id !== selection &&
        edges.some(
          (other) =>
            other.channel &&
            other.a === a &&
            other.b.frameKey === b.frameKey &&
            other.b.kind === b.kind &&
            other.b.x < b.x,
        )
      )
        continue
      show(e)
    }
  }
  // Ближайший реальный вызов из каждой колонки. Не разворачиваем
  // повторно все зависимости соседних компонентов и файлов.
  const local = edges.filter(
    (e) => !e.channel && !e.a.overflow && !e.b.overflow && e.a.frameKey === e.b.frameKey,
  )
  const across = local.filter(
    (e) => e.a.x !== e.b.x && !routers.has(e.a.id) && !routers.has(e.b.id),
  )
  for (const side of ['left', 'right']) {
    const groups = Map.groupBy(across, (e) =>
      e.a.x < e.b.x === (side === 'left') ? e.a.id : e.b.id,
    )
    for (const group of groups.values()) {
      if (!group.some((e) => keep.has(e))) show(group[0])
    }
  }
  for (const e of local) if (!connected.has(e.a.id) || !connected.has(e.b.id)) show(e)
  const between = edges.filter(
    (e) => !e.channel && !e.a.overflow && !e.b.overflow && e.a.frameKey !== e.b.frameKey,
  )
  for (const e of between) if (!connected.has(e.a.id) || !connected.has(e.b.id)) show(e)
  for (const group of Map.groupBy(
    between,
    (e) => (e.a.depth > e.b.depth ? e.a : e.b).frameKey,
  ).values()) {
    const child = group[0].a.depth > group[0].b.depth ? group[0].a : group[0].b
    if (
      group.some((e) => keep.has(e)) ||
      edges.some((e) => e.channel && keep.has(e) && e.b.frameKey === child.frameKey)
    )
      continue
    show(group.find((e) => Math.abs(e.a.depth - e.b.depth) === 1) || group[0])
  }
  if (selection)
    for (const edge of edges
      .filter((e) => e.a.id === selection || e.b.id === selection)
      .slice(0, 8))
      show(edge)
  const visible = new Set([...keep].flatMap((e) => e.rows))
  return shown.filter((l) => visible.has(l))
}
