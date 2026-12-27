import { graphlib } from '@dagrejs/dagre'
import { headers } from './routing.mjs'

// Сетка проходит по свободным промежуткам между карточками и заголовками.
// Середина каждого препятствия тоже входит в оси, поэтому между соседними
// точками нельзя перескочить через узкое препятствие.
function grid(boxes, frames) {
  const xs = new Set(),
    ys = new Set()
  for (const f of frames) {
    xs.add(f.x - 16).add(f.x + f.width + 16)
    ys.add(f.y - 18).add(f.y + f.height + 18)
  }
  const obstacles = [...boxes.values(), ...headers(frames)].map((n) => {
    const gap = n.id ? 18 : 4
    const left = n.x - n.w - gap,
      right = n.x + n.w + gap
    const top = n.y - n.h - gap,
      bottom = n.y + n.h + gap
    xs.add(left).add(n.x).add(right)
    ys.add(top).add(n.y).add(bottom)
    return { left, right, top, bottom }
  })
  // Не строим декартово произведение для произвольной большой ручной раскладки.
  if (xs.size * ys.size > 40000) return
  const graph = new graphlib.Graph({ directed: false })
  const columns = [...xs].sort((a, b) => a - b)
  const previous = new Map()
  for (const y of [...ys].sort((a, b) => a - b)) {
    const row = obstacles.filter((b) => b.top < y && y < b.bottom)
    let left
    for (const x of columns) {
      if (row.some((b) => b.left < x && x < b.right)) {
        left = undefined
        previous.delete(x)
        continue
      }
      const id = x + ',' + y
      const point = { id, x, y }
      // Смена направления дороже нескольких шагов по прямой.
      graph.setNode(id, point).setNode(id + 'v', point)
      graph.setEdge(id, id + 'v', 75)
      if (left) graph.setEdge(id, left.id, x - left.x)
      const above = previous.get(x)
      if (above) graph.setEdge(id + 'v', above.id + 'v', y - above.y)
      left = point
      previous.set(x, point)
    }
  }
  return graph
}

// Один расчёт кратчайших путей к центру для всей схемы. Общие участки
// совпадают точно, даже если с разных сторон в них входят десятки вызовов.
function branches(graph, members, frames) {
  const median = (axis) => members.map((b) => b[axis]).sort((a, b) => a - b)[members.length >> 1]
  const x = median('x'),
    y = median('y')
  let root,
    best = Infinity
  for (const id of graph.nodes()) {
    const p = graph.node(id)
    const d = Math.abs(p.x - x) + Math.abs(p.y - y)
    if (d < best) {
      root = p
      best = d
    }
  }
  if (!root) return
  // Предпочитаем протяжённые общие прямые рядом с центром.
  graph.setEdge(root.id, root.id + 'v', 0)
  const paths = graphlib.alg.dijkstra(
    graph,
    root.id,
    (e) => {
      const a = graph.node(e.v),
        b = graph.node(e.w)
      const spine = (a.x === root.x && b.x === root.x) || (a.y === root.y && b.y === root.y)
      const border =
        a !== b &&
        frames.some((f) =>
          a.x === b.x
            ? Math.min(Math.abs(a.x - f.x), Math.abs(a.x - f.x - f.width)) < 12 &&
              a.y > f.y &&
              a.y < f.y + f.height
            : Math.min(Math.abs(a.y - f.y), Math.abs(a.y - f.y - f.height)) < 12 &&
              a.x > f.x &&
              a.x < f.x + f.width,
        )
      return graph.edge(e) * (border ? 2 : spine && a !== b ? 0.7 : 1)
    },
    (id) => graph.nodeEdges(id),
  )
  const result = new Map()
  for (const n of members) {
    let best = Infinity,
      entry,
      port
    for (const [dx, dy] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ]) {
      const x = n.x + dx * (n.w + 18),
        y = n.y + dy * (n.h + 18)
      const id = x + ',' + y + (dy ? 'v' : '')
      if (!paths[id] || paths[id].distance >= best) continue
      best = paths[id].distance
      entry = id
      port = { id: n.id, x: x - dx * 14, y: y - dy * 14, terminal: true }
    }
    if (!entry) return
    const path = [port]
    for (let id = entry; id; id = paths[id].predecessor) {
      const p = graph.node(id)
      if (p !== path.at(-1)) path.push(p)
    }
    result.set(n.id, path)
  }
  return result
}

