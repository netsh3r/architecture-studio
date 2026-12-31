import { contextLayout, nestedLayout } from './nested.mjs'
import { arrange, edgeKey } from '../shared/graph.mjs'

// Два независимых канала для навигации и предпросмотра. Отмена действует и после разбора JSON.
export function latestRequest() {
  let active
  function cancel() {
    active?.abort()
    active = undefined
  }
  async function start(task, apply, fail, finish) {
    cancel()
    const controller = new AbortController()
    active = controller
    try {
      const response = await task(controller.signal)
      if (controller === active) apply(response)
    } catch (error) {
      if (controller === active) fail(error.message)
    } finally {
      if (controller === active) {
        active = undefined
        finish?.()
      }
    }
  }
  return { start, cancel }
}

export function collapsedView(view, frame, selection) {
  const closed = new Set([frame.key])
  for (const level of view.canvas.levels) {
    if (closed.has(level.scope)) closed.add(level.key)
  }
  const remaining = view.canvas.levels.filter((level) => !closed.has(level.key))
  const expanded = remaining.map((level) => level.id)
  if (!closed.has(view.scope)) {
    return { scope: view.scope, selection, expanded }
  }

  // Возвращаемся на C1 только после закрытия последней самостоятельной системы.
  const closingSystem = view.systemId && frame.scope === '@context'
  if (closingSystem && remaining.length) {
    return { scope: remaining.at(-1).key, selection: '', expanded }
  }
  return { scope: frame.scope, selection: view.systemId || frame.id, expanded }
}

export function writingTarget(view, row) {
  if (!row || !row.scope || row.kind === 'deleted' || view.liveVersion !== row.version) return
  return row.added || row.kind === 'focus'
    ? { scope: row.scope, selection: row.selection || '' }
    : { scope: 'file:' + row.file, selection: '' }
}

export const shortName = (name) => name.replace(/^(frontend|backend) · /, '')

// При проекции на общий уровень несколько файлов оказываются в одной паре.
// Все исходные ссылки и основания остаются в раскрываемой записи.
export function groupConnections(rows) {
  const groups = Map.groupBy(rows, (e) =>
    JSON.stringify([e.from, e.to, e.type, e.action, e.planned, e.inferred, e.delta]),
  )
  return Array.from(groups.values(), (items) => ({
    ...items[0],
    ids: items.map((e) => e.id),
    count: items.reduce((sum, e) => sum + e.count, 0),
    refs: items.flatMap((e) => e.refs),
  }))
}

export function scopeTitle(view) {
  if (view.levelTitle) return view.levelTitle
  if (view.nodes[0]?.body) return 'Файл'
  if (view.className) return 'Методы класса'
  if (view.methods)
    return view.nodes.some((n) => n.kind === 'class') ? 'Классы и функции файла' : 'Функции файла'
  return { C1: 'Контекст', C2: 'Приложения и сервисы', C3: 'Компоненты', C4: 'Файлы компонента' }[
    view.level
  ]
}

export function neighborhood(view, selection) {
  const index = new Map(view.nodes.map((n) => [n.id, n]))
  const weights = new Map()
  for (const link of view.links) {
    for (const id of [link.from, link.to]) {
      if (index.has(id)) weights.set(id, (weights.get(id) || 0) + link.count)
    }
  }
  const separate = view.nodes.some((n) => n.contextSystem)
  const actor = separate && view.nodes.find((n) => n.kind === 'person')
  const current =
    index.get(selection) ||
    actor ||
    view.nodes.find((n) => n.kind === 'system') ||
    view.nodes.reduce(
      (best, n) => (!best || (weights.get(n.id) || 0) > (weights.get(best.id) || 0) ? n : best),
      null,
    )
  const includeBoundary = view.level === 'C2' || (view.systemId && view.level === 'C3')
  const plannedEntries = (view.canvas?.links || []).filter(
    (e) => includeBoundary && e.planned && index.has(e.from) !== index.has(e.to),
  )
  const refined = new Set(view.canvas?.refined)
  const internal = view.links.filter((link) => !refined.has(link.id))
  const links = [...internal, ...plannedEntries].filter(
    (e) => e.from === current?.id || e.to === current?.id,
  )
  function peers(direction) {
    const rows = Map.groupBy(
      links.filter((e) => e[direction] !== current?.id),
      (e) => e[direction],
    )
    return Array.from(rows, ([id, edges]) => ({
      id,
      node: index.get(id),
      name: edges[0][direction + 'Name'],
      edge: edges[0],
      total: edges.reduce((sum, e) => sum + e.count, 0),
    }))
  }
  return { current, links, inputs: peers('from'), outputs: peers('to'), weights }
}

