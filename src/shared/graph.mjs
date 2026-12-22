import { graphlib, layout } from '@dagrejs/dagre'
import { validate, kinds } from './model.mjs'
export const edgeKey = (e) => e.source + ':' + e.target + ':' + encodeURIComponent(e.label || '')

export function componentOrigin(file) {
  const folder = file.split('/').slice(0, -1).join('/')
  const generic = /(^|\/)(src|lib|app|main|client|server|web|api|backend|frontend)$/
  return '@part:' + (folder && !generic.test(folder) ? folder : file)
}

export function operationEvidence(functions) {
  const evidence = new Map()
  for (const fn of functions) {
    for (const { edge, line } of fn.imports || []) {
      if (!evidence.has(edgeKey(edge))) evidence.set(edgeKey(edge), { file: fn.file, line })
    }
    for (const op of fn.operations || []) {
      if (!op.to || op.to === fn.unit || !Number.isInteger(op.line) || op.line < 1) continue
      const source = op.reverse ? op.to : fn.unit
      const target = op.reverse ? fn.unit : op.to
      const location = { file: fn.file, line: op.line }
      const key = edgeKey({ source, target, label: op.label })
      if (!evidence.has(key)) evidence.set(key, location)
      // Общая стрелка «Вызов» соответствует только разрешённому вызову функции.
      if (op.next && op.label.endsWith('()')) {
        const call = edgeKey({ source, target, label: 'Вызов' })
        if (!evidence.has(call)) evidence.set(call, location)
      }
    }
  }
  return evidence
}

export function callEdges(m, functions) {
  const names = new Map(functions.map((fn) => [fn.id, fn.name]))
  const ids = new Set(m.nodes.map((n) => n.id)),
    links = new Map()
  for (const f of functions)
    for (const id of f.calls) {
      const [target] = id.split('.'),
        name = names.get(id) || id.split('.')[1],
        key = f.unit + ':' + target + ':' + name
      if (target === f.unit || !ids.has(f.unit) || !ids.has(target)) continue
      const edge = links.get(key) || { source: f.unit, target, label: name + '()', fn: id, callers: [] }
      edge.callers.push(f.id)
      links.set(key, edge)
    }
  const actual = [...links.values()]
  return [
    ...m.edges.filter((e) => !actual.some((a) => a.source === e.source && a.target === e.target)),
    ...actual,
  ]
}
export function differences(a, b) {
  const lines = a.title === b.title ? [] : ['Название · ' + a.title + ' → ' + b.title]
  if (JSON.stringify(a.c4) !== JSON.stringify(b.c4)) lines.push('Изменились контекст или компоненты C4')
  const previousScenarios = new Map(a.scenarios?.map((item) => [item.id, item]))
  const nextScenarios = new Map(b.scenarios?.map((item) => [item.id, item]))
  for (const [id, item] of previousScenarios) {
    if (!nextScenarios.has(id)) lines.push('− Сценарий · ' + item.name)
  }
  for (const [id, item] of nextScenarios) {
    const previous = previousScenarios.get(id)
    if (!previous) lines.push('+ Сценарий · ' + item.name)
    else if (JSON.stringify(previous) !== JSON.stringify(item))
      lines.push('Изменён сценарий · ' + item.name)
  }
  for (const [key, id] of [
    ['nodes', (n) => n.id],
    ['edges', edgeKey],
  ]) {
    const before = new Map(a[key].map((n) => [id(n), n])),
      after = new Map(b[key].map((n) => [id(n), n]))
    const title = (n) => n.name || n.source + ' → ' + n.target + (n.label ? ' · ' + n.label : '')
    for (const [k, n] of before) if (!after.has(k)) lines.push('− ' + title(n))
    for (const [k, n] of after) {
      if (!before.has(k)) lines.push('+ ' + title(n) + (n.description ? ' · ' + n.description : ''))
      else
        for (const [field, label] of Object.entries({
          name: 'имя',
          tech: 'технология',
          kind: 'тип',
          description: 'описание',
          label: 'протокол',
          x: 'X',
          y: 'Y',
        }))
          if (before.get(k)[field] !== n[field])
            lines.push(title(n) + ' · ' + label + ' · ' + before.get(k)[field] + ' → ' + n[field])
    }
  }
  return lines.length ? lines : ['Изменений нет']
}
export function arrange(model, vertical = false) {
  const graph = new graphlib.Graph()
  graph.setGraph({
    rankdir: vertical ? 'TB' : 'LR',
    ranksep: vertical ? 92 : 125,
    nodesep: vertical ? 50 : 98,
    marginx: 24,
    marginy: 24,
  })
  for (const n of model.nodes) graph.setNode(n.id, { width: 212, height: 88 })
  for (const e of model.edges) graph.setEdge(e.source, e.target, {})
  layout(graph)
  return {
    ...model,
    nodes: model.nodes.map((n) => ({
      ...n,
      x: Math.round(graph.node(n.id).x - 106),
      y: Math.round(graph.node(n.id).y - 44),
    })),
  }
}
export function makeNode(nodes, kind, name = kinds[kind]) {
  let i = 1
  while (nodes.some((n) => n.id === kind + i)) i++
  return {
    id: kind + i,
    name: name === kinds[kind] ? name + ' ' + i : name,
    kind,
    tech: '',
    description: '',
    x: 0,
    y: 0,
  }
}
export function chain(model, text) {
  const next = structuredClone(model)
  for (const line of text.trim().split(/\n+/)) {
    const names = line.split(/\s*(?:->|→)\s*/).map((s) => s.trim())
    if (names.length < 2 || names.some((n) => !n))
      throw Error('Укажите путь, например Сайт → API → База')
    let source
    for (const name of names) {
      const found = next.nodes.filter((n) =>
        [n.name, n.id].some((s) => s.toLowerCase() === name.toLowerCase()),
      )
      if (found.length > 1) throw Error('Уточните компонент по id вместо «' + name + '»')
      const kind = /баз|sql|postgres|mongo/i.test(name)
        ? 'database'
        : /сайт|клиент|web|брауз/i.test(name)
          ? 'client'
          : /очеред|kafka|rabbit/i.test(name)
            ? 'queue'
            : /кэш|redis/i.test(name)
              ? 'cache'
              : 'service'
      const node = found[0] || makeNode(next.nodes, kind, name)
      if (!found.length) next.nodes.push({ ...node, name })
      if (source && !next.edges.some((e) => e.source === source && e.target === node.id))
        next.edges.push({ source, target: node.id, label: '' })
      source = node.id
    }
  }
  return arrange(validate(next))
}
