import { arrange, edgeKey, operationEvidence } from '../shared/graph.mjs'
import { architectureView } from './c4.mjs'

function explainLink(label, ref) {
  if (!ref) return 'Связь есть в схеме. Подтверждающей операции в индексе нет.'
  switch (label) {
    case 'HTTP':
      if (/nginx.*\.conf/i.test(ref.file)) {
        return 'Правило proxy_pass пересылает запросы по этому пути дальше на сервер.'
      }
      return 'Адрес HTTP-запроса сопоставлен с маршрутом, прокси или внешним узлом.'
    case 'Импорт':
      return 'Модуль импортирует код из соседнего блока. Сам импорт не доказывает вызов.'
    case 'EF Core':
      return 'Подключение через EF Core связывает сервер с базой данных.'
    case 'Secure Storage':
    case 'SQLite':
    case 'IndexedDB':
      return 'Обнаружено обращение к ' + label + '. Хранилище выделено в отдельный блок.'
    default:
      return 'Основание связи — операция «' + label + '» в указанной строке.'
  }
}

export function readingFrame(record) {
  if (!record?.language) return
  const name = record.file.split('/').at(-1)
  const source = { id: record.file, name, tech: record.language, kind: 'part' }
  const nodes = [source]
  const edges = []
  const known = record.imports.filter((item) => item.target)
  for (const { target, line } of known) {
    if (nodes.length >= 4 || nodes.some((node) => node.id === target)) continue
    nodes.push({ id: target, name: target.split('/').at(-1), tech: 'Файл', kind: 'part' })
    edges.push({ source: source.id, target, label: 'Импорт · ' + line })
  }
  if (!edges.length && record.name) {
    nodes.push({ id: '@symbol', name: record.name, tech: 'Строка ' + record.line, kind: 'part' })
    edges.push({ source: source.id, target: '@symbol', label: 'Определяет' })
  }
  return arrange({ nodes, edges })
}

export function fileStep(model, functions, file) {
  const members = functions.filter((fn) => fn.file === file)
  const caller = members.find((fn) => fn.operations.some((op) => op.next || op.to !== fn.unit))
  const fn = caller || members.find((item) => !item.module) || members[0]
  const owner = model.nodes.find((node) => node.id === fn?.unit)
  const name = file.split('/').at(-1)
  const title = owner ? owner.name + ' · ' + name : name
  let reason = 'Для этого файла нет отдельного блока в архитектуре.'
  if (owner) reason = 'Код файла относится к контейнеру «' + owner.name + '».'
  const ref = fn && { file, line: fn.line }
  return { title, reason, ref, fn, unit: owner?.id }
}

export function reviewPlan(model, functions) {
  const names = new Map(model.nodes.map((node) => [node.id, node.name]))
  const files = Map.groupBy(functions, (fn) => fn.file)
  const units = Map.groupBy(functions, (fn) => fn.unit)
  const evidence = operationEvidence(functions)
  const plan = []
  for (const edge of model.edges) {
    const ref = evidence.get(edgeKey(edge))
    const members = files.get(ref?.file) || []
    const key = edgeKey(edge)
    const fn = members.find((symbol) => {
      return operationEvidence([symbol]).get(key)?.line === ref.line
    })
    const peer = fn?.unit === edge.target ? edge.source : edge.target
    const title = names.get(edge.source) + ' → ' + names.get(edge.target)
    const reason = explainLink(edge.label, ref)
    plan.push({ title, edge, fn, peer, ref, reason })
  }
  for (const node of model.nodes) {
    const members = units.get(node.id) || []
    const entry = members.find(
      (fn) => fn.endpoint && !fn.module && fn.operations.some((op) => op.next),
    )
    const fn = entry || members.find((item) => item.operations.length) || members[0]
    const connected = model.edges.some((e) => e.source === node.id || e.target === node.id)
    if (!entry && connected) continue
    const title = node.name
    const reason = fn
      ? 'Точка входа · ' + (fn.endpoint || fn.name)
      : 'Блок из модели без исходника.'
    const ref = fn && { file: fn.file, line: fn.endpointLine || fn.line }
    plan.push({ title, unit: node.id, fn, ref, reason })
  }
  return plan
}

const reasons = {
  domain: 'по предметной области',
  role: 'по назначению кода',
  imports: 'по импортам',
  path: 'по пути в проекте',
}

export function componentFrame(model, live, { fn, peer }) {
  const owner = model.nodes.find((node) => node.id === fn.unit)
  if (!owner) return
  const scene = architectureView(model, live.functions, 3, fn.unit)
  const part = scene.nodes.find((node) => node.members?.some((item) => item.id === fn.id))
  if (!part) return
  const related = scene.edges.filter((e) => e.source === part.id || e.target === part.id)
  const peers = related.map((e) => (e.source === part.id ? e.target : e.source))
  const ordered = peer ? [peer, ...peers] : peers
  const ids = new Set([part.id, ...[...new Set(ordered)].slice(0, 4)])
  const nodes = scene.nodes.filter((node) => ids.has(node.id))
  const links = new Map()
  for (const edge of related) {
    if (!ids.has(edge.source) || !ids.has(edge.target)) continue
    const key = JSON.stringify([edge.source, edge.target])
    if (!links.has(key)) links.set(key, edge)
  }
  const basis = live.files.find((entry) => entry.file === fn.file)?.basis
  const reason = fn.assigned ? 'вручную' : reasons[basis] || 'по модели проекта'
  const files = [...new Set(part.members.map((item) => item.file))]
  const adjacent = [...links.values()].find((edge) => edge.source === peer || edge.target === peer)
  const example = adjacent || links.values().next().value
  const name = (id) => nodes.find((node) => node.id === id)?.name
  let detail = 'Файл отнесён к компоненту ' + reason + '. Файлов в компоненте · ' + files.length
  if (example) {
    detail += '. ' + name(example.source) + ' → ' + name(example.target)
    if (example.label) detail += ' · ' + example.label
  }
  return {
    graph: arrange({ nodes, edges: [...links.values()] }),
    selected: part.id,
    title: owner.name + ' · ' + part.name,
    detail,
    members: part.members,
    files,
  }
}

