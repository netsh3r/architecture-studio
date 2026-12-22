import { edgeKey } from './graph.mjs'
import { validate } from './model.mjs'

const resources = new Set(['database', 'queue', 'cache', 'external'])

export function planScope(target, unit) {
  if (target.kind !== 'part') return target.kind + ':' + target.id
  return unit + '/' + (target.origin || target.id)
}

function reference(node) {
  const fn = node.fn
  if (!fn) return node.id
  // Номер строки и порядковый номер метода меняются при вставках выше него.
  return JSON.stringify([fn.unit, fn.file, fn.name, fn.params])
}

export function withPlan(graph, plan) {
  if (!plan) return graph
  const additions = plan.nodes.map((node) => ({
    ...node,
    id: '@plan:' + node.id,
    role: 'В плане · C4',
    fields: [],
  }))
  const nodes = [...graph.nodes, ...additions]
  const groups = Map.groupBy(nodes, reference)
  function resolve(key) {
    const matches = groups.get(key)
    return matches?.length === 1 ? matches[0].id : null
  }
  const edges = [...graph.edges]
  for (const link of plan.edges) {
    const source = resolve(link.source)
    const target = resolve(link.target)
    if (source && target) edges.push({ source, target, label: link.label || 'Связь в плане' })
  }
  return { ...graph, nodes, edges }
}

export function planDraft(target, graph) {
  const ids = new Map(graph.nodes.map((node, i) => [node.id, 'item_' + i]))
  const refs = new Map()
  const nodes = graph.nodes.map((node, i) => {
    const id = ids.get(node.id)
    refs.set(id, reference(node))
    return {
      id,
      kind: resources.has(node.kind) ? node.kind : 'service',
      name: node.name.slice(0, 64),
      tech: '',
      description: node.role?.slice(0, 400) || '',
      x: (i % 5) * 325,
      y: Math.floor(i / 5) * 170,
    }
  })
  const links = new Map()
  for (const { source, target, label } of graph.edges) {
    const edge = { source: ids.get(source), target: ids.get(target), label: label.slice(0, 64) }
    if (source !== target) links.set(edgeKey(edge), edge)
  }
  const model = { title: target.name.slice(0, 80), nodes, edges: [...links.values()] }
  return { model, refs, overview: graph.overview }
}

export function extendPlan(scope, previous, draft, response) {
  validate(response)
  const base = draft.model
  const refs = new Map(draft.refs)
  const additions = response.nodes.filter((node) => !refs.has(node.id))
  const names = new Set(base.nodes.map((node) => node.name.trim().toLowerCase()))
  const nodes = [...(previous?.nodes || [])]
  for (const node of additions) {
    const name = node.name.trim().toLowerCase()
    if (names.has(name)) throw Error('Такой блок уже есть · ' + node.name)
    names.add(name)
    const id = 'p_' + crypto.randomUUID()
    refs.set(node.id, '@plan:' + id)
    const block = { id, name: node.name, description: node.description }
    if (draft.overview && resources.has(node.kind)) block.kind = node.kind
    nodes.push(block)
  }
  const known = new Set(base.edges.map(edgeKey))
  const links = response.edges.filter((edge) => !known.has(edgeKey(edge)))
  if (!additions.length && !links.length) throw Error('В ответе нет новых блоков или связей C4.')
  const edges = [...(previous?.edges || [])]
  for (const { source, target, label } of links) {
    edges.push({ source: refs.get(source), target: refs.get(target), label })
  }
  const next = { ...base, nodes: [...base.nodes, ...additions], edges: [...base.edges, ...links] }
  return { base, next, previous, plan: { scope, nodes, edges } }
}

export function savePlan(model, { previous, plan }) {
  const plans = model.plans || []
  const current = plans.find((item) => item.scope === plan.scope)
  if (JSON.stringify(current) !== JSON.stringify(previous)) {
    throw Error('План этого блока уже изменился. Повторите запрос на обновлённой схеме.')
  }
  const other = plans.filter((item) => item.scope !== plan.scope)
  return validate({ ...model, plans: [...other, plan] })
}