// Небольшой граф помещается целиком. Для циклов и длинных переходов остаётся вид соседей.
export function overview(view) {
  if (view.nodes.length > 10 || !view.links.length) return null
  const nodes = new Map(view.nodes.map((n) => [n.id, { ...n, rows: [], incoming: 0, depth: 0 }]))
  for (const edge of view.links) {
    const from = nodes.get(edge.from),
      to = nodes.get(edge.to)
    if (!from || !to) return null
    const existing = from.rows.find((row) => row.to === to)
    if (existing) existing.count += edge.count
    else {
      from.rows.push({ to, count: edge.count })
      to.incoming++
    }
  }
  const queue = [...nodes.values()].filter((n) => !n.incoming)
  for (const n of queue)
    for (const row of n.rows) {
      row.to.depth = Math.max(row.to.depth, n.depth + 1)
      if (!--row.to.incoming) queue.push(row.to)
    }
  if (queue.length !== nodes.size) return null
  const columns = Array.from(Map.groupBy(queue, (n) => n.depth).values())
  if (columns.length > 4 || columns.some((col) => col.length > 4)) return null
  for (const col of columns)
    col.forEach((n, i) => {
      n.y = (i - (col.length - 1) / 2) * 144
    })
  if (queue.some((n) => n.rows.some((row) => row.to.depth !== n.depth + 1))) return null
  return columns
}

export const relationName = (e) =>
  ({
    ENTRY: 'Вход',
    CALLS: 'Вызов',
    IMPORTS: 'Импорт',
    PAGE: 'Страница',
    HTTP_REQUEST: 'HTTP',
    STARTS: 'Запуск',
    READS: 'Чтение',
    WRITES: 'Запись',
    SOCKET: 'Сокет',
    PUBLISHES: 'Публикация',
    CONSUMES: 'Получение',
  })[e.type] || e.action

function caption(node) {
  if (node.contextSystem) return 'Система · C2'
  if (node.planned) return node.caption || 'В плане'
  if (node.kind === 'class') return (node.tech || 'Класс') + ' · ' + node.methods
  if (node.kind === 'system') return 'Открыть C2'
  if (node.kind === 'person') return node.inferred ? 'Возможная роль' : 'Роль из модели'
  if (node.tableCount) return 'Сущностей · ' + node.tableCount
  if (node.deviceLocal) return 'На устройстве'
  if (node.kind === 'external') return 'Внешний сервис'
  if (node.kind === 'method') return node.testOnly ? 'Тест' : node.tech
  if (node.kind === 'file') return node.methods ? 'Методов · ' + node.methods : node.tech
  if (node.kind === 'component') return 'Файлов · ' + node.files
  if (node.kind === 'database') return node.body ? node.tech : 'База данных'
  if (node.kind === 'table') return 'Полей · ' + node.columns.length
  if (node.kind === 'cache') return 'Хранилище'
  if (node.languages?.includes('Vue')) return 'Vue'
  return node.tech?.split(' · ')[0] || 'Связи с кодом'
}

function diagramNode(n, analysis) {
  const name = shortName(n.name)
  const short = n.kind === 'file' ? name.split('/').slice(-2).join('/') : name
  const block = analysis?.blocks.find((b) => b.id === n.id)
  return {
    ...n,
    name: block && n.kind === 'component' && !n.sourceName ? block.name : short,
    original: n.name,
    tech: caption(n),
    purpose: n.description || block?.purpose,
  }
}

