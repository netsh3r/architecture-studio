import { componentDetail } from './details.mjs'
import { withPlan } from '../shared/plans.mjs'

function classId(fn, name = fn.typeName) {
  return '@type:' + JSON.stringify([fn.unit, fn.file, name])
}

export function symbolCatalog(functions) {
  const types = new Map()
  const methods = []
  for (const fn of functions) {
    for (const { name, line, kind } of fn.types || []) {
      const id = classId(fn, name)
      if (!types.has(id)) types.set(id, { id, name, line, kind, fn })
    }
    if (fn.module) continue
    const name = [fn.typeName, fn.name].filter(Boolean).join('.') + '()'
    methods.push({ name, fn, line: fn.line, id: fn.id, group: classId(fn) })
  }
  return { items: [...types.values(), ...methods], types: types.size, methods: methods.length }
}

export function codeIndex(functions) {
  const classes = new Map()
  const owners = new Map()
  const typed = new Set(functions.filter((fn) => fn.types?.length).map((fn) => fn.file))
  for (const fn of functions) {
    for (const type of fn.types || []) {
      const id = classId(fn, type.name)
      const current = classes.get(id)
      const group = current || { id, members: [], references: new Set() }
      Object.assign(group, type, { file: fn.file, language: fn.language, unit: fn.unit })
      for (const name of type.uses) group.references.add(name)
      classes.set(id, group)
    }

    // У класса без методов индекс содержит служебное объявление всего файла.
    if (fn.module && typed.has(fn.file) && !fn.operations?.length && !fn.calls.length) continue
    const id = classId(fn)
    const filename = fn.file?.split('/').pop() || fn.unit
    const group = classes.get(id) || {
      id,
      file: fn.file,
      name: fn.typeName || filename,
      kind: fn.typeName ? 'Класс' : 'Модуль',
      members: [],
      references: new Set(),
    }
    group.members.push(fn)
    classes.set(id, group)
    owners.set(fn.id, id)
  }
  return { classes, owners }
}

function classCard(group, outside) {
  const caption = group.kind === 'Модуль' ? 'Функций' : 'Методов'
  const count = group.members.filter((fn) => !fn.module).length
  const role = outside ? group.kind + ' извне' : group.kind
  return {
    ...group,
    drillable: true,
    outside,
    role: role + ' · ' + caption + ' ' + count,
    description: group.file,
    fields: [],
  }
}

function outsideCard(peer) {
  const { id, name, kind, description } = peer
  const role = kind === 'part' ? 'Компонент C3' : 'Внешний источник'
  return { id, name, kind, description, role, outside: true, fields: [] }
}

function codeGraph(part, functions, model) {
  const { classes, owners } = codeIndex(functions)
  const own = new Set(part.members.map((fn) => owners.get(fn.id)).filter(Boolean))
  // В файле могут быть классы, у которых пока есть только поля.
  for (const fn of part.members) {
    for (const type of fn.types || []) own.add(classId(fn, type.name))
  }
  const resources = new Map(model.nodes.map((node) => [node.id, node]))
  const nodes = new Map()
  const edges = new Map()
  const memberIds = new Set(part.members.map((fn) => fn.id))
  for (const [id, group] of classes) {
    if (!own.has(id)) continue
    if (group.kind === 'Модуль') {
      group.members = group.members.filter((fn) => memberIds.has(fn.id))
    }
    nodes.set(id, classCard(group, false))
  }

  function connect(source, target, label, fallback = false) {
    if (source === target || (!own.has(source) && !own.has(target))) return
    for (const id of [source, target]) {
      if (nodes.has(id)) continue
      const peer = classes.get(id)
      const resource = resources.get(id)
      if (!peer && !resource) return
      nodes.set(id, peer ? classCard(peer, true) : outsideCard(resource))
    }
    const key = JSON.stringify([source, target])
    // Конкретные операции заменяют общую подпись, сохраняя разные вызовы между классами.
    const operations = edges.get(key) || new Map()
    if (fallback && operations.size) return
    if (!fallback) operations.delete(null)
    operations.set(fallback ? null : label, { source, target, label })
    edges.set(key, operations)
  }

  for (const fn of functions) {
    const source = owners.get(fn.id)
    for (const { edge } of fn.imports || []) {
      connect(source, edge.target, edge.label)
    }
    for (const op of fn.operations || []) {
      if (!op.next && op.to === fn.unit) continue
      const target = owners.get(op.next) || op.to
      if (op.reverse) connect(target, source, op.label)
      else connect(source, target, op.label)
    }
    for (const id of fn.calls) connect(source, owners.get(id), 'Вызывает', true)
  }
  typeUses(classes, (from, to) => connect(from.id, to.id, 'Использует', true))
  const links = [...edges.values()].flatMap((operations) => [...operations.values()])
  return { nodes: [...nodes.values()], edges: links }
}

