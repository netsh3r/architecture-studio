import { edgeKey } from '../shared/graph.mjs'

export const plannedLinkId = (edge) => 'planned:' + edgeKey(edge)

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
      systemId: n.systemId,
      kind: n.kind || kind,
      description: n.description,
      planned: true,
      expandable: expandable?.(n),
    }))
  const visible = [...view.nodes, ...additions]
  const names = new Map(visible.map((n) => [n.id, n.name]))
  const extra = plannedLinks(edges, names, view.links)
  return { ...view, nodes: visible, links: [...view.links, ...extra] }
}

function plannedLinks(edges, names, existing = []) {
  return edges
    .filter(
      (e) =>
        names.has(e.source) &&
        names.has(e.target) &&
        !existing.some((l) => l.from === e.source && l.to === e.target && l.action === e.label),
    )
    .map((e) => ({
      id: plannedLinkId(e),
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
  if (!plan || view.systemId) return view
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

// Связь C1 может вести прямо к приложению из C2 без второй копии его описания.
export function plannedContext(map, applications) {
  const plan = map.plan?.details.find((part) => part.scope === '@canvas:@context')
  if (!plan?.edges.length) return map.context
  const refs = new Set(plan.edges.flatMap(({ source, target }) => [source, target]))
  const kinds = ['mobile', 'client', 'native', 'service', 'worker']
  const systems = applications.nodes.filter(
    (n) => n.planned && refs.has(n.id) && kinds.includes(n.kind),
  )
  if (!systems.length) return map.context

  const ids = new Set(systems.map((n) => n.id))
  // Общая граница остаётся, если к ней ещё ведут связи из кода или плана.
  const keepRoot = refs.has('@system') || map.context.links.length || map.plan.edges.length
  const nodes = map.context.nodes.filter((n) => keepRoot || n.id !== '@system')
  return {
    ...map.context,
    nodes: [...nodes, ...systems.map((n) => ({ ...n, contextSystem: true, expandable: true }))],
    links: [
      ...map.context.links,
      ...applications.links.filter((l) => ids.has(l.from) && ids.has(l.to)),
    ],
  }
}

export const componentScope = (id) => '@components:' + id

export function componentPlan(map, id) {
  const scope = '@canvas:' + componentScope(id)
  return map.plan?.details.find((part) => part.scope === scope && part.nodes.length)
}

export function systemLevel(map, applications, system) {
  const detail = componentPlan(map, system.id)
  const nodes = applications.nodes
    .filter((n) => n.id === system.id || n.systemId === system.id)
    .map((node) => {
      if (!detail || node.id !== system.id) return node
      return { ...node, expandable: true, child: componentScope(system.id) }
    })
  const ids = new Set(nodes.map((n) => n.id))
  return {
    ...applications,
    scope: system.id,
    systemId: system.id,
    trail: [applications.trail[0], { id: system.id, name: system.name }],
    nodes,
    links: applications.links.filter((l) => ids.has(l.from) && ids.has(l.to)),
  }
}

export const systemBoundaryId = (id) => '@boundary:' + id

function componentBindings(details, nodes) {
  const names = new Map([...nodes].map(([id, node]) => [id, node.name]))
  const refined = new Set()
  const bindings = new Map()
  for (const detail of details) {
    const local = new Set(detail.nodes.map((node) => node.id))
    for (const link of plannedLinks(detail.edges, names)) {
      const outgoing = local.has(link.from)
      const incoming = local.has(link.to)
      if (outgoing === incoming) continue
      // Уточняем только ту же операцию с тем же направлением на границе C2.
      refined.add(
        plannedLinkId({
          source: outgoing ? detail.systemId : link.from,
          target: incoming ? detail.systemId : link.to,
          label: link.action,
        }),
      )
      bindings.set(link.id, link)
    }
  }
  return { bindings, refined }
}

export function systemCanvas(context, applications, view, systems, details = []) {
  const inside = new Map()
  const owners = new Map()
  const sections = [...systems, ...details]
  for (const system of sections) {
    for (const node of system.nodes) {
      inside.set(node.id, node)
      owners.set(node.id, system.scope)
    }
  }
  const outside = new Map(context.nodes.filter((n) => !inside.has(n.id)).map((n) => [n.id, n]))
  const links = new Map(context.links.map((l) => [l.id, l]))
  for (const link of applications.links) {
    if (owners.get(link.from) === owners.get(link.to)) continue
    links.set(link.id, link)
  }
  // Связи выбранной системы клиент уже получает в view.links.
  for (const system of sections) {
    if (system.scope === view.scope) continue
    for (const link of system.links) links.set(link.id, link)
  }
  const endpoints = new Set([...links.values()].flatMap((l) => [l.from, l.to]))
  for (const node of applications.nodes) {
    if (inside.has(node.id) || outside.has(node.id)) continue
    if (endpoints.has(node.id)) outside.set(node.id, node)
  }
  const names = new Map([...outside, ...inside])
  const { bindings, refined } = componentBindings(details, names)
  for (const id of refined) links.delete(id)
  for (const [id, link] of bindings) links.set(id, link)
  const levels = sections.map((system) => ({
    id: system.level === 'C3' ? system.systemId : systemBoundaryId(system.scope),
    key: system.scope,
    scope: system.level === 'C3' ? system.systemId : '@context',
    kind: inside.get(system.systemId).kind,
    name: system.trail.at(-1).name,
    level: system.level,
    current: system.scope === view.scope,
    nodes: system.scope === view.scope ? undefined : system.nodes,
  }))
  return {
    levels,
    refined: [...refined],
    surroundings: [...outside.values()],
    links: [...links.values()].map((l) => ({
      ...l,
      fromName: names.get(l.from)?.name || l.fromName,
      toName: names.get(l.to)?.name || l.toName,
    })),
  }
}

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
