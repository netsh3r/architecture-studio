import { z } from 'zod'
export const kinds = {
  client: 'Веб-клиент',
  mobile: 'Приложение',
  service: 'Сервис',
  database: 'База данных',
  queue: 'Очередь',
  worker: 'Обработчик',
  cache: 'Кэш',
  external: 'Внешняя система',
}
const str = (size) => z.string().max(size).regex(/\S/, 'Введите название')
const id = z
  .string()
  .regex(
    /^[a-z][a-z0-9_-]{0,47}$/,
    'Используйте строчные латинские буквы, цифры, дефис или подчёркивание',
  )
const coordinate = z.number().min(-50000).max(50000)
const architecture = z.strictObject({
  description: str(600),
  people: z
    .array(
      z.strictObject({ name: str(64), description: str(300), action: str(100), uses: z.array(id) }),
    )
    .max(40),
  components: z
    .array(
      z.strictObject({
        id,
        unit: id,
        origin: str(1024).optional(),
        x: coordinate.optional(),
        y: coordinate.optional(),
        name: str(64),
        description: str(400),
        functions: z.array(str(96)),
        links: z.array(z.strictObject({ to: id, label: str(80) })),
      }),
    )
    .max(500),
})
const base = z.strictObject({
  title: str(80),
  nodes: z
    .array(
      z.strictObject({
        id,
        kind: z.enum(Object.keys(kinds)),
        name: str(64),
        tech: z.string().max(64),
        description: z.string().max(2000),
        x: coordinate,
        y: coordinate,
      }),
    )
    .max(250),
  edges: z.array(z.strictObject({ source: id, target: id, label: z.string().max(64) })).max(1000),
})
const plannedBlock = z.strictObject({
  id,
  name: str(64),
  description: z.string().max(2000),
  kind: z.enum(['database', 'queue', 'cache', 'external']).optional(),
})
const plan = z.strictObject({
  scope: str(2048),
  nodes: z.array(plannedBlock).max(250),
  edges: z
    .array(z.strictObject({ source: str(4096), target: str(4096), label: z.string().max(64) }))
    .max(1000),
})
const citation = z.strictObject({ file: str(1024), line: z.number().int().positive() })
const sourcedNode = base.shape.nodes.element.extend({
  sources: z.array(citation).max(12).optional(),
})
const shape = base.extend({
  // Лимиты ответа генератора не должны обрезать карту, построенную по исходникам.
  nodes: z.array(sourcedNode),
  edges: z.array(base.shape.edges.element),
  c4: architecture.optional(),
  plans: z.array(plan).max(500).optional(),
})
export const { $schema, ...schema } = z.toJSONSchema(base)

export function validate(model) {
  const result = shape.safeParse(model)
  if (!result.success) {
    const issue = result.error.issues[0]
    throw Error('Проверьте ' + issue.path.join('.') + ' · ' + issue.message)
  }
  const keys = model.nodes.map((n) => n.id.toLowerCase())
  if (new Set(keys).size !== keys.length)
    throw Error('Идентификаторы компонентов должны быть уникальны')
  const ids = new Set(keys),
    pairs = new Set()
  for (const { source, target, label } of model.edges) {
    if (!ids.has(source) || !ids.has(target))
      throw Error('Не найден компонент связи ' + source + ' → ' + target)
    const pair = source + ':' + target + ':' + label.trim()
    if (source === target || pairs.has(pair))
      throw Error('Для другой операции укажите новую подпись · ' + source + ' → ' + target)
    pairs.add(pair)
  }
  const partIds = new Set(),
    mapped = new Set()
  for (const p of model.c4?.components || []) {
    const key = p.unit + ':' + p.id
    if (partIds.has(key)) throw Error('Повтор компонента ' + key)
    partIds.add(key)
    for (const name of p.functions) {
      const fn = p.unit + '.' + name
      if (mapped.has(fn)) throw Error('Повтор функции ' + fn)
      mapped.add(fn)
    }
  }
  for (const p of model.c4?.components || [])
    for (const e of p.links)
      if (e.to === p.id || !partIds.has(p.unit + ':' + e.to))
        throw Error('Проверьте связь компонента ' + p.name + ' → ' + e.to)
  const scopes = new Set()
  for (const plan of model.plans || []) {
    if (scopes.has(plan.scope)) throw Error('Повтор плана C4')
    scopes.add(plan.scope)
    const ids = new Set(plan.nodes.map((node) => node.id))
    if (ids.size !== plan.nodes.length) throw Error('Повтор блока в плане C4')
  }
  return model
}
