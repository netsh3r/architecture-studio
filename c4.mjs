import { kinds } from './model.mjs'
import { isResource } from './details.mjs'
const groups = {
  orders: [
    [
      'Оформление заказа',
      'Обогащает заказ, проверяет остаток и сохраняет событие.',
      'placeOrder',
      'enrich',
      'checkOrder',
    ],
    ['Входной контракт', 'Расшифровывает поля и создаёт OrderDTO.', 'decryptOrder', 'toDTO'],
    ['Ответ и публикация', 'Возвращает HTTP-ответ и передаёт событие в очередь.', 'respond'],
  ],
  web: [
    ['Форма заказа', 'Отправляет запрос и получает результат.', 'submitOrder'],
    ['Защита данных', 'Шифрует поля публичным ключом.', 'encryptOrder'],
  ],
  notify: [['Обработчик события', 'Готовит текст уведомления о заказе.', 'receive']],
}
function componentKey({ file }) {
  const folder = file.split('/').slice(0, -1).join('/')
  const generic = /(^|\/)(src|lib|app|main|client|server|web|api|backend|frontend)$/
  return folder && !generic.test(folder) ? folder : file
}

function methodName(signature) {
  return signature.split('(')[0].trim()
}

export function components(unit, functions, c4) {
  const own = functions.filter((f) => f.unit === unit && f.id !== 'orders.stopBefore')
  const specs = c4?.components.filter((p) => p.unit === unit) || []
  if (specs.length) {
    const mapped = new Set(specs.flatMap((part) => part.functions.map(methodName)))
    const remaining = own.filter((fn) => !mapped.has(fn.name))
    const inferred = components(unit, remaining)
    const groupsById = new Map(inferred.map((part) => [part.id, part]))
    const planned = specs.map((part) => {
      const group = groupsById.get(part.origin)
      groupsById.delete(part.origin)
      const methods = new Set(part.functions.map(methodName))
      const assigned = own.filter((fn) => methods.has(fn.name))
      return {
        ...part,
        id: '@part:' + part.id,
        members: [...(group?.members || []), ...assigned],
      }
    })
    return [...planned, ...groupsById.values()]
  }
  if (own[0]?.file)
    return [...Map.groupBy(own, componentKey)].map(([file, members]) => ({
      id: '@part:' + file,
      name: file.split('/').pop(),
      description: file + ' · элементов кода ' + members.length,
      members,
    }))
  const defaults = Object.hasOwn(groups, unit) ? groups[unit] : []
  const definitions = defaults.map(([name, description, ...keys], i) => ({
    id: String(i),
    name,
    description,
    functions: keys,
  }))
  const parts = definitions.map((p) => ({
    ...p,
    id: '@part:' + p.id,
    members: p.functions.map((k) => own.find((f) => f.name === k)).filter(Boolean),
  }))
  const rest = own.filter((f) => !parts.some((p) => p.members.includes(f)))
  if (rest.length)
    parts.push({
      id: '@module',
      name:
        unit === 'db' ? 'Репозиторий заказов' : unit === 'events' ? 'Адаптер RabbitMQ' : unit + '.mjs',
      description:
        unit === 'db'
          ? 'Читает каталог и записывает события в SQLite.'
          : unit === 'events'
            ? 'Публикует и получает сообщения через AMQP.'
            : 'Функции модуля ' + unit,
      members: rest,
    })
  return parts.filter((p) => p.members.length || p.links)
}
const verbs = {
  'web:orders': 'Оформляет заказ',
  'mobile:orders': 'Оформляет заказ',
  'orders:db': 'Читает и пишет',
  'orders:events': 'Публикует событие',
  'events:notify': 'Передаёт событие',
}
export function indexedModel(model, source) {
  if (!model || !source) return model
  const known = new Set(model.nodes.map((node) => node.id))
  const key = (edge) => JSON.stringify([edge.source, edge.target, edge.label])
  const linked = new Set(model.edges.map(key))
  return {
    ...model,
    nodes: [...model.nodes, ...source.nodes.filter((node) => !known.has(node.id))],
    edges: [...model.edges, ...source.edges.filter((edge) => !linked.has(key(edge)))],
  }
}

