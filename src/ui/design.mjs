import { chain, makeNode, edgeKey } from '../shared/graph.mjs'
import { kinds, validate } from '../shared/model.mjs'

export const designLevels = [
  {
    name: 'Контекст',
    level: 'C1',
    hint: 'Кто пользуется системой и с чем она связана?',
    example: 'Покупатель → Магазин → Банк',
  },
  {
    name: 'Контейнеры',
    level: 'C2',
    hint: 'Какие приложения и хранилища находятся внутри?',
    example: 'Сайт → API → PostgreSQL',
  },
  {
    name: 'Компоненты',
    level: 'C3',
    hint: 'Какие части отвечают за обработку запроса?',
    example: 'Корзина → Расчёт цены → Оплата',
  },
  {
    name: 'Классы',
    level: 'C4',
    hint: 'Какие классы выполняют эту работу?',
    example: 'OrderService → OrderRepository',
  },
  {
    name: 'Методы',
    level: 'C4',
    hint: 'Какие методы вызывают друг друга?',
    example: 'createOrder → saveOrder',
  },
]
export const designKey = (id) => 'kontur.design.' + id
export function newDesign(title) {
  return {
    id: crypto.randomUUID(),
    title,
    scope: 'root',
    levels: { root: { model: { title, nodes: [], edges: [] }, draft: '' } },
  }
}
export function designModel(doc, scope) {
  const saved = doc.levels[scope]
  if (saved) return saved.model
  const i = scope.lastIndexOf('/')
  const node = doc.levels[scope.slice(0, i)]?.model.nodes.find((n) => n.id === scope.slice(i + 1))
  if (!node) throw Error('Откройте существующий блок.')
  return { title: node.name, nodes: [], edges: [] }
}
export function addFlow(model, text) {
  const trimmed = text.trim()
  if (!trimmed) throw Error('Введите название или цепочку.')
  if (/→|->/.test(trimmed)) return chain(model, trimmed)
  if (trimmed.length > 64 || trimmed.includes('\n'))
    throw Error('Укажите короткое имя блока, цепочку со стрелками или воспользуйтесь ИИ.')
  if (model.nodes.some((n) => n.name.toLowerCase() === trimmed.toLowerCase()))
    throw Error('Такой блок уже есть.')
  const node = makeNode(model.nodes, 'service', trimmed)
  return validate({ ...model, nodes: [...model.nodes, { ...node, name: trimmed }] })
}
export function commitLevel(doc, scope, result, text) {
  const previous = designModel(doc, scope)
  const model = validate(result.model)
  if (!model.nodes.length) throw Error('Не получено ни одного блока.')
  if (previous.nodes.some((node) => !model.nodes.some((n) => n.id === node.id)))
    throw Error(
      'В предложении пропал существующий блок. Уточните описание, чтобы сохранить его содержимое.',
    )
  const layer = {
    model,
    draft: '',
    description: text,
    summary: result.rationale,
    history: [
      ...(doc.levels[scope]?.history || []),
      { model: previous, text, summary: doc.levels[scope]?.summary },
    ].slice(-10),
  }
  return { ...doc, levels: { ...doc.levels, [scope]: layer } }
}
export function undoLevel(doc) {
  const level = doc.levels[doc.scope]
  const last = level.history.at(-1)
  return {
    ...doc,
    levels: {
      ...doc.levels,
      [doc.scope]: {
        ...level,
        model: last.model,
        draft: level.draft || last.text,
        summary: last.summary,
        history: level.history.slice(0, -1),
      },
    },
  }
}
function projectLevel(doc, scope, depth) {
  const model = designModel(doc, scope)
  const names = new Map(model.nodes.map((n) => [n.id, n.name]))
  const first = model.edges[0]
  const system =
    depth === 0 &&
    (model.nodes.find((n) => n.name.toLowerCase() === doc.title.toLowerCase()) ||
      model.nodes.find(
        (n) =>
          n.kind === 'service' &&
          model.edges.some(
            (e) => e.target === n.id && model.edges.some((out) => out.source === n.id),
          ),
      ) ||
      model.nodes.find((n) => n.kind === 'service' && n.id === first?.target) ||
      model.nodes.find((n) => n.kind === 'service') ||
      model.nodes[0])
  const nodes = model.nodes.map((n) => {
    const isSystem = n.id === system?.id
    const kind =
      depth === 0
        ? isSystem
          ? 'system'
          : n.kind === 'client' ||
              /^(пользователь|клиент|покупатель|оператор|менеджер|администратор|user|customer)$/i.test(
                n.name,
              )
            ? 'person'
            : 'external'
        : depth === 2
          ? 'component'
          : depth === 3
            ? 'class'
            : depth === 4
              ? 'method'
              : n.kind
    const child = scope + '/' + n.id
    const expandable = depth < 4 && (depth !== 0 || isSystem)
    const caption =
      depth === 0
        ? isSystem
          ? 'Система'
          : kind === 'person'
            ? 'Участник'
            : 'Внешняя система'
        : n.tech || { component: 'Компонент', class: 'Класс', method: 'Метод' }[kind] || kinds[kind]
    return { ...n, planned: true, kind, expandable, child, caption }
  })
  const links = model.edges.map((e) => ({
    id: edgeKey(e),
    from: e.source,
    to: e.target,
    fromName: names.get(e.source),
    toName: names.get(e.target),
    type: 'PLAN',
    action: e.label || 'Связь',
    count: 1,
    refs: [],
    planned: true,
  }))
  return { nodes, links, level: designLevels[depth].level }
}
export function designView(doc) {
  const parts = doc.scope.split('/')
  const parents = []
  const trail = [{ id: 'root', name: doc.title }]
  let scope = 'root'
  let view = projectLevel(doc, scope, 0)
  for (let i = 1; i < parts.length; i++) {
    const id = parts[i]
    const node = view.nodes.find((n) => n.id === id)
    if (!node?.expandable) break
    const links = view.links.filter((e) => e.from === id || e.to === id)
    if (links.length) parents.unshift({ id, level: view.level, scope, links, name: node.name })
    scope = node.child
    trail.push({ id: scope, name: node.name })
    view = projectLevel(doc, scope, i)
  }
  const depth = trail.length - 1
  return {
    ...view,
    design: doc.id,
    parents,
    trail,
    scope,
    depth,
    levelTitle: designLevels[depth].name,
    summary:
      doc.levels[scope]?.summary ||
      'Блоков на этом уровне · ' + view.nodes.length + ' · связей · ' + view.links.length,
  }
}