function turn(a, b, c) {
  return (a.x === b.x) !== (b.x === c.x)
}

function simplify(points) {
  return points.filter(
    (p, i) => !i || i === points.length - 1 || turn(points[i - 1], p, points[i + 1]),
  )
}

function join(a, b, graph) {
  let i = a.length - 1,
    j = b.length - 1
  while (i > 0 && j > 0 && a[i - 1] === b[j - 1]) {
    i--
    j--
  }
  // Концу с единственной связью незачем идти до центра и возвращаться
  // по соседней полосе. Поперечное ребро сетки уже проверено на препятствия.
  if (graph) {
    const other = new Map(b.slice(1, j).map((p, k) => [p, k + 1]))
    for (let u = 1; u < i; u++) {
      const { id } = a[u]
      for (const next of [...graph.neighbors(id), ...graph.neighbors(id + 'v')]) {
        const q = graph.node(next)
        const v = other.get(q)
        if (v && q !== a[u]) return a.slice(0, u + 1).concat(b.slice(0, v + 1).reverse())
      }
    }
  }
  return a.slice(0, i + 1).concat(b.slice(0, j).reverse())
}

export function busNetwork(edges, boxes, frames) {
  if (!edges.length || edges.some((e) => e.source === e.target)) return
  const links = Map.groupBy(
    edges.flatMap((e) => [e.source, e.target]),
    (id) => id,
  )
  const members = [...links.keys()].map((id) => boxes.get(id))
  if (members.some((n) => !n)) return
  const graph = grid(boxes, frames)
  const taps = graph && branches(graph, members, frames)
  if (!taps) return
  const paths = new Map()
  const parts = new Map()
  const neighbors = new Map()
  function connect(a, b) {
    if (!neighbors.has(a)) neighbors.set(a, new Set())
    neighbors.get(a).add(b)
  }
  // Список участка содержит только настоящие пары, проходящие через него.
  for (const edge of edges) {
    const leaf = links.get(edge.source).length === 1 || links.get(edge.target).length === 1
    const path = join(taps.get(edge.source), taps.get(edge.target), leaf && graph)
    paths.set(edge, simplify(path))
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1],
        b = path[i]
      connect(a, b)
      connect(b, a)
      const key = a.id < b.id ? a.id + '|' + b.id : b.id + '|' + a.id
      if (!parts.has(key)) parts.set(key, { a, b, edges: [] })
      parts.get(key).edges.push(edge)
    }
  }
  const junctions = [...neighbors.keys()].filter((p) => neighbors.get(p).size > 2)
  const sections = []
  for (const { a, b, edges } of parts.values()) {
    const last = sections.at(-1)
    if (last && last.b === a && neighbors.get(a).size === 2 && !turn(last.a, a, b)) last.b = b
    else sections.push({ a, b, edges })
  }
  return { paths, sections, junctions, obstacles: [...boxes.values(), ...headers(frames)] }
}

// Метки только на достаточно длинных участках со свободным местом вокруг.
// Проверяем в пикселях экрана, чтобы при отдалении не перекрыть карточку.
export function busLabels(network, zoom) {
  const labels = []
  const candidates = network.sections
    .filter((s) => s.edges.length > 1)
    .sort((a, b) => b.edges.length - a.edges.length)
  for (const section of candidates) {
    const { a, b, edges } = section
    if (Math.hypot(a.x - b.x, a.y - b.y) * zoom < 76) continue
    const x = (a.x + b.x) / 2,
      y = (a.y + b.y) / 2
    if (
      network.obstacles.some(
        (r) => Math.abs(x - r.x) < r.w + 24 / zoom && Math.abs(y - r.y) < r.h + 16 / zoom,
      )
    )
      continue
    if (labels.some((p) => Math.hypot(p.x - x, p.y - y) * zoom < 150)) continue
    labels.push({ x, y, edges })
    if (labels.length === 3) break
  }
  return labels
}
