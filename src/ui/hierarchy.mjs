// Два независимых канала для навигации и предпросмотра. Отмена действует и после разбора JSON.
export function latestRequest() {
  let active
  function cancel() {
    active?.abort()
    active = undefined
  }
  async function start(task, apply, fail, finish) {
    cancel()
    const controller = new AbortController()
    active = controller
    try {
      const response = await task(controller.signal)
      if (controller === active) apply(response)
    } catch (error) {
      if (controller === active) fail(error.message)
    } finally {
      if (controller === active) {
        active = undefined
        finish?.()
      }
    }
  }
  return { start, cancel }
}

export function neighborhood(view, selection) {
  const index = new Map(view.nodes.map((n) => [n.id, n]))
  const weights = new Map()
  for (const link of view.links) {
    for (const id of [link.from, link.to]) {
      if (index.has(id)) weights.set(id, (weights.get(id) || 0) + link.count)
    }
  }
  const current =
    index.get(selection) ||
    view.nodes.reduce(
      (best, n) => (!best || (weights.get(n.id) || 0) > (weights.get(best.id) || 0) ? n : best),
      null,
    )
  const links = view.links.filter((e) => e.from === current?.id || e.to === current?.id)
  function peers(direction) {
    const rows = Map.groupBy(
      links.filter((e) => e[direction] !== current?.id),
      (e) => e[direction],
    )
    return Array.from(rows, ([id, edges]) => ({
      id,
      node: index.get(id),
      name: edges[0][direction + 'Name'],
      edge: edges[0],
      total: edges.reduce((sum, e) => sum + e.count, 0),
    }))
  }
  return { current, links, inputs: peers('from'), outputs: peers('to'), weights }
}

// Небольшой граф помещается целиком. Для циклов и длинных переходов остаётся вид соседей.
export function overview(view) {
  if (view.level !== 'C2' || view.nodes.length > 10 || !view.links.length) return null
  const nodes = new Map(view.nodes.map((n) => [n.id, { ...n, rows: [], incoming: 0, depth: 0 }]))
  for (const edge of view.links) {
    const from = nodes.get(edge.from),
      to = nodes.get(edge.to)
    if (!from || !to) return null
    const existing = from.rows.find((row) => row.to === to)
    if (existing) existing.count += edge.count
    else {
      from.rows.push({ to, count: edge.count })
      to.incoming++
    }
  }
  const queue = [...nodes.values()].filter((n) => !n.incoming)
  for (const n of queue)
    for (const row of n.rows) {
      row.to.depth = Math.max(row.to.depth, n.depth + 1)
      if (!--row.to.incoming) queue.push(row.to)
    }
  if (queue.length !== nodes.size) return null
  const columns = Array.from(Map.groupBy(queue, (n) => n.depth).values())
  if (columns.length > 4 || columns.some((col) => col.length > 4)) return null
  for (const col of columns)
    col.forEach((n, i) => {
      n.y = (i - (col.length - 1) / 2) * 102
    })
  if (queue.some((n) => n.rows.some((row) => row.to.depth !== n.depth + 1))) return null
  return columns
}
