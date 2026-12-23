import { edgeKey } from '../shared/graph.mjs'

const componentId = (unit, origin) => 'component:' + unit + ':' + origin
const typeId = (file, name) => 'type:' + JSON.stringify([file, name])

function operationType({ label, next }) {
  if (label === 'HTTP') return 'HTTP_REQUEST'
  if (label === 'Socket') return 'SOCKET'
  if (label === 'Worker' || label === 'Запуск') return 'STARTS'
  if (label === 'Публикация') return 'PUBLISHES'
  if (label === 'Получение') return 'CONSUMES'
  if (label.startsWith('Чтение')) return 'READS'
  if (label.startsWith('Запись')) return 'WRITES'
  if (next) return 'CALLS'
  return 'ACCESSES'
}

export function buildFacts(index) {
  const { version, groups, files, discovery, functions, resources, unresolved } = index
  const nodes = groups.map(({ id, role, name }) => ({ id, type: 'UNIT', role, name }))
  const edges = []
  const libraries = new Set(
    groups.filter((group) => group.role === 'shared').map((group) => group.id),
  )
  const components = new Map()
  for (const { file, unit, language, origin, basis: itemBasis } of files) {
    const id = 'file:' + file
    const basis = itemBasis ?? 'metadata'
    const component = unit && componentId(unit, origin)
    nodes.push({ id, type: 'FILE', file, language, unit, origin, component, basis })
    const item = discovery.files.get(file)
    if (!item || !unit) continue
    components.set(component, { id: component, type: 'COMPONENT', unit, origin })
    edges.push({ type: 'MEMBER_OF', source: id, target: component, file, line: 1, basis })
    const reason = item.role || (item.consumers.size ? 'imports' : 'fallback')
    edges.push({ type: 'CONTAINS', source: unit, target: id, file, line: 1, reason })
    for (const [key, location] of item.consumers) {
      const source = discovery.groups.get(key)?.id
      if (source && source !== unit) {
        edges.push({ type: 'USES_FILE', source, target: id, ...location })
      }
    }
    for (const { target, line, page } of item.imports) {
      if (!target) {
        unresolved.push({ type: 'IMPORTS', file, line })
        continue
      }
      const destination = discovery.owners.get(target)
      const edge = { type: 'IMPORTS', source: id, target: 'file:' + target, file, line }
      if (page && target.endsWith('.vue')) edge.page = true
      if (unit !== destination && libraries.has(destination) && item.role !== 'tests') {
        edge.projection = { source: unit, target: destination, label: 'Импорт' }
      }
      edges.push(edge)
    }
  }
  const types = new Map()
  for (const { file, unit, origin, types: declared } of functions) {
    for (const { name, line, end, kind } of declared || []) {
      const id = typeId(file, name)
      if (types.has(id)) continue
      const component = componentId(unit, origin)
      types.set(id, { id, type: 'TYPE', file, unit, component, name, kind, line, end })
      edges.push({ type: 'DECLARES', source: 'file:' + file, target: id, file, line })
    }
  }
  nodes.push(...components.values())
  nodes.push(...types.values())
  for (const { id, kind, name, identified } of resources) {
    nodes.push({ id, type: 'RESOURCE', kind, name, identified })
  }
  for (const fn of functions) {
    const { id, name, file, line, end, unit } = fn
    const component = componentId(unit, fn.origin)
    const ownerType = types.get(typeId(file, fn.typeName))?.id
    nodes.push({ id, type: 'SYMBOL', name, file, line, end, unit, component, ownerType })
    if (ownerType) {
      edges.push({ type: 'MEMBER_OF', source: id, target: ownerType, file, line })
    }
    edges.push({ type: 'DECLARES', source: 'file:' + file, target: id, file, line })
    for (const op of fn.operations) {
      if (op.to === unit && !op.next) continue
      const type = operationType(op)
      const peer = op.next || op.to
      const [source, target] = op.reverse ? [peer, id] : [id, peer]
      const { line, entryLine, connectionFile, connectionLine } = op
      const edge = { type, source, target, file, line, entryLine, connectionFile, connectionLine }
      if (op.registrationSource) edge.registrationSource = op.registrationSource
      if (op.route) edge.route = op.route
      if (op.inherited) edge.inherited = op.inherited
      if (type !== 'CALLS' && op.to !== unit) {
        const [from, to] = op.reverse ? [op.to, unit] : [unit, op.to]
        edge.projection = { source: from, target: to, label: op.label }
      }
      edges.push(edge)
    }
  }
  return { schemaVersion: 2, version, nodes, edges, unresolved }
}

export function withObservations(facts, project) {
  if (!project.observed?.size) return facts
  const runs = new Set(project.runs.map((run) => run.id))
  const observed = []
  for (const { from, to, run, index } of project.observed.values()) {
    if (!runs.has(run)) continue
    observed.push({
      type: 'OBSERVED_CALL',
      source: 'file:' + from.file,
      target: 'file:' + to.file,
      file: from.file,
      line: from.line,
      entryLine: to.line,
      run,
      index,
    })
  }
  return { ...facts, edges: [...facts.edges, ...observed] }
}

export function projectEdges(facts) {
  const unique = new Map()
  for (const { projection } of facts.edges) {
    if (projection) unique.set(edgeKey(projection), projection)
  }
  return [...unique.values()]
}
