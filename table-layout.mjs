import { connectedOrder, relatedParts } from './component-layout.mjs'
import { routeBetween } from './routing.mjs'

export function columnInfo(field) {
  const [name, ...tags] = field.split(' · ')
  const keys = tags.filter((tag) => tag === 'PK' || tag === 'FK')
  const type = tags.filter((tag) => !keys.includes(tag) && tag !== 'NOT NULL').join(' · ')
  return { name, type, keys, required: tags.includes('NOT NULL') }
}

export function tableOverview(view, focus) {
  const neighbors = relatedParts(view.nodes, view.edges)
  const center = view.nodes.find((node) => node.id === focus)?.id
  const loose = view.nodes.filter((node) => !neighbors.has(node.id) && !node.id.startsWith('@plan:'))
  const canFold = view.nodes.length > 8 && neighbors.size > 0 && loose.length > 0
  let { nodes, edges } = view
  if (center) {
    const ids = new Set([center, ...(neighbors.get(center) || [])])
    nodes = nodes.filter((node) => ids.has(node.id))
    edges = edges.filter((edge) => edge.source === center || edge.target === center)
  } else if (canFold && focus !== '*') {
    nodes = nodes.filter((node) => neighbors.has(node.id) || node.id.startsWith('@plan:'))
  }
  return { ...view, nodes, edges, center, canFold, hidden: loose.length }
}

function tableLinks(nodes, edges) {
  const boxes = nodes.map(({ id, x, y, width, height }) => ({ id, x, y, w: width / 2, h: height / 2 }))
  const index = new Map(boxes.map((box) => [box.id, box]))
  const pairs = Map.groupBy(edges, (edge) => JSON.stringify([edge.source, edge.target].sort()))
  return [...pairs.values()].flatMap((links) =>
    links.map((edge, i) => {
      const from = index.get(edge.source)
      const to = index.get(edge.target)
      const shift = (i - (links.length - 1) / 2) * 24
      if (from === to) {
        const x = from.x + from.w
        const y = from.y + shift
        const path = 'M' + x + ' ' + (y - 10) + 'h22v20h-22'
        return { ...edge, path }
      }
      const data = { shift, boxes, detour: 16 }
      const [path] = routeBetween(from, to, { ...edge, data })
      return { ...edge, path }
    }),
  )
}

export function tableDiagram(view, groups, available) {
  const narrow = available < 900
  const phone = available < 590
  const neighbors = relatedParts(view.nodes, view.edges)
  const order = connectedOrder(neighbors)
  for (const { id } of view.nodes) if (!neighbors.has(id)) order.push(id)
  const columns = Math.min(narrow ? 2 : Infinity, Math.ceil(Math.sqrt(order.length)))
  const rows = Math.ceil(order.length / columns)
  const hub = view.center || order[0]
  if (neighbors.has(hub)) {
    order.splice(order.indexOf(hub), 1)
    const position = narrow ? 0 : Math.floor(columns / 2)
    order.splice(position, 0, hub)
  }
  const byId = new Map(view.nodes.map((node) => [node.id, node]))
  const width = phone ? 174 : 280
  const characters = phone ? 15 : 19
  const lines = Math.max(...view.nodes.map((node) => Math.ceil(node.name.length / characters)))
  const height = 152 + (lines - 1) * 22
  const dx = width + (phone ? 44 : 94)
  const margin = phone ? 24 : 32
  const dy = height + 76
  const nodes = order.map((id, i) => {
    const table = byId.get(id)
    const fields = table.fields.map(columnInfo)
    fields.sort((a, b) => Number(!!b.keys.length) - Number(!!a.keys.length))
    const row = Math.floor(i / columns)
    const slot = i % columns
    const column = row % 2 ? columns - 1 - slot : slot
    const x = margin + column * dx + width / 2
    const y = 38 + row * dy + height / 2
    return { ...table, x, y, width, height, preview: fields.slice(0, 3) }
  })
  return {
    nodes,
    links: tableLinks(nodes, groups.single),
    width: (columns - 1) * dx + width + margin * 2,
    height: rows * dy + 20,
  }
}
