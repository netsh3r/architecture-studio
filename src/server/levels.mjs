import { edgeKey } from '../shared/graph.mjs'
import { visibleGraph } from '../shared/exclusions.mjs'

export function reviewModel(saved, source) {
  const visible = visibleGraph(source, saved.exclusions)
  function difference(left, right) {
    const units = new Set(right.nodes.map((node) => node.id))
    const links = new Set(right.edges.map(edgeKey))
    return {
      units: left.nodes.map((node) => node.id).filter((id) => !units.has(id)),
      edges: left.edges.filter((edge) => !links.has(edgeKey(edge))),
    }
  }
  // Запланированное взаимодействие может ещё не иметь реализации.
  return {
    unconfirmed: difference(saved, visible),
    missing: difference(visible, saved),
    hiddenUnits: source.nodes.length - visible.nodes.length,
    hiddenEdges: source.edges.length - visible.edges.length,
  }
}

function checkOwners(nodes, issues) {
  for (const node of nodes.values()) {
    if (node.type === 'UNIT' || node.type === 'RESOURCE') continue
    if (node.type === 'FILE' && node.basis === 'metadata' && !node.unit) continue
    const unit = nodes.get(node.unit)
    if (unit?.type !== 'UNIT') {
      issues.push({ reason: 'unit', id: node.id })
    }
    if (node.type === 'COMPONENT') continue
    const component = nodes.get(node.component)
    const file = nodes.get('file:' + node.file)
    const assigned = component?.type === 'COMPONENT' && component.unit === node.unit
    if (!assigned || file?.type !== 'FILE' || file.component !== node.component) {
      issues.push({ reason: 'component', id: node.id })
    }
    if (node.ownerType) {
      const owner = nodes.get(node.ownerType)
      const local = owner?.file === node.file && owner?.component === node.component
      if (owner?.type !== 'TYPE' || !local) {
        issues.push({ reason: 'type', id: node.id })
      }
    }
  }
}

function validEvidence(edge, target, lineCounts) {
  const valid = (file, line) => Number.isInteger(line) && line > 0 && line <= lineCounts.get(file)
  if (!valid(edge.file, edge.line)) return false
  if (edge.connectionFile && !valid(edge.connectionFile, edge.connectionLine)) return false
  if (edge.route && !valid(edge.route.file, edge.route.line)) return false
  const registration = edge.registrationSource
  if (registration && !valid(registration.file, registration.line)) return false
  return edge.entryLine == null || valid(target.file, edge.entryLine)
}

// Индексы действуют только внутри одной версии полного графа.
export function traceLevels(facts, model, lineCounts) {
  const nodes = new Map(facts.nodes.map((node) => [node.id, node]))
  const issues = []
  if (nodes.size !== facts.nodes.length) issues.push({ reason: 'duplicate' })
  checkOwners(nodes, issues)
  const c2 = model.edges.map((edge) => ({ ...edge, components: new Set() }))
  const links = new Map(c2.map((edge) => [edgeKey(edge), edge]))
  const c3 = []
  const groups = new Map()
  const endpoint = (node) => node.component || (node.type === 'RESOURCE' && node.id)
  const local = new Set(['CALLS', 'IMPORTS', 'HTTP_REQUEST', 'STARTS'])
  for (const [index, edge] of facts.edges.entries()) {
    const source = nodes.get(edge.source)
    const target = nodes.get(edge.target)
    if (!source || !target || !validEvidence(edge, target, lineCounts)) {
      issues.push({ reason: 'evidence', index })
      continue
    }
    const crossing = source.unit !== target.unit
    if (!edge.projection && (crossing || !local.has(edge.type))) continue
    const from = endpoint(source)
    const to = endpoint(target)
    const link = edge.projection && links.get(edgeKey(edge.projection))
    const forward = link?.source === (source.unit || source.id)
    const destination = link?.target === (target.unit || target.id)
    if (edge.projection && (!forward || !destination || !from || !to || from === to)) {
      issues.push({ reason: 'projection', index })
      continue
    }
    if (!from || !to || from === to) continue
    const key = JSON.stringify([from, to, edge.type, edge.projection?.label])
    if (!groups.has(key)) {
      groups.set(key, c3.length)
      c3.push({ source: from, target: to, type: edge.type, code: [] })
    }
    const group = groups.get(key)
    c3[group].code.push(index)
    if (link) link.components.add(group)
  }
  for (const edge of c2) {
    edge.components = [...edge.components]
    if (!edge.components.length) issues.push({ reason: 'unsupported', key: edgeKey(edge) })
  }
  return { c2, c3, issues }
}