export function methodNode(fn) {
  const tech = fn.file.split('/').at(-1)
  return { id: fn.id, name: fn.name, tech, kind: 'part' }
}

// Индекс привязывает импорт к символу файла, но это не вызов данного символа.
function importFrame(ref, file) {
  function moduleNode(path) {
    const name = path.split('/').at(-1)
    return { id: 'file.' + path, name, kind: 'part', tech: 'Модуль' }
  }
  const source = moduleNode(ref.file)
  const target = moduleNode(file)
  const edge = { source: source.id, target: target.id, label: 'Импорт' }
  const detail = source.name + ' подключает ' + file
  const origin = { ref, title: source.name, detail, module: true }
  const links = new Map([
    [source.id, origin],
    [edgeKey(edge), origin],
    [
      target.id,
      {
        title: target.name,
        detail: 'Модуль импортируется из ' + ref.file,
        ref: { file, line: 1 },
        module: true,
      },
    ],
  ])
  return {
    ...origin,
    links,
    selected: source.id,
    graph: arrange({ nodes: [source, target], edges: [edge] }),
  }
}

export function codeFrame(model, functions, { fn, edge, ref }) {
  const symbols = new Map(functions.map((item) => [item.id, item]))
  const imported =
    edge &&
    fn.imports?.find((item) => item.line === ref.line && edgeKey(item.edge) === edgeKey(edge))
  const file = symbols.get(imported?.next)?.file
  if (file) return importFrame(ref, file)
  const nodes = new Map([[fn.id, methodNode(fn)]])
  const edges = []
  const queue = [fn]
  const links = new Map()
  for (const caller of queue) {
    const operations = caller.operations.filter((op) => {
      if (caller !== fn || !edge) return !!op.next || op.to !== caller.unit
      if (op.line !== ref.line || op.to === caller.unit) return false
      const source = op.reverse ? op.to : caller.unit
      const target = op.reverse ? caller.unit : op.to
      return (
        source === edge.source &&
        target === edge.target &&
        (op.label === edge.label || (edge.label === 'Вызов' && op.next))
      )
    })
    for (const op of operations.slice(0, 3)) {
      const target = operations.length > 1 && edge ? null : symbols.get(op.next)
      const node = target ? methodNode(target) : model.nodes.find((item) => item.id === op.to)
      if (!node || nodes.has(node.id) || nodes.size >= 6) continue
      const [source, destination] = op.reverse ? [node.id, caller.id] : [caller.id, node.id]
      const label = 'стр. ' + op.line
      if (source === destination) continue
      const link = { source, target: destination, label }
      edges.push(link)
      links.set(edgeKey(link), { caller, op })
      nodes.set(node.id, node)
      if (caller === fn && target && !edge) queue.push(target)
    }
  }
  const first = edges[0]
  function qualifiedName(id) {
    const symbol = symbols.get(id)
    if (symbol?.typeName === symbol?.name) return nodes.get(id).name
    return [symbol?.typeName, nodes.get(id).name].filter(Boolean).join('.')
  }
  function describe(link) {
    return qualifiedName(link.source) + ' → ' + qualifiedName(link.target) + ' · ' + link.label
  }
  for (const link of edges) {
    const { caller, op } = links.get(edgeKey(link))
    links.set(edgeKey(link), {
      fn: caller,
      destination: symbols.get(op.next),
      title: caller.name,
      detail: describe(link),
      ref: { file: caller.file, line: op.line },
      registration: op.registrationSource,
    })
  }
  const initial = first && links.get(edgeKey(first))
  const detail = initial?.detail || 'В этом фрагменте следующий вызов не определён.'
  const graph = arrange({ nodes: [...nodes.values()], edges })
  return {
    graph,
    links,
    selected: fn.id,
    title: fn.name,
    detail,
    ref: initial?.ref || ref,
    destination: initial?.destination,
    registration: initial?.registration,
  }
}

export function walkFrame(model, live, plan, index, level) {
  const step = plan[index]
  const fn = step?.fn
  if (fn && level === 'C4') return codeFrame(model, live.functions, step)
  if (fn && level === 'C3') return componentFrame(model, live, step)
  const prefix = plan.slice(0, index + 1)
  const ids = new Set(prefix.map((item) => item.unit))
  const edges = prefix.flatMap((item) => item.edge || [])
  for (const edge of edges) {
    ids.add(edge.source)
    ids.add(edge.target)
  }
  const nodes = model.nodes.filter((node) => ids.has(node.id))
  const complete = !step
  return {
    graph: arrange({ nodes, edges }),
    selected: step?.edge ? edgeKey(step.edge) : step?.unit,
    title: step?.title || 'Схема собрана',
    detail: complete ? 'Блоков ' + nodes.length + ' · связей ' + edges.length : step.reason,
  }
}
