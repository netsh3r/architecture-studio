export function relatedParts(nodes, edges) {
  const inside = new Set(nodes.map((node) => node.id))
  const neighbors = new Map()
  function add(id, peer) {
    if (!inside.has(id)) return
    if (!neighbors.has(id)) neighbors.set(id, new Set())
    if (inside.has(peer)) neighbors.get(id).add(peer)
  }
  for (const { source, target } of edges) {
    add(source, target)
    add(target, source)
  }
  return neighbors
}

export function connectedOrder(neighbors) {
  const starts = [...neighbors.keys()].sort((a, b) => neighbors.get(b).size - neighbors.get(a).size)
  const visited = new Set()
  for (const start of starts) {
    if (visited.has(start)) continue
    const queue = [start]
    visited.add(start)
    for (const id of queue) {
      for (const peer of neighbors.get(id)) {
        if (visited.has(peer)) continue
        visited.add(peer)
        queue.push(peer)
      }
    }
  }
  return [...visited]
}

function placeRows(ids, positions, fixed, top, dx, dy, snake) {
  const columns = Math.max(1, Math.ceil(Math.sqrt(ids.length * 0.9)))
  let slot = 0
  for (const id of ids) {
    while (true) {
      const row = Math.floor(slot / columns)
      const index = slot % columns
      // На повороте цепочка продолжается под последним блоком предыдущего ряда.
      const column = snake && row % 2 ? columns - index - 1 : index
      const x = 24 + column * dx
      const y = top + row * dy
      slot++
      if (fixed.has(id)) break
      const taken = fixed
        .values()
        .some((node) => Math.abs(node.x - x) < 240 && Math.abs(node.y - y) < 144)
      if (taken) continue
      positions.set(id, { x, y })
      break
    }
  }
  return top + Math.ceil(slot / columns) * dy
}

export function compactLayout(nodes, edges) {
  const neighbors = relatedParts(nodes, edges)
  const connected = connectedOrder(neighbors)
  const loose = nodes.filter((node) => !neighbors.has(node.id)).map((node) => node.id)
  loose.sort((a, b) => a.localeCompare(b))
  const fixed = new Map(nodes.filter((n) => n.x != null && n.y != null).map((n) => [n.id, n]))
  const positions = new Map()
  const bottom = placeRows(connected, positions, fixed, 24, 308, 176, true)
  placeRows(loose, positions, fixed, bottom + 32, 252, 128, false)
  return nodes.map((node) => (fixed.has(node.id) ? node : { ...node, ...positions.get(node.id) }))
}