export function architectureView(m, functions, level, unit) {
  const nodes = [],
    edges = [],
    clients = m.nodes.filter((n) => ['client', 'mobile'].includes(n.kind)),
    delivery = m.nodes.some((n) => n.id === 'orders') && clients.some((n) => n.id === 'web')
  const linked = new Set()
  const link = (source, target, label) => {
    if (!source || !target || source === target) return
    const key = JSON.stringify([source, target, label])
    if (linked.has(key)) return
    linked.add(key)
    edges.push({ source, target, label })
  }
  const indexed = new Set(functions.filter((fn) => fn.file).map((fn) => fn.unit))
  const hasCode = (node) =>
    !indexed.size || indexed.has(node.id) || m.c4?.components.some((part) => part.unit === node.id)
  function nextLevel(node) {
    if (isResource(node)) return 4
    return hasCode(node) ? 3 : 0
  }
  const box = (n) => ({
    ...n,
    role: [kinds[n.kind], n.tech].filter(Boolean).join(' · '),
    inside: n.kind !== 'external',
    open: nextLevel(n),
  })
  const people =
    m.c4?.people ??
    (clients.length
      ? [
          {
            name: delivery ? 'Покупатель' : 'Пользователь',
            description: delivery
              ? 'Выбирает товары и следит за заказом.'
              : 'Работает через клиентские приложения.',
            action: delivery ? 'Оформляет заказ' : 'Использует систему',
            uses: clients.map((n) => n.id),
          },
        ]
      : [])
  if (level < 3)
    people.forEach((p, i) => nodes.push({ ...p, id: '@person' + i, kind: 'person', role: 'Человек' }))
  if (level === 1) {
    nodes.push(
      {
        id: '@system',
        name: m.title,
        kind: 'system',
        role: 'Программная система',
        description:
          m.c4?.description ||
          (delivery
            ? 'Принимает заказы и сообщает покупателю об их статусе.'
            : m.nodes.find((n) => n.kind === 'service')?.description),
        open: 2,
      },
      ...m.nodes.filter((n) => n.kind === 'external').map(box),
    )
    people.forEach((p, i) => link('@person' + i, '@system', p.action))
    const context = (id) => (nodes.some((n) => n.id === id) ? id : '@system')
    for (const e of m.edges) link(context(e.source), context(e.target), e.label || 'Взаимодействует')
  } else if (level === 2) {
    nodes.push(...m.nodes.map(box))
    people.forEach((p, i) => {
      for (const c of m.nodes.filter((n) => p.uses.includes(n.id)))
        link(
          '@person' + i,
          c.id,
          m.c4 ? p.action : c.kind === 'mobile' ? 'Через телефон' : 'Через браузер',
        )
    })
    for (const e of m.edges)
      link(
        e.source,
        e.target,
        indexed.size
          ? e.label
          : [verbs[e.source + ':' + e.target] || 'Передаёт данные', e.label]
              .filter(Boolean)
              .join(' · '),
      )
  } else if (unit) {
    const functionNames = new Map(functions.map((fn) => [fn.id, fn.name]))
    const parts = components(unit, functions, m.c4)
    const partByFunction = new Map()
    for (const part of parts) {
      for (const fn of part.members) partByFunction.set(fn.id, part.id)
    }
    const owner = (id) => partByFunction.get(id)
    nodes.push(
      ...parts.map((p) => ({
        ...p,
        kind: 'part',
        role:
          'Компонент · ' + (p.members.length ? p.members[0].language || 'JavaScript' : 'Запланирован'),
        inside: true,
        open: 4,
      })),
    )
    for (const p of parts) for (const e of p.links || []) link(p.id, '@part:' + e.to, e.label)
    const outside = new Set()
    if (indexed.size) {
      for (const fn of functions) {
        if (fn.unit === unit || !m.nodes.some((node) => node.id === fn.unit)) continue
        for (const operation of fn.operations ?? []) {
          const target = owner(operation.next)
          if (!target) continue
          outside.add(fn.unit)
          link(fn.unit, target, operation.label)
        }
      }
    }
    const demoEdges = indexed.size ? [] : m.edges.filter((edge) => edge.target === unit && parts.length)
    for (const e of demoEdges) {
      const targets = functions
        .filter((f) => f.unit === e.source)
        .flatMap((f) => f.calls.map(owner))
        .filter(Boolean)
      outside.add(e.source)
      for (const to of targets.length ? targets : [parts[0].id])
        link(e.source, to, e.label || 'Вызывает')
    }
    for (const part of parts) {
      for (const member of part.members) {
        for (const operation of member.operations ?? []) {
          const to = operation.to
          if (unit === to || !m.nodes.some((node) => node.id === to)) continue
          outside.add(to)
          if (operation.reverse) link(to, part.id, operation.label)
          else link(part.id, to, operation.label)
        }
      }
    }
    for (const p of parts)
      for (const f of p.members)
        for (const id of f.calls) {
          const [to, fallback] = id.split('.')
          if (to !== unit && f.operations?.some((op) => op.next === id)) continue
          const name = functionNames.get(id) ?? fallback
          if (to !== unit && m.nodes.some((n) => n.id === to)) outside.add(to)
          link(p.id, to === unit ? owner(id) : outside.has(to) ? to : null, name + '()')
        }
    if (unit === 'web' && owner('web.submitOrder'))
      for (const e of m.edges.filter((e) => e.source === unit && e.target === 'orders')) {
        outside.add(e.target)
        link(owner('web.submitOrder'), e.target, e.label || 'Отправляет заказ')
      }
    nodes.push(...m.nodes.filter((n) => outside.has(n.id)).map((n) => ({ ...box(n), inside: false })))
  }
  return {
    nodes,
    edges,
    boundary: level === 2 ? m.title : level === 3 ? m.nodes.find((n) => n.id === unit)?.name : null,
  }
}
