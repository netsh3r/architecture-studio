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

export function neighborhood(view, selection) {
  const index = new Map(view.nodes.map((n) => [n.id, n]))
  const weights = new Map()
  for (const link of view.links) {
    for (const id of [link.from, link.to]) {
      if (index.has(id)) weights.set(id, (weights.get(id) || 0) + link.count)
    }
  }
  const current =
    index.get(selection) ||
    view.nodes.find((n) => n.kind === 'system') ||
    view.nodes.reduce(
      (best, n) => (!best || (weights.get(n.id) || 0) > (weights.get(best.id) || 0) ? n : best),
      null,
    )
  const links = view.links.filter((e) => e.from === current?.id || e.to === current?.id)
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
    HTTP_REQUEST: 'HTTP',
    STARTS: 'Запуск',
    READS: 'Чтение',
    WRITES: 'Запись',
    SOCKET: 'Сокет',
    PUBLISHES: 'Публикация',
    CONSUMES: 'Получение',
  })[e.type] || e.action

function caption(node) {
  if (node.planned) return node.caption || 'В плане'
  if (node.kind === 'class') return (node.tech || 'Класс') + ' · ' + node.methods
  if (node.kind === 'system') return 'Открыть C2'
  if (node.kind === 'person') return 'Роль из кода'
  if (node.kind === 'external') return 'Внешний сервис'
  if (node.kind === 'method') return node.testOnly ? 'Тест' : node.tech
  if (node.kind === 'file') return node.methods ? 'Методов · ' + node.methods : node.tech
  if (node.kind === 'component') return 'Файлов · ' + node.files
  if (node.kind === 'database') return 'База данных'
  if (node.kind === 'cache') return 'Хранилище'
  if (node.languages?.includes('Vue')) return 'Vue'
  return node.tech?.split(' · ')[0] || 'Связи с кодом'
}

function diagramNode(n, analysis) {
  const name = n.name.replace(/^(frontend|backend) · /, '')
  const short =
    n.kind === 'database'
      ? name.split(' · ')[0]
      : n.kind === 'file'
        ? name.split('/').slice(-2).join('/')
        : name
  const block = analysis?.blocks.find((b) => b.id === n.id)
  return {
    ...n,
    name: block && n.kind === 'component' ? block.name : short,
    original: n.name,
    tech: caption(n),
    purpose: block?.purpose || n.description,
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
  if (nodes.length > 9 || edges.length > 14) {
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
  const remaining = new Set(model.nodes.map((n) => n.id))
  const steps = []
  const edges = new Set(model.edges)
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
  return steps
}

export function buildSequence(view, selection = '', all = false) {
  const graph = neighborhood(view, selection)
  const local = new Set(view.nodes.map((n) => n.id))
  const internal = view.links.filter((e) => local.has(e.from) && local.has(e.to))
  const dense = view.nodes.length > 9 || internal.length > 14
  const focused =
    !all &&
    graph.current &&
    (dense ||
      (view.level === 'C4' && view.methods && graph.links.length > 0 && !internal.length) ||
      (!internal.length && view.links.length && view.level === 'C4'))
  const expanded = all && view.nodes.length > 12
  const around = focused || expanded
  const source = around ? neighborsView(graph, expanded) : { nodes: view.nodes, links: internal }
  const edges = routes(source.links, view.analysis)
  const nodes = source.nodes.map((n) => diagramNode(n, view.analysis))
  const model = placement(nodes, edges, around && graph.current.id)
  if (expanded) includeLevel(view, model)
  const steps = expanded
    ? [{ added: model.nodes.map((n) => n.id), lines: model.edges.map(edgeKey) }]
    : buildSteps(model)
  return { model, steps, focused: !!focused, graph, expanded }
}

export function frameAt(plan, position) {
  const ids = new Set(plan.steps.slice(0, position + 1).flatMap((s) => s.added))
  const nodes = plan.model.nodes.filter((n) => ids.has(n.id))
  const edges = plan.model.edges.filter((e) => ids.has(e.source) && ids.has(e.target))
  const step = plan.steps[position]
  const current = edges.find((e) => step?.lines.includes(edgeKey(e)))
  return { nodes, edges, step, current }
}

export function levelSummary(view, plan) {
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
  const system = model.nodes.find((n) => n.kind === 'system')
  const names = (ids) =>
    new Intl.ListFormat('ru').format(model.nodes.filter((n) => ids.has(n.id)).map((n) => n.name))
  if (system) {
    const peers = new Set(model.edges.filter((e) => e.source === system.id).map((e) => e.target))
    if (model.edges.some((e) => e.source === system.id && e.items[0].planned))
      return (
        'Внешние связи «' +
        system.name +
        '» включают планируемые интеграции. Пунктир отмечает предположения и планы.'
      )
    if (peers.size)
      return '«' + system.name + '» обращается к внешним сервисам ' + names(peers) + '.'
    return 'В проекте «' + system.name + '» не найдено обращений к внешним сервисам.'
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
  const first = model.edges.find((e) => e.items[0]?.type === 'HTTP_REQUEST')
  if (first) {
    const from = model.nodes.find((n) => n.id === first.source)
    const targets = new Set(
      model.edges
        .filter((e) => e.source === first.source && e.label === 'HTTP')
        .map((e) => e.target),
    )
    return '«' + from.name + '» отправляет HTTP-запросы в ' + names(targets) + '.'
  }
  return (
    'На этом уровне блоков · ' + model.nodes.length + ' · связей между ними · ' + model.edges.length
  )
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
