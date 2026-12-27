import { z } from 'zod'

// В браузере политика безопасности запрещает компиляцию проверок через new Function.
if (typeof window !== 'undefined') z.config({ jitless: true })

export const kinds = {
  client: 'Веб-клиент',
  mobile: 'Приложение',
  native: 'Нативное приложение',
  service: 'Сервис',
  database: 'База данных',
  queue: 'Очередь',
  worker: 'Обработчик',
  library: 'Библиотека',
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
  // Связь между блоками обозначает взаимодействие, владение задаём отдельно.
  systemId: str(4096).optional(),
  name: str(64),
  description: z.string().max(2000),
  kind: z.enum([...Object.keys(kinds), 'person', 'component', 'class', 'method']).optional(),
})
const plan = z.strictObject({
  scope: str(2048),
  showComponents: z.array(id).max(250).optional(),
  labels: z
    .array(z.strictObject({ id: str(4096), name: str(64), description: str(2000) }))
    .max(250)
    .optional(),
  nodes: z.array(plannedBlock).max(250),
  edges: z
    .array(z.strictObject({ source: str(4096), target: str(4096), label: z.string().max(64) }))
    .max(1000),
})
const citation = z.strictObject({ file: str(1024), line: z.number().int().positive() })
const scenarioParty = z.union([id, z.literal('@initiator')])
const outcome = z.strictObject({
  result: str(280),
  evidence: citation.nullable(),
})
const scenario = z.strictObject({
  id,
  name: str(72),
  initiator: str(64),
  trigger: str(180),
  steps: z
    .array(
      z.strictObject({
        source: scenarioParty,
        target: scenarioParty,
        action: str(160),
        evidence: citation.nullable(),
      }),
    )
    .min(1)
    .max(14),
  outcome,
  exceptions: z.array(outcome.extend({ condition: str(140) })).max(2),
})
const scenarios = z.array(scenario).max(6)
const sourcedNode = base.shape.nodes.element.extend({
  sources: z.array(citation).max(12).optional(),
})
const shape = base.extend({
  // Лимиты ответа генератора не должны обрезать карту, построенную по исходникам.
  nodes: z.array(sourcedNode),
  edges: z.array(base.shape.edges.element),
  c4: architecture.optional(),
  exclusions: z
    .array(
      z.strictObject({
        unit: id.optional(),
        key: str(8192),
      }),
    )
    .optional(),
  plans: z.array(plan).max(500).optional(),
  scenarios: scenarios.optional(),
})
export const { $schema, ...schema } = z.toJSONSchema(base)
export const { $schema: scenarioDialect, ...scenarioSchema } = z.toJSONSchema(scenarios.nullable())

function validateScenarios(scenarios, nodes) {
  const keys = new Set()
  for (const { id, name, steps } of scenarios) {
    if (keys.has(id)) throw Error('Повтор сценария · ' + name)
    keys.add(id)
    const initiator = steps[0].source
    // Участник может обратиться к нескольким блокам или ответить после обращения к соседнему блоку.
    const reached = new Set(nodes.has(initiator) || initiator === '@initiator' ? [initiator] : [])
    for (const { source, target } of steps) {
      const returnsToInitiator =
        target === '@initiator' && target === initiator && source !== target
      const knownTarget = nodes.has(target) || returnsToInitiator
      if (!reached.has(source) || !knownTarget) {
        throw Error('Проверьте участников сценария «' + name + '» · ' + source + ' → ' + target)
      }
      reached.add(target)
    }
  }
}

export function retainScenarios(model, scenarios = model.scenarios) {
  if (!scenarios) return model
  const ids = new Set(model.nodes.map((node) => node.id))
  const retained = scenarios.filter(({ steps }) =>
    steps.every(({ source, target }) =>
      [source, target].every((party) => party === '@initiator' || ids.has(party)),
    ),
  )
  return { ...model, scenarios: retained }
}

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
  validateScenarios(model.scenarios || [], ids)
  return model
}