// Один маршрут между парой блоков. Доказательства разных операций доступны по клику на стрелку.
function routes(links, analysis) {
  const order = new Map(analysis?.relations.map((r, i) => [r.id, i]))
  const pairs = Map.groupBy(links, (e) => JSON.stringify([e.from, e.to]))
  return Array.from(pairs.values(), (items) => {
    const first = items[0]
    const actions = new Set(items.map(relationName))
    const label = actions.has('Чтение') && actions.has('Запись') ? 'SQL' : relationName(first)
    return {
      source: first.from,
      target: first.to,
      label: label === 'IndexedDB' ? 'Данные' : label,
      items,
      delta: items.every((e) => e.delta === 'removed')
        ? 'removed'
        : items.every((e) => e.delta === 'added')
          ? 'added'
          : items.some((e) => e.delta)
            ? 'changed'
            : undefined,
      estimated: !!first.inferred || !!first.planned,
      priority: Math.min(...items.map((item) => order.get(item.id) ?? Infinity)),
      ariaLabel: first.fromName + ' → ' + first.toName + ' · ' + [...actions].join(', '),
    }
  }).sort((a, b) => a.priority - b.priority)
}

const overviewLimit = 14

function placement(nodes, edges, hub) {
  if (hub) {
    const positions = new Map([[hub, { x: 308, y: 0 }]])
    const sides = Map.groupBy(
      nodes.filter((n) => n.id !== hub),
      (n) => n.side,
    )
    for (const [side, list] of sides) {
      list.forEach((n, i) =>
        positions.set(n.id, { x: side === 'in' ? 0 : 616, y: (i - (list.length - 1) / 2) * 152 }),
      )
    }
    // Встречные вызовы идут по одной линии. В деталях сохраняются оба направления.
    const pairs = Map.groupBy(edges, (e) => (e.source === hub ? e.target : e.source))
    const merged = Array.from(pairs.values(), ([first, back]) =>
      back
        ? {
            ...first,
            both: true,
            items: [...first.items, ...back.items],
            ariaLabel: first.ariaLabel + ' · ' + back.ariaLabel,
          }
        : first,
    )
    merged.sort((a, b) => Number(a.source === hub) - Number(b.source === hub))
    return {
      nodes: nodes.map((n) => ({ ...n, ...positions.get(n.id) })),
      edges: merged,
      compact: true,
      hub,
    }
  }
  if (nodes.length > 9 || edges.length > overviewLimit) {
    const size = Math.ceil(Math.sqrt(nodes.length))
    return {
      nodes: nodes.map((n, i) => ({ ...n, x: (i % size) * 316, y: Math.floor(i / size) * 156 })),
      edges,
    }
  }
  const columns = overview({
    nodes,
    links: edges.map((e) => ({ from: e.source, to: e.target, count: 1 })),
  })
  if (!columns) return arrange({ nodes, edges })
  const locations = new Map()
  columns.forEach((list, i) => {
    const slots = list.map((n) => n.y).sort((a, b) => Math.abs(a) - Math.abs(b))
    list
      .sort((a, b) => b.rows.length - a.rows.length)
      .forEach((n, j) => locations.set(n.id, { x: i * 308, y: slots[j] }))
  })
  return { nodes: nodes.map((n) => ({ ...n, ...locations.get(n.id) })), edges, compact: true }
}

export function layoutStage(nodes, links) {
  const blocks = nodes.map((node) => diagramNode(node))
  // Сервер уже выбрал соседей этапа. Повторный отбор скрыл бы часть связей.
  const layout = placement(blocks, routes(links))
  const columns = Map.groupBy(layout.nodes, (node) => node.x)
  const peers = [...columns.values()].sort((a, b) => b.length - a.length)[0]
  const horizontal = peers?.length >= 4
  const spacing = horizontal ? 128 : 164
  if (peers?.length > 1) {
    const rows = peers.map((node) => node.y).sort((a, b) => a - b)
    const gaps = rows.slice(1).map((y, index) => y - rows[index])
    const scale = spacing / Math.min(...gaps)
    for (const node of layout.nodes) node.y *= scale
  }
  return { ...layout, horizontal }
}

function neighborsView(graph, localOnly = false) {
  const { current, inputs, outputs } = graph
  const source = new Map([[current.id, current]])
  for (const list of [inputs, outputs]) {
    const peers = localOnly ? list.filter((row) => row.node) : list
    for (const row of peers.slice(0, 3)) {
      if (source.has(row.id)) continue
      const edge = row.edge
      const incoming = edge.from === row.id
      const ref = edge.refs[0] || {}
      const other = row.node || {
        id: row.id,
        name: row.name,
        kind: 'part',
        tech: 'Вне блока',
        outside: true,
        source:
          edge.delta === 'removed'
            ? undefined
            : incoming
              ? ref.source
              : ref.target || ref.via || ref.source,
      }
      source.set(row.id, { ...other, side: incoming ? 'in' : 'out' })
    }
  }
  const links = graph.links.filter((e) => source.has(e.from) && source.has(e.to))
  return { nodes: [...source.values()], links }
}

