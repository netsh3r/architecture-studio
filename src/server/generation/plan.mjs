const resources = new Set(['database', 'queue', 'cache'])
const outside = new Set(['person', 'external'])
const planned = (node) => ({ ...node, id: '@plan:' + node.id })

export function architectureOf(model) {
  const layers = model.plans || []
  const canvas = layers.find((layer) => layer.scope === '@canvas:')
  const context = layers.find((layer) => layer.scope === '@canvas:@context')
  // Отдельно спроектированные системы заменяют черновую разбивку из анализа документов.
  const refs = new Set(context?.edges.flatMap((edge) => [edge.source, edge.target]))
  const designed = canvas?.nodes.some((node) => node.systemId || refs.has('@plan:' + node.id))
  const nodes = designed
    ? canvas.nodes.map(planned)
    : [...model.nodes, ...(canvas?.nodes || []).map(planned)]
  const edges = designed ? canvas.edges : [...model.edges, ...(canvas?.edges || [])]
  const parts = []
  for (const node of nodes) {
    const scope = '@canvas:@components:' + node.id
    const detail = layers.find((layer) => layer.scope === scope)
    if (detail?.nodes.length) {
      parts.push(...detail.nodes.map((part) => ({ ...planned(part), unit: node.id })))
    } else {
      parts.push(...(model.c4?.components || []).filter((part) => part.unit === node.id))
    }
  }
  const details = layers.filter((layer) => layer !== canvas && layer !== context)
  return {
    title: model.title,
    nodes,
    edges,
    parts,
    context,
    details,
    scenarios: model.scenarios,
  }
}

function linksFor(owner, visible, { edges, context, details = [] }) {
  if (!owner) return [...edges, ...(context?.edges || [])]
  const layer = details.find((item) => item.scope === '@canvas:@components:' + owner)
  if (layer?.nodes.length) return layer.edges
  return visible.flatMap(({ id, links = [] }) =>
    links.map(({ to, label }) => ({ source: id, target: to, label })),
  )
}

function scopeFor(step, architecture) {
  const { nodes, parts, context } = architecture
  const owner = step.owner?.id
  const systems = [...nodes, ...(context?.nodes || []).map(planned)]
  const visible = owner ? parts.filter((part) => part.unit === owner) : systems
  const names = new Map(systems.map((node) => [node.id, node.name]))
  for (const node of visible) names.set(node.id, node.name)
  const links = linksFor(owner, visible, architecture)
  const targets = visible.filter((node) => {
    if (step.focus) return step.focus === node.id
    if (step.id === 'storage') return resources.has(node.kind)
    return step.id === 'base' && !outside.has(node.kind)
  })
  const ids = new Set(targets.map((node) => node.id))
  const all = ['contracts', 'flows'].includes(step.id)
  const routes = links
    .filter(({ source, target }) => all || ids.has(source) || ids.has(target))
    .map(({ source, target, label }) => ({
      source,
      target,
      from: names.get(source) || source,
      to: names.get(target) || target,
      label,
    }))
  const included = new Set([...ids, ...routes.flatMap((link) => [link.source, link.target])])
  const scopeNodes = new Map([...systems, ...visible].map((node) => [node.id, node]))
  const diagram = [...scopeNodes.values()]
    .filter((node) => included.has(node.id))
    .map(({ id, name, kind, tech }) => ({ id, name, kind: kind || 'component', tech }))
  return {
    targets: targets.map(({ id, name, tech, description }) => ({
      id,
      name,
      tech,
      description,
    })),
    diagram,
    routes,
  }
}

export function buildStages(architecture) {
  const { nodes, edges, parts, context } = architecture
  const step = (id, name, goal, focus, owner) => ({ id, name, goal, focus, owner })
  const stages = [
    step(
      'base',
      'Основа проекта',
      'Зафиксировать версии и зависимости, разделить настройки приложений и описать локальный запуск. Прикладные функции добавим позже.',
    ),
  ]
  if (nodes.some((node) => resources.has(node.kind))) {
    stages.push(
      step(
        'storage',
        'Хранилища и сервисы',
        'Подготовить локальные ресурсы, подключения и проверку доступности.',
      ),
    )
  }
  if (edges.length || context?.edges.length) {
    stages.push(
      step(
        'contracts',
        'Контракты',
        'Согласовать форматы данных, границы обмена и ошибки между системами.',
      ),
    )
  }
  const apps = nodes.filter((node) => !outside.has(node.kind) && !resources.has(node.kind))
  for (const app of apps) {
    const detailed = parts.some((part) => part.unit === app.id && !outside.has(part.kind))
    const goal = detailed
      ? 'Подготовить точку входа, подключение компонентов и проверку запуска.'
      : 'Реализовать поведение системы по требованиям и проверить его тестами.'
    stages.push(step('app/' + app.id, app.name, goal, app.id))
  }
  for (const part of parts) {
    const app = apps.find((node) => node.id === part.unit)
    if (!app || outside.has(part.kind)) continue
    const id = 'part/' + app.id + '/' + part.id
    const goal = 'Реализовать этот компонент C3 и проверить его поведение.'
    stages.push(step(id, part.name, goal, part.id, { id: app.id, name: app.name }))
  }
  stages.push(
    step(
      'flows',
      'Проверка сценариев',
      'Добавить сквозные тесты для успешных сценариев и отказов.',
    ),
  )
  return stages.map((item) => ({ ...item, scope: scopeFor(item, architecture) }))
}
