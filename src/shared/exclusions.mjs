import { edgeKey } from './graph.mjs'

function keysFor(graph) {
  const origins = new Map(graph.nodes.map((node) => [node.id, node.origin || node.id]))
  return {
    node: (node) => 'node:' + origins.get(node.id),
    edge: (edge) =>
      'edge:' +
      edgeKey({
        source: origins.get(edge.source) || edge.source,
        target: origins.get(edge.target) || edge.target,
        label: edge.label,
      }),
  }
}

export function rememberRemoval(model, before, after, unit) {
  const previous = model.exclusions || []
  const removed = new Set(previous.filter((item) => item.unit === unit).map((item) => item.key))
  const original = keysFor(before)
  const current = keysFor(after)
  for (const node of before.nodes) removed.add(original.node(node))
  const remaining = new Set(after.nodes.map((node) => node.id))
  for (const edge of before.edges) {
    if (remaining.has(edge.source) && remaining.has(edge.target)) {
      removed.add(original.edge(edge))
    }
  }
  for (const node of after.nodes) removed.delete(current.node(node))
  for (const edge of after.edges) removed.delete(current.edge(edge))
  const exclusions = previous.filter((item) => item.unit !== unit)
  for (const key of removed) exclusions.push(unit ? { unit, key } : { key })
  return exclusions
}

export function visibleGraph(graph, exclusions = [], unit) {
  const hidden = new Set(exclusions.filter((item) => item.unit === unit).map((item) => item.key))
  if (!hidden.size) return graph
  const keys = keysFor(graph)
  const nodes = graph.nodes.filter((node) => !hidden.has(keys.node(node)))
  const ids = new Set(nodes.map((node) => node.id))
  const edges = graph.edges.filter(
    (edge) => ids.has(edge.source) && ids.has(edge.target) && !hidden.has(keys.edge(edge)),
  )
  return { ...graph, nodes, edges }
}