// Центр 3 × 3 занят выбранным блоком и его соседями. Заполняем внешние ряды
// от центра, чтобы при добавлении файлов не пересчитывать всю сетку.
function* outerSlots() {
  for (let radius = 2; ; radius++) {
    for (let i = -radius; i < radius; i++) {
      yield [i, -radius]
      yield [radius, i]
      yield [-i, radius]
      yield [-radius, -i]
    }
  }
}

function includeLevel(view, model) {
  const center = new Set(model.nodes.map((n) => n.id))
  const slots = outerSlots()
  for (const n of view.nodes) {
    if (center.has(n.id)) continue
    const [col, row] = slots.next().value
    model.nodes.push({ ...diagramNode(n, view.analysis), x: (col + 1) * 308, y: row * 152 })
  }
}

// Порядок раскрытия не изменяет ни состав уже открытых блоков, ни их координаты.
// Продолжаем известную цепочку. Несвязанные части добавляются без вымышленных стрелок.
function buildSteps(model) {
  const layer = model.activeFrame
  const retained = new Set(
    layer && (layer.depth > 0 || model.frames.length > 1)
      ? model.nodes.filter((n) => n.frameKey !== layer.key).map((n) => n.id)
      : [],
  )
  const remaining = new Set(model.nodes.filter((n) => !retained.has(n.id)).map((n) => n.id))
  const steps = []
  const edges = new Set(
    model.edges.filter((e) => remaining.has(e.source) || remaining.has(e.target)),
  )
  function add(ids) {
    const added = ids.filter((id) => remaining.delete(id))
    const lines = []
    for (const edge of edges) {
      if (remaining.has(edge.source) || remaining.has(edge.target)) continue
      lines.push(edgeKey(edge))
      edges.delete(edge)
    }
    steps.push({ added, lines })
  }
  while (remaining.size && edges.size) {
    const edge =
      [...edges].find((e) => !remaining.has(e.source)) ||
      [...edges].find((e) => !remaining.has(e.target)) ||
      edges.values().next().value
    add([edge.source, edge.target])
  }
  const rest = [...remaining]
  const batch = Math.max(1, Math.ceil(rest.length / 5))
  for (let i = 0; i < rest.length; i += batch) add(rest.slice(i, i + batch))
  if (retained.size) {
    if (!steps.length) add([])
    steps[0].added.unshift(...retained)
  }
  return steps
}

function compactRoutes(links, analysis) {
  const directed = routes(links, analysis)
  const pairs = Map.groupBy(directed, (e) => JSON.stringify([e.source, e.target].sort()))
  return Array.from(pairs.values(), ([first, back]) =>
    back
      ? {
          ...first,
          both: true,
          items: [...first.items, ...back.items],
          ariaLabel: first.ariaLabel + ' · ' + back.ariaLabel,
        }
      : first,
  )
}

// Обзор оставляет только часть вызовов. В полном режиме нужны все пары видимых узлов.
function completeRoutes(nested, edges, analysis) {
  if (nested.frames.length < 2) return edges
  const included = new Set(nested.links)
  const ids = new Set(nested.nodes.map((n) => n.id))
  const extra = nested.connections.filter(
    (l) => !included.has(l) && ids.has(l.from) && ids.has(l.to),
  )
  return extra.length ? [...edges, ...compactRoutes(extra, analysis)] : edges
}

