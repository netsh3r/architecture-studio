import { validate } from './model.mjs'

function same(a, b) {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => same(a[key], b[key]))
}

function choose(base, draft, current, name) {
  if (same(base, draft)) return current
  if (same(base, current) || same(draft, current)) return draft
  throw Error('Конфликт изменений · ' + name + '. Сохраните копию перед отменой.')
}

function mergeNode(base, draft, current) {
  const name = current?.name || draft?.name || base.name
  if (!base || !draft || !current) return choose(base, draft, current, name)
  const node = { ...current }
  for (const key of Object.keys(draft)) {
    node[key] = choose(base[key], draft[key], current[key], name + ' · ' + key)
  }
  return node
}

function combine([base, draft, current], resolve) {
  const keys = new Set([...current.keys(), ...draft.keys()])
  return Array.from(keys, (key) =>
    resolve(base.get(key), draft.get(key), current.get(key), key),
  ).filter(Boolean)
}

export function reconcile(base, draft, current) {
  if (same(base, current)) return validate(draft)
  const versions = [base, draft, current]
  const nodes = versions.map((m) => new Map(m.nodes.map((node) => [node.id, node])))
  const edges = versions.map((m) => Map.groupBy(m.edges, (e) => e.source + ' → ' + e.target))
  const c4 = choose(base.c4, draft.c4, current.c4, 'C4')
  const exclusions = choose(
    base.exclusions,
    draft.exclusions,
    current.exclusions,
    'Исключения карты',
  )
  const plans = versions.map((m) => new Map(m.plans?.map((plan) => [plan.scope, plan])))
  const merged = combine(plans, choose)
  const scenarios = versions.map((m) => new Map(m.scenarios?.map((item) => [item.id, item])))
  const paths = combine(scenarios, choose)
  return validate({
    title: choose(base.title, draft.title, current.title, 'Название'),
    nodes: combine(nodes, mergeNode),
    edges: combine(edges, choose).flat(),
    ...(c4 && { c4 }),
    ...(exclusions && { exclusions }),
    ...(merged.length && { plans: merged }),
    ...(versions.some((m) => m.scenarios) && { scenarios: paths }),
  })
}
