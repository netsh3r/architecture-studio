export function isResource(node) {
  return ['database', 'queue', 'cache', 'external'].includes(node?.kind)
}

export function neighborhood(view, focus) {
  if (!view || view.nodes.length <= 8 || focus === '*') return view
  const degree = new Map()
  for (const { source, target } of view.edges) {
    degree.set(source, (degree.get(source) || 0) + 1)
    degree.set(target, (degree.get(target) || 0) + 1)
  }
  const busiest = [...degree].sort((a, b) => b[1] - a[1])[0]?.[0]
  const selected = view.nodes.find((node) => node.id === focus)
  const center = selected?.id || busiest || view.nodes[0].id
  const edges = view.edges.filter((edge) => edge.source === center || edge.target === center)
  const ids = new Set([center, ...edges.flatMap((edge) => [edge.source, edge.target])])
  const nodes = view.nodes.filter((node) => ids.has(node.id))
  return { ...view, nodes, edges, center }
}

function methodNode(fn, outside) {
  const owner = fn.typeName || fn.file || fn.unit
  const fields = fn.module ? [] : ['Вход · ' + (fn.params || 'без параметров')]
  const returns = fn.source?.matchAll(/^[ \t]*return[ \t]+([^;\n]+)/gm) || []
  const results = new Set(Array.from(returns, (match) => match[1].trim()))
  for (const result of results) {
    const value = result === '{' ? '{ … }' : result
    fields.push('Возврат · ' + value)
  }
  return {
    id: fn.id,
    name: fn.module ? fn.name : fn.name + '()',
    role: outside ? 'Соседний вызов · ' + owner : fn.language || 'JavaScript',
    fields,
    fn,
  }
}

function implementation(part, functions) {
  const own = new Set(part.members.map((fn) => fn.id))
  const visible = new Set(part.members)
  const index = new Map(functions.map((fn) => [fn.id, fn]))
  const edges = []
  for (const fn of functions) {
    for (const target of new Set(fn.calls)) {
      if (!own.has(fn.id) && !own.has(target)) continue
      if (!index.has(target)) continue
      visible.add(fn)
      visible.add(index.get(target))
      edges.push({ source: fn.id, target, label: 'Вызов' })
    }
  }
  const nodes = [...visible].map((fn) => methodNode(fn, !own.has(fn.id)))
  return { nodes, edges, note: 'Из кода · методы и вызовы' }
}

function exampleMethods(name) {
  if (/репозитор|repository/i.test(name)) {
    return ['findById(id: ID) → Record?', 'save(record: Record) → ID']
  }
  if (/dao|доступ.+баз|database-access|работа с базой|storage/i.test(name)) {
    return ['query(sql, params) → Row[]', 'insert(row) → ID']
  }
  if (/синхрон|sync/i.test(name))
    return ['push(changes: Change[]) → Receipt', 'pull(cursor) → Change[]']
  if (/логик|правил|business/i.test(name)) return ['validate(dto) → Errors', 'execute(dto) → Result']
  if (/dto|передачи данных/i.test(name)) {
    return ['fromJson(json: Map) → RequestDTO', 'toJson(dto: ResponseDTO) → Map']
  }
  return ['handle(request: RequestDTO) → ResponseDTO']
}

function contract(signature, index, example) {
  const parsed = signature.match(/^(.+?)\((.*)\)\s*(?:(?:→|->|:)\s*(.+))?$/)
  const name = (parsed?.[1] || signature) + '()'
  const fields = []
  if (parsed) fields.push('Вход · ' + (parsed[2] || 'без параметров'))
  if (parsed?.[3]) fields.push('Выход · ' + parsed[3])
  const role = example ? 'Пример метода' : 'Метод в плане'
  return { id: 'plan-' + index, name, role, fields, description: signature }
}

export function componentDetail(part, functions) {
  const code = implementation(part, functions)
  const known = new Set(part.members.map((fn) => fn.name))
  const pending = (part.functions || []).filter((name) => !known.has(name.split('(')[0].trim()))
  const example = !code.nodes.length && !pending.length
  const role = part.name + ' ' + part.id
  const signatures = example ? part.examples || exampleMethods(role) : pending
  const methods = signatures.map((value, i) => contract(value, i, example))
  if (code.nodes.length) {
    return { ...code, nodes: [...code.nodes, ...methods] }
  }
  const note = example ? 'Пример контракта · методов в плане пока нет' : 'План · схема входов и выходов'
  const data = [...new Set(methods.flatMap((method) => method.fields))]
  const inputs = data.filter((field) => field.startsWith('Вход')).map((field) => field.slice(7))
  const outputs = data.filter((field) => field.startsWith('Выход')).map((field) => field.slice(8))
  const ports = [
    { id: 'in', name: 'Вход', role: 'Данные запроса', fields: inputs },
    { id: 'out', name: 'Выход', role: 'Результат', fields: outputs },
  ]
  const edges = methods.flatMap((method) => [
    { source: 'in', target: method.id, label: 'Принимает' },
    { source: method.id, target: 'out', label: 'Возвращает' },
  ])
  return { nodes: [ports[0], ...methods, ports[1]], edges, note }
}