export function buildSequence(view, selection = '', all = false, narrow = false) {
  const graph = neighborhood(view, selection)
  const local = new Set(view.nodes.map((n) => n.id))
  const internal = view.links.filter((e) => local.has(e.from) && local.has(e.to))
  // На C1 видны все внешние системы. Сокращённое окружение отдельного блока
  // обрезало границу системы до трёх входов и выходов.
  const context = view.level === 'C1' && !!view.outline
  const dense = !context && (view.nodes.length > 9 || internal.length > overviewLimit)
  const focused =
    !all &&
    graph.current &&
    (dense ||
      (view.level === 'C4' && view.methods && graph.links.length > 0 && !internal.length) ||
      (!internal.length && view.links.length && view.level === 'C4'))
  const expanded = !context && all && view.nodes.length > 12
  const around = focused || expanded
  if (view.canvas) {
    const nested = nestedLayout(view, internal, selection, all, narrow)
    nested.activeFrame = nested.frames.find((f) => f.current)
    const model = {
      ...nested,
      nodes: nested.nodes.map((n) => diagramNode(n, view.analysis)),
      edges: compactRoutes(nested.links, view.analysis),
    }
    const endpoints = new Map([...model.nodes, ...model.frames].map((n) => [n.id, n]))
    for (const e of model.edges) {
      const a = endpoints.get(e.source)
      const b = endpoints.get(e.target)
      e.caption =
        e.label.length <= 6 &&
        Math.abs(a.x - b.x) > a.w + 65 &&
        (a.depth < 0 || b.depth < 0 || view.level === 'C2')
    }
    model.allEdges = completeRoutes(nested, model.edges, view.analysis)
    model.focusRoutes = model.allEdges.length > overviewLimit
    const steps = expanded
      ? [{ added: model.nodes.map((n) => n.id), lines: model.edges.map(edgeKey) }]
      : buildSteps(model)
    const omitted = model.activeFrame.shown < model.activeFrame.total
    return { model, steps, focused: omitted, graph, expanded }
  }
  const source = around ? neighborsView(graph, expanded) : { nodes: view.nodes, links: internal }
  const edges = routes(source.links, view.analysis)
  const nodes = source.nodes.map((n) => diagramNode(n, view.analysis))
  const model =
    (view.level === 'C1' && !around && contextLayout(view, nodes, edges, narrow)) ||
    placement(nodes, edges, around && graph.current.id)
  if (view.level === 'C1') model.horizontal = true
  if (expanded) includeLevel(view, model)
  const steps = expanded
    ? [{ added: model.nodes.map((n) => n.id), lines: model.edges.map(edgeKey) }]
    : buildSteps(model)
  return { model, steps, focused: !!focused, graph, expanded }
}

// В обзоре раздела раскрытая ветка остаётся одним блоком. Внутренние
// вызовы этой ветки видны при переходе в неё или выборе конкретного узла.
function sectionOwners({ activeFrame: section, frames, nodes }) {
  const children = new Map()
  for (const frame of frames) {
    if (frame.scope === section.key) children.set(frame.key, frame.key)
    else if (children.has(frame.scope)) children.set(frame.key, children.get(frame.scope))
  }
  const owners = new Map()
  for (const n of nodes) {
    if (n.frameKey === section.key || (section.depth === 0 && n.depth < 0)) owners.set(n.id, n.id)
    else if (children.has(n.frameKey)) owners.set(n.id, children.get(n.frameKey))
  }
  return owners
}

// Отбор связей включается явно при открытии списка объявлений файла.
export function sectionRoutes(edges, layout, { filter = false, focus, audit } = {}) {
  if (!filter || !layout?.activeFrame) return edges
  const selected = focus && layout.nodes.some((n) => n.id === focus)
  if (!selected && layout.frames.length < 2) return edges
  const owners = !selected && sectionOwners(layout)
  const overviewEdges = !selected && new Set(layout.edges)
  return edges.filter((e) => {
    if (e.delta || edgeKey(e) === focus || e.items.some((l) => l.planned)) return true
    const mark = audit?.mark(e)
    if (mark?.issues.length || (audit?.filter && mark && !mark.dim)) return true
    if (selected) return e.source === focus || e.target === focus
    if (!overviewEdges.has(e)) return false
    const from = owners.get(e.source)
    const to = owners.get(e.target)
    if (from === to) return false
    if (from && to) return true
    // Внешние ключи за пределами области раскрываются при выборе таблицы.
    return !e.items.every((l) => l.type === 'FOREIGN_KEY')
  })
}

export function frameAt(plan, position) {
  const ids = new Set(plan.steps.slice(0, position + 1).flatMap((s) => s.added))
  const nodes = plan.model.nodes.filter((n) => ids.has(n.id))
  for (const frame of plan.model.frames || []) ids.add(frame.id)
  const edges = plan.model.edges.filter((e) => ids.has(e.source) && ids.has(e.target))
  const step = plan.steps[position]
  const current = edges.find((e) => step?.lines.includes(edgeKey(e)))
  return { nodes, edges, step, current, frames: plan.model.frames }
}

