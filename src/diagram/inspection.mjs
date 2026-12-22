import { arrange, edgeKey } from '../shared/graph.mjs'

export function inspectionGraph(model, readings, level, focus) {
  const units = new Map(model.nodes.map((node) => [node.id, node]))
  const reviewed = new Map(readings.map((item) => [item.file, item]))
  const nodes = new Map()
  const edges = new Map()
  const references = new Map()
  const citations = new Map()
  const covered = new Set()
  for (const reading of readings) {
    for (const { from, to, label, line } of reading.links) {
      const source = place(from, reading.file)
      const target = place(to, reading.file)
      if (!source || !target || source === target) continue
      const edge = { source, target, label }
      edges.set(edgeKey(edge), edge)
      references.set(edgeKey(edge), reading.file)
      citations.set(edgeKey(edge), { file: reading.file, line })
    }
  }
  for (const item of readings) {
    if (!covered.has(item.file)) place(item, item.file)
  }
  const choices = [...nodes.values()]
  const latest = readings.findLast((item) => item.links.length)
  const link = latest?.links.find((item) => item.line === latest.line) || latest?.links[0]
  const automatic = level === 'C4' && nodes.size > 7 && link
  const target = focus ?? (automatic ? 'code-' + encodeURIComponent(link.from.id) : '')
  const anchor = nodes.get(target)
  const visible = new Set([anchor?.id])
  // Два перехода позволяют увидеть путь от контроллера через сервис до репозитория.
  for (let depth = 0; anchor && depth < 2; depth++) {
    const layer = new Set(visible)
    for (const { source, target } of edges.values()) {
      if (layer.has(source)) visible.add(target)
      if (layer.has(target)) visible.add(source)
    }
  }
  const blocks = anchor ? choices.filter((node) => visible.has(node.id)) : choices
  const connections = [...edges.values()].filter(
    ({ source, target }) => !anchor || (visible.has(source) && visible.has(target)),
  )
  const graph = arrange({ nodes: blocks, edges: connections })
  return { graph, references, choices, anchor, citations }

  function place(point, file) {
    const reading = reviewed.get(point.file)
    const unit = point.unit || point.id
    const container = units.get(unit)
    let node = container
    if (level === 'C3' && reading) {
      const id = 'role-' + encodeURIComponent(JSON.stringify([unit, reading.component]))
      node = {
        id,
        kind: 'part',
        name: reading.component,
        tech: 'ИИ · ' + (container?.name || 'Проект'),
      }
    } else if (level === 'C4' && point.file) {
      const name = point.file.split('/').at(-1)
      const id = 'code-' + encodeURIComponent(point.id || point.file)
      node = { id, kind: 'part', name: point.name || name, tech: point.name ? name : 'Файл' }
    }
    if (!node) return
    nodes.set(node.id, node)
    references.set(node.id, reading?.file || file)
    covered.add(point.file)
    return node.id
  }
}
