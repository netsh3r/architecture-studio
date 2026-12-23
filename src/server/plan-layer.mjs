import { edgeKey } from '../shared/graph.mjs'

// Унаследованная схема может содержать неподтверждённые гипотезы старого анализатора.
// Запоминаем их ключи при первом открытии. Новые решения видны отдельно от фактов.
export function legacyKeys(model) {
  return { nodes: model.nodes.map((n) => n.id), edges: model.edges.map(edgeKey) }
}
export function manualPlan(model, base, legacy, map) {
  const known = new Set([
    ...base.nodes.map((n) => n.id),
    ...legacy.nodes,
    ...map.units.map((n) => n.id),
  ])
  const nodes = model.nodes.filter((n) => !known.has(n.id))
  const old = new Set([...base.edges.map(edgeKey), ...legacy.edges])
  const edges = model.edges.filter((e) => !old.has(edgeKey(e)))
  const components = (model.c4?.components || []).filter(
    (n) =>
      !n.origin || !map.components.some((c) => c.id === 'component:' + n.unit + ':' + n.origin),
  )
  const details = model.plans || []
  if (nodes.length || edges.length || components.length || details.length)
    return { nodes, edges, components, details }
}

function extend(view, nodes, edges, kind, expandable) {
  const additions = nodes
    .filter((n) => !view.nodes.some((item) => item.id === n.id))
    .map((n) => ({
      id: n.id,
      name: n.name,
      kind: n.kind || kind,
      description: n.description,
      planned: true,
      expandable: expandable?.(n),
    }))
  const visible = [...view.nodes, ...additions]
  const names = new Map(visible.map((n) => [n.id, n.name]))
  const extra = edges
    .filter(
      (e) =>
        names.has(e.source) &&
        names.has(e.target) &&
        !view.links.some((l) => l.from === e.source && l.to === e.target && l.action === e.label),
    )
    .map((e) => ({
      id: 'planned:' + edgeKey(e),
      from: e.source,
      to: e.target,
      fromName: names.get(e.source),
      toName: names.get(e.target),
      type: 'PLAN',
      action: e.label || 'По плану',
      count: 1,
      planned: true,
      refs: [],
    }))
  return { ...view, nodes: visible, links: [...view.links, ...extra] }
}

export function plannedClass(map, scope) {
  if (!scope.startsWith('@plan:') || !map.plan) return
  const matches = map.plan.details.filter(
    (d) => d.scope.endsWith('/classes') && d.nodes.some((n) => '@plan:' + n.id === scope),
  )
  if (matches.length !== 1) return
  const part = matches[0]
  const root = part.scope.slice(0, -8)
  const methods = map.plan.details.find((d) => d.scope === root + '/methods/' + scope)
  if (!methods) return
  return {
    part: 'component:' + root.replace('/', ':'),
    name: part.nodes.find((n) => '@plan:' + n.id === scope).name,
    methods,
  }
}

function manualLevel(map, view) {
  const plan = map.plan
  if (!plan) return view
  const { nodes, edges, components, details } = plan
  if (view.level === 'C1') {
    const external = nodes.filter((n) => n.kind === 'external')
    const externalIds = new Set([...external, ...view.nodes].map((n) => n.id))
    const system = (id) => (externalIds.has(id) ? id : '@system')
    const outer = edges
      .map((e) => ({ ...e, source: system(e.source), target: system(e.target) }))
      .filter((e) => e.source !== e.target)
    return extend(view, external, outer)
  }
  if (view.level === 'C2')
    return extend(view, nodes, edges, 'service', (n) => components.some((c) => c.unit === n.id))
  if (view.level === 'C3') {
    const parts = components.filter((c) => c.unit === view.scope)
    const id = (k) => 'component:' + view.scope + ':' + k
    return extend(
      view,
      parts.map((c) => ({ ...c, id: id(c.origin || c.id) })),
      parts.flatMap((c) =>
        c.links.map((e) => ({
          source: id(c.origin || c.id),
          target: id(parts.find((a) => a.id === e.to)?.origin || e.to),
          label: e.label,
        })),
      ),
      'component',
      (n) => details.some((d) => d.scope.startsWith(n.id.slice(10).replace(':', '/') + '/')),
    )
  }
  if (!details.length) return view
  const part = view.trail.find((n) => n.id.startsWith('component:'))?.id
  if (!part) return view
  const root = part.slice(10).replace(':', '/')
  const unit = view.trail[2].id
  const scope =
    view.plannedMethods ||
    (view.methods
      ? root + '/methods/@type:' + JSON.stringify([unit, view.file, view.className])
      : root + '/classes')
  const current =
    details.find((d) => d.scope === scope) ??
    (!view.methods && details.find((d) => d.scope === root))
  if (!current) return view
  return extend(
    view,
    current.nodes.map((n) => ({ ...n, id: '@plan:' + n.id })),
    current.edges,
    view.methods ? 'method' : 'class',
    (n) => !view.methods && !!plannedClass(map, n.id),
  )
}

export const canvasScope = (view) => '@canvas:' + view.scope

// Подписи и предложения живут в пользовательском плане. Идентификаторы, источники
// и связи в индексе кода остаются пригодны для следующего сравнения.
export function applyCanvasPlan(view, plan) {
  if (!plan) return view
  const labels = new Map(plan.labels?.map((n) => [n.id, n]))
  const nodes = view.nodes.map((n) => {
    const label = labels.get(n.id)
    return label ? { ...n, ...label, sourceName: n.name } : n
  })
  const links = view.links.map((l) => ({
    ...l,
    fromName: labels.get(l.from)?.name || l.fromName,
    toName: labels.get(l.to)?.name || l.toName,
  }))
  return extend(
    { ...view, nodes, links },
    plan.nodes.map((n) => ({ ...n, id: '@plan:' + n.id })),
    plan.edges,
  )
}
export function withManualPlan(map, view) {
  const current = manualLevel(map, view)
  const plan = map.plan?.details.find((item) => item.scope === canvasScope(view))
  return applyCanvasPlan(current, plan)
}