export function levelSummary(view, plan) {
  if (view.tableIndex)
    return (
      view.analysis?.summary ||
      'Откройте область на схеме или найдите сущность по имени таблицы, класса или поля.'
    )
  if (view.tableCount)
    return view.areaDescription || 'Выберите сущность, чтобы увидеть типы полей и связи.'
  if (plan.expanded)
    return (
      'На холсте весь уровень · ' +
      view.nodes.length +
      ' блоков. Стрелки показывают ближайшие связи внутри уровня для «' +
      plan.graph.current.name +
      '». Выберите другой блок в списке, чтобы увидеть его связи.'
    )
  if (view.design) return view.summary || 'Опишите, что нужно добавить внутрь выбранного блока.'
  if (view.analysis?.summary) return view.analysis.summary
  const { model, graph } = plan
  const system = view.level === 'C1' && model.nodes.find((n) => n.kind === 'system')
  const names = (ids) =>
    new Intl.ListFormat('ru').format(model.nodes.filter((n) => ids.has(n.id)).map((n) => n.name))
  if (view.level === 'C1' && graph.current?.kind === 'person') {
    const destinations = new Set(
      model.edges.filter((e) => e.source === graph.current.id).map((e) => e.target),
    )
    const systems = model.nodes.filter((n) => n.contextSystem && destinations.has(n.id))
    if (systems.length > 1) {
      const list = new Intl.ListFormat('ru').format(systems.map((n) => '«' + n.name + '»'))
      const role = graph.current.name
      return role + ' может пользоваться каждой системой отдельно. Доступны ' + list + '.'
    }
  }
  const plannedLevel = view.level === 'C2' || (view.systemId && view.level === 'C3')
  if (view.planOnly && plannedLevel && model.connections?.length > view.links.length) {
    return `Связей на холсте · ${model.connections.length}. Внутри ${view.level} · ${view.links.length}.`
  }
  if (system) {
    const peers = new Set(model.edges.filter((e) => e.source === system.id).map((e) => e.target))
    if (model.edges.some((e) => e.source === system.id && e.items[0].planned))
      return (
        'Внешние связи «' +
        system.name +
        '» включают планируемые интеграции. Пунктир отмечает предположения и планы.'
      )
    if (view.architect?.summary) {
      const sentences = new Intl.Segmenter('ru', { granularity: 'sentence' })
      const first = [...sentences.segment(view.architect.summary)][0]?.segment.trim()
      if (first) return first
    }
    if (peers.size)
      return '«' + system.name + '» обращается к внешним сервисам ' + names(peers) + '.'
    return view.builder === 'architect'
      ? 'ИИ не подтвердил внешние вызовы по изученным фрагментам кода.'
      : 'Локальный разбор не выявил внешних вызовов. ИИ может проверить их по точкам запуска и коду клиентов.'
  }
  const active = model.activeFrame
  if (active && view.level === 'C3' && active.inputs.length) {
    const clients = active.inputs.filter((l) => l.type === 'HTTP_REQUEST')
    const targets = [...new Set(active.outputs.map((l) => shortName(l.toName).split(' · ')[0]))]
    const source = clients[0]?.fromName
    const count = new Set(clients.filter((l) => l.fromName === source).map((l) => l.to)).size
    const form = new Intl.PluralRules('ru').select(count)
    const noun = { one: 'компонент', few: 'компонента', many: 'компонентов' }[form]
    const ingress = source
      ? shortName(source) + ' отправляет HTTP-запросы в ' + count + ' ' + noun + '.'
      : ''
    const exits = targets.length
      ? 'Компоненты обращаются к ' + new Intl.ListFormat('ru').format(targets.slice(0, 4)) + '.'
      : ''
    if (ingress || exits) return [ingress, exits].filter(Boolean).join(' ')
  }
  if (active && view.level === 'C4') {
    const parent = model.frames.find((section) => section.key === active.scope)
    const owner = (text) => (parent ? text + ' «' + parent.name + '». ' : '')
    if (view.className) {
      const location = owner('Класс объявлен в файле')
      return location + 'Выберите метод, чтобы увидеть его связи и строку кода в режиме «Рядом».'
    }
    if (view.nodes[0]?.body)
      return 'Классы и методы не распознаны. Текст файла доступен в режимах «Рядом» и «Код».'
    if (view.methods) {
      const location = owner('Файл входит в компонент')
      return location + 'Выберите класс или функцию, чтобы увидеть связи на схеме.'
    }
    const location = owner('Компонент входит в раздел')
    return location + 'Откройте файл, чтобы увидеть его классы и функции.'
  }
  if (plan.focused) {
    const { current, inputs, outputs } = graph
    if (current.tech?.includes(' /')) return current.name + ' · ' + current.tech
    if (!inputs.length && !outputs.length)
      return 'У блока «' + current.name + '» не найдено связей на этом уровне.'
    return (
      '«' +
      current.name +
      '» · входящих связей ' +
      inputs.length +
      ', исходящих ' +
      outputs.length +
      '. На холсте показаны ближайшие соседи.'
    )
  }
  const first = model.edges.find(
    (e) => e.items[0]?.type === 'HTTP_REQUEST' && view.links.includes(e.items[0]),
  )
  if (first) {
    const from = model.nodes.find((n) => n.id === first.source)
    const targets = new Set(
      model.edges
        .filter((e) => e.source === first.source && e.label === 'HTTP')
        .map((e) => e.target),
    )
    return '«' + from.name + '» отправляет HTTP-запросы в ' + names(targets) + '.'
  }
  return 'На этом уровне блоков · ' + view.nodes.length + ' · связей · ' + view.links.length
}

