import { architectureView } from './c4.mjs'
import { arrange, edgeKey } from '../shared/graph.mjs'
import { compactLayout } from './component-layout.mjs'
import { externalLinks } from './context.mjs'

const examples = {
  service: [
    ['Контроллер API', 'Принимает запрос и собирает DTO.', 'parseRequest', 'DTO'],
    ['Бизнес-логика', 'Проверяет правила и готовит изменения.', 'validate', 'Запись'],
    ['Репозиторий', 'Сохраняет изменения и возвращает идентификатор.', 'save'],
  ],
  client: [
    ['Форма ввода', 'Собирает данные пользователя.', 'readInput', 'Поля формы'],
    ['Проверка полей', 'Проверяет заполнение полей.', 'validate', 'DTO'],
    ['Клиент API', 'Готовит запрос к серверу.', 'sendRequest'],
  ],
  database: [
    ['Обработка запроса', 'Принимает параметры записи.', 'prepare', 'Параметры'],
    ['Транзакция', 'Фиксирует запись.', 'commit'],
  ],
  queue: [
    ['Публикация', 'Принимает сообщение.', 'publish', 'Событие'],
    ['Доставка', 'Передаёт сообщение получателю.', 'deliver'],
  ],
}

function exampleParts(unit) {
  const kind = unit.kind === 'mobile' ? 'client' : unit.kind
  const steps = examples[kind] || examples.service
  return steps.map(([name, description, method, label], index) => ({
    id: '@part:step' + index,
    name,
    description,
    functions: [method],
    members: [],
    links: label ? [{ to: 'step' + (index + 1), label }] : [],
  }))
}

function componentCaption(part) {
  if (part.members.length) return 'В коде · ' + part.members.length
  if (part.functions?.length) return 'Методов в плане · ' + part.functions.length
  return 'Запланирован'
}

export function insideGraph(model, unit, functions, offerExample = true, indexedView) {
  const view = indexedView ?? architectureView(model, functions, 3, unit.id)
  const actual = view.nodes.filter((part) => part.inside)
  const hidden = model.exclusions?.some((item) => item.unit === unit.id)
  const example = !actual.length && offerExample && !hidden
  const parts = example ? exampleParts(unit) : actual
  const ids = new Set(parts.map((part) => part.id))
  const manual = parts.flatMap((part) =>
    (part.links || [])
      .filter(({ to }) => ids.has('@part:' + to))
      .map(({ to, label }) => ({ source: part.id, target: '@part:' + to, label })),
  )
  const known = new Set(manual.map(edgeKey))
  const internal = view.edges.filter(
    (edge) => ids.has(edge.source) && ids.has(edge.target) && !known.has(edgeKey(edge)),
  )
  const edges = [...manual, ...internal.map((edge) => ({ ...edge, inferred: true }))]
  const nodes = parts.map((part) => ({
    ...part,
    kind: 'part',
    tech: componentCaption(part),
  }))
  const calls = functions.length ? view.edges : []
  if (nodes.length >= 8) {
    const outside = externalLinks(model, unit, nodes, calls)
    const placed = compactLayout(nodes, [...edges, ...outside])
    return { nodes: placed, edges, example, calls }
  }
  const layout = arrange({ nodes, edges })
  layout.nodes = layout.nodes.map((node, i) => (nodes[i].x == null ? node : nodes[i]))
  return { ...layout, example, calls }
}

export function saveInside(model, unit, graph) {
  const c4 = model.c4 || { description: model.title, people: [], components: [] }
  const others = c4.components.filter((part) => part.unit !== unit)
  const links = graph.edges.filter((edge) => !edge.inferred && !edge.basis)
  const endpoints = new Set(links.flatMap((edge) => [edge.source, edge.target]))
  const planned = graph.nodes.filter(
    (node) => !node.context && (node.links || node.edited || endpoints.has(node.id)),
  )
  const keys = new Map()
  for (const node of planned) {
    const id = node.links ? node.id.slice(6) : 'part_' + crypto.randomUUID()
    keys.set(node.id, id)
  }
  const parts = planned.map((node) => {
    const origin = node.links ? node.origin : node.id
    const outgoing = links.filter((edge) => edge.source === node.id)
    return {
      unit,
      id: keys.get(node.id),
      ...(origin && { origin }),
      name: node.name.slice(0, 64),
      description: (node.description || node.name).slice(0, 400),
      x: node.x,
      y: node.y,
      functions: node.links ? node.functions : [],
      links: outgoing.map((edge) => ({ to: keys.get(edge.target), label: edge.label })),
    }
  })
  return { ...model, c4: { ...c4, components: [...others, ...parts] } }
}

export function componentDraft(unit, graph) {
  const originals = new Map()
  // Пока пример не принят, генерация начинается с пустой схемы.
  const parts = graph.example ? [] : graph.nodes
  const keys = new Map()
  const reserved = new Set(parts.filter((part) => part.links).map((part) => part.id.slice(6)))
  let serial = 1
  const nodes = parts.map((part) => {
    while (reserved.has('source_' + serial)) serial++
    const id = part.links ? part.id.slice(6) : 'source_' + serial
    serial++
    originals.set(id, part)
    keys.set(part.id, id)
    return {
      id,
      kind: 'service',
      name: part.name.slice(0, 64),
      tech: '',
      description: part.description.slice(0, 400),
      x: part.x,
      y: part.y,
    }
  })
  const connections = graph.example ? [] : graph.edges
  const edges = connections.map((edge) => ({
    source: keys.get(edge.source),
    target: keys.get(edge.target),
    label: edge.label.slice(0, 64),
  }))
  return { model: { title: unit.name, nodes, edges }, originals }
}

export function applyComponents(model, unit, graph, originals, next) {
  const keys = new Map()
  const nodes = next.nodes.map((node) => {
    const prior = originals.get(node.id)
    const id = prior?.id || '@part:' + node.id
    keys.set(node.id, id)
    return {
      ...(prior || { links: [], functions: [] }),
      id,
      name: node.name,
      description: node.description,
      x: node.x,
      y: node.y,
      edited: prior && (prior.name !== node.name || prior.description !== node.description),
    }
  })
  const calls = new Set(graph.edges.filter((edge) => edge.inferred).map(edgeKey))
  const connections = next.edges.map((edge) => ({
    source: keys.get(edge.source),
    target: keys.get(edge.target),
    label: edge.label.trim() || 'Передаёт данные',
  }))
  const edges = connections.filter((edge) => !calls.has(edgeKey(edge)))
  return saveInside(model, unit.id, { nodes, edges })
}