function sqlView(tables) {
  const nodes = tables.map((table) => ({
    ...table,
    id: table.name.toLowerCase(),
    fields: [...table.fields],
    role: 'Таблица',
  }))
  const ids = new Set(nodes.map((node) => node.id))
  const edges = []
  for (const node of nodes) {
    for (const link of node.links) {
      let target = link.target.toLowerCase()
      const schema = node.id.slice(0, node.id.lastIndexOf('.') + 1)
      if (!target.includes('.') && ids.has(schema + target)) target = schema + target
      const label = link.field + ' → ' + link.key
      if (ids.has(target)) edges.push({ source: node.id, target, label })
      else node.fields.push(link.field + ' → ' + link.target + '.' + link.key)
    }
  }
  return { nodes, edges, tables: true, note: 'Из SQL · таблицы и внешние ключи' }
}

function relatedEntities(entry, entities) {
  const text = [entry.title, ...entry.fields].join(' ').toLowerCase()
  return entities.filter((other) => {
    if (other.name === entry.name) return false
    if (entry.name.startsWith(other.name) && /^[A-Z]/.test(entry.name.slice(other.name.length)))
      return true
    const term = other.title.toLowerCase()
    return term.length >= 4 && text.includes(term)
  })
}

function draftSchema(entities) {
  const sample = [
    { name: 'Record', fields: ['value · TEXT', 'updated_at · TIMESTAMP'] },
    { name: 'Event', fields: ['payload · JSON', 'created_at · TIMESTAMP'] },
  ]
  const entries = entities.length ? entities : sample
  const edges = []
  const nodes = entries.map((entry, index) => {
    // Упоминание сущности подсказывает возможный ключ, но не подтверждает его в SQL.
    const related = relatedEntities(entry, entities)
    if (!entities.length && index) related.push(sample[0])
    const keys = ['id · PK']
    for (const other of related) {
      const field = other.name.toLowerCase() + '_id'
      keys.push(field + ' · FK')
      edges.push({ source: entry.name, target: other.name, label: field + ' → id' })
    }
    const fields = [...keys, ...entry.fields]
    const role = entry.title || 'Пример таблицы'
    return { ...entry, id: entry.name, role, fields }
  })
  const origin = entities.length ? 'Понятия из domain.md' : 'Пример структуры'
  const note = origin + ' · ключи и связи условные, нет привязки к SQL'
  return { nodes, edges, tables: true, note }
}

export function databaseDetail({ tables, entities }, unit, model, functions = []) {
  const databases = model.nodes.filter((node) => node.kind === 'database')
  const owned = tables.filter((table) => table.unit === unit.id)
  const selected = databases.length === 1 ? tables : owned
  if (!selected.length) {
    return resourceOperations(unit, functions) || draftSchema(entities)
  }
  const unique = new Map(selected.map((table) => [table.name.toLowerCase(), table]))
  return sqlView([...unique.values()])
}

const examples = {
  queue: [
    ['Конверт', ['messageId · UUID', 'routingKey · String'], 'Доставка'],
    ['Сообщение', ['type · String', 'payload · JSON'], 'Обработка'],
    ['Подтверждение', ['messageId · UUID', 'status · ACK / NACK']],
  ],
  cache: [
    ['Ключ', ['namespace · String', 'recordId · ID'], 'Поиск'],
    ['Значение', ['payload · JSON', 'ttl · секунды']],
  ],
  external: [
    ['Запрос', ['method · String', 'path · URL', 'body · JSON'], 'Вызов API'],
    ['Ответ', ['status · Integer', 'body · JSON']],
  ],
}

function resourceOperations(unit, functions) {
  const nodes = []
  const edges = []
  const labels = new Set()
  for (const fn of functions) {
    const operations = fn.operations?.filter((op) => op.to === unit.id)
    if (!operations?.length) continue
    nodes.push(methodNode(fn, true))
    for (const { reverse, label } of operations) {
      labels.add(label)
      const source = reverse ? unit.id : fn.id
      const target = reverse ? fn.id : unit.id
      edges.push({ source, target, label })
    }
  }
  if (!nodes.length) return null
  nodes.push({ ...unit, role: unit.tech || 'Ресурс', fields: [...labels] })
  return { nodes, edges, note: 'Из кода · обращения к ресурсу' }
}

export function resourceDetail(unit, functions) {
  const actual = resourceOperations(unit, functions)
  if (actual) return actual
  const members = functions.filter((fn) => fn.unit === unit.id)
  if (members.length) return implementation({ members }, functions)
  const rows = examples[unit.kind]
  const nodes = rows.map(([name, fields]) => ({
    id: name,
    name,
    fields,
    role: unit.tech || unit.name,
  }))
  const edges = rows.slice(1).map(([target], index) => ({
    source: rows[index][0],
    target,
    label: rows[index][2],
  }))
  return { nodes, edges, note: 'Пример структуры сообщения и связей' }
}