export function stepText(view, frame) {
  const { step, current, nodes } = frame
  if (!current) {
    const node = nodes.find((n) => n.id === step?.added[0])
    if (step?.added.length > 1)
      return 'Добавлены блоки без общих связей на этом уровне · ' + step.added.length
    return (
      node?.purpose ||
      (node?.expandable
        ? 'Откройте блок «' + node.name + '», чтобы проследить связи внутри.'
        : 'Выберите блок, чтобы увидеть его источник и связи.')
    )
  }
  const entry = current.items[0]
  const relation = view.analysis?.relations.find((r) =>
    current.items.some((item) => item.id === r.id),
  )
  if (relation) return relation.reason
  const name = (id) => nodes.find((n) => n.id === id).name
  const from = '«' + name(entry.from) + '»',
    to = '«' + name(entry.to) + '»'
  if (entry.planned)
    return (view.design ? '' : 'По плану · ') + from + ' → ' + to + ' · ' + entry.action
  const say = {
    ENTRY:
      'Предполагаемый вход в ' +
      to +
      ' через ' +
      entry.action.toLowerCase() +
      '. Роль выведена по коду интерфейса.',
    HTTP_REQUEST: from + ' отправляет HTTP-запросы в ' + to + '.',
    ACCESSES: from + ' обращается к хранилищу ' + to + '.',
    CALLS: from + ' вызывает код из ' + to + '.',
    IMPORTS: from + ' подключает ' + to + '. Импорт сам по себе не подтверждает вызов.',
    PAGE: from + ' открывает страницу «' + to + '» по маршруту приложения.',
    STARTS: from + ' запускает ' + to + '.',
    READS: from + ' читает данные из ' + to + '.',
    WRITES: from + ' записывает данные в ' + to + '.',
  }
  if (current.label === 'SQL') return from + ' читает и изменяет данные в ' + to + '.'
  if (current.both) return from + ' и ' + to + ' связаны в обоих направлениях.'
  return say[entry.type] || from + ' → ' + to + ' · ' + entry.action
}

// При вставке строк меняется служебный ID метода. Возвращаем выбор только при однозначном совпадении.
export function reconcileSelection(view, next, state) {
  if (view.scope !== next.scope)
    return { playing: false, position: Infinity, all: false, selection: '' }
  const old = view.nodes.find((n) => n.id === state.selection)
  if (
    !Number.isFinite(state.position) ||
    state.playing ||
    state.position >= buildSequence(view, state.selection, state.all).steps.length - 1
  )
    state = { ...state, position: Infinity, playing: false }
  if (!old || next.nodes.some((n) => n.id === old.id)) return state
  const matches = next.nodes.filter(
    (n) => n.name === old.name && n.kind === old.kind && n.source?.file === old.source?.file,
  )
  return { ...state, selection: matches.length === 1 ? matches[0].id : '' }
}