export function typeUses(classes, visit) {
  const names = Map.groupBy(classes.values(), (group) => group.name)
  for (const group of classes.values()) {
    for (const name of group.references) {
      const matches = (names.get(name) || []).filter(
        (other) => other.language === group.language && other.unit === group.unit,
      )
      const local = matches.filter((other) => other.file === group.file)
      const candidates = local.length ? local : matches
      if (candidates.length === 1 && candidates[0] !== group) visit(group, candidates[0])
    }
  }
}

function conceptGraph(part, scene, legacy) {
  const planned = !!part.functions?.length
  const business = /логик|правил|business/i.test(part.name)
  const split = business && !planned && !legacy
  const name = part.name.replace(/^слой:\s*/i, '')
  const main = {
    id: '@contract',
    name: split ? 'BusinessService' : name,
    role: planned ? 'Класс в плане' : 'Пример класса',
    functions: part.functions,
    examples: split ? ['execute(dto) → Result'] : undefined,
    members: [],
    fields: [],
    drillable: true,
  }
  const nodes = [main]
  const edges = []
  if (split) {
    const validator = {
      ...main,
      id: '@validator',
      name: 'RuleValidator',
      examples: ['validate(dto) → Errors'],
    }
    nodes.push(validator)
    edges.push({ source: main.id, target: validator.id, label: 'Проверяет данные', estimated: true })
  }
  for (const edge of scene.edges) {
    const incoming = edge.target === part.id
    if ((!incoming && edge.source !== part.id) || edge.basis === 'Мок-ответ') continue
    const id = incoming ? edge.source : edge.target
    const peer = scene.nodes.find((node) => node.id === id)
    if (!peer) continue
    if (!nodes.some((node) => node.id === id)) nodes.push(outsideCard(peer))
    const source = incoming ? id : main.id
    const target = incoming ? main.id : id
    edges.push({ source, target, label: edge.label || 'Связь C3', estimated: true })
  }
  return { nodes, edges, example: !planned }
}

function attachContext(graph, part, scene) {
  const internal = graph.nodes.filter((node) => !node.outside)
  if (internal.length !== 1) return
  const owner = internal[0].id
  const visible = new Set(graph.nodes.map((node) => node.id))
  for (const edge of scene.edges) {
    if (!edge.estimated || edge.basis === 'Мок-ответ') continue
    const incoming = edge.target === part.id
    if (!incoming && edge.source !== part.id) continue
    const peer = incoming ? edge.source : edge.target
    if (visible.has(peer)) continue
    const node = scene.nodes.find((entry) => entry.id === peer)
    if (!node) continue
    graph.nodes.push(outsideCard(node))
    visible.add(peer)
    const source = incoming ? peer : owner
    const target = incoming ? owner : peer
    graph.edges.push({ source, target, label: edge.label, estimated: true })
  }
}

function pendingMethods(part, legacy) {
  const implemented = new Set(part.members.map((fn) => fn.name))
  const pending = part.functions?.filter((item) => !implemented.has(item.split('(')[0].trim()))
  if (!legacy && !pending?.length) return
  return {
    id: '@legacy',
    name: 'План компонента',
    role: 'Методы без привязки к классу',
    members: legacy ? part.members : [],
    functions: pending,
    fields: [],
    drillable: true,
  }
}

export function classView(part, functions, model, scene, legacy) {
  const graph = part.members.length
    ? codeGraph(part, functions, model)
    : conceptGraph(part, scene, legacy)
  if (part.members.length && scene) attachContext(graph, part, scene)
  const pending = part.members.length && pendingMethods(part, legacy)
  if (pending) graph.nodes.push(pending)
  let note = 'Из кода · откройте класс или модуль'
  if (graph.example) note = 'Пример классов · пунктиром показаны возможные связи'
  else if (!part.members.length) note = 'План · пунктиром показаны связи по схеме C3'
  else if (graph.edges.some((edge) => edge.estimated)) {
    note = 'Из кода · пунктиром показаны предполагаемые связи C2'
  }
  return { ...graph, overview: true, note }
}

export function methodView(group, part, functions) {
  const empty = !group.members.length && !group.functions?.length
  if (empty && group.role !== 'Пример класса') {
    return { nodes: [], edges: [], note: 'Методы класса' }
  }
  const target = group.id === '@contract' ? { ...group, name: part.name, id: part.id } : group
  return componentDetail(target, functions ?? group.members)
}

export function classesWithPlan(structure, plan) {
  const graph = withPlan(structure, plan)
  const nodes = graph.nodes.map((node) => {
    if (!node.id.startsWith('@plan:')) return node
    if (node.kind) return { ...outsideCard(node), role: 'Внешний источник · В плане' }
    return { ...node, role: 'Класс в плане', members: [], drillable: true }
  })
  return { ...graph, nodes }
}
