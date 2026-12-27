import { getSmoothStepPath } from '@xyflow/react'

// Размеры задаются в координатах холста до масштабирования.
const halfWidth = 106
const halfHeight = 44
export const outerLane = 32

function ports(center, side, shift) {
  const vertical = side === 'top' || side === 'bottom'
  const sign = side === 'left' || side === 'top' ? -1 : 1
  return {
    x: center.x + (vertical ? shift : sign * (center.w + 5)),
    y: center.y + (vertical ? sign * (center.h + 5) : shift),
  }
}

function blocked(points, obstacles) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    const hit = obstacles.some(
      (box) =>
        Math.min(a.x, b.x) < box.x + (box.w ?? halfWidth) + 10 &&
        Math.max(a.x, b.x) > box.x - (box.w ?? halfWidth) - 10 &&
        Math.min(a.y, b.y) < box.y + (box.h ?? halfHeight) + 10 &&
        Math.max(a.y, b.y) > box.y - (box.h ?? halfHeight) - 10,
    )
    if (hit) return true
  }
  return false
}

function centerAtHandle(x, y, box, tall, direction) {
  const w = box?.w ?? halfWidth
  const h = box?.h ?? halfHeight
  const horizontal = tall ? 0 : direction * (w + 5)
  const vertical = tall ? direction * (h + 5) : 0
  return { x: x + horizontal, y: y + vertical, w, h }
}

export function routeLink(props) {
  const { tall, boxes } = props.data
  const start = boxes.find((box) => box.id === props.source)
  const end = boxes.find((box) => box.id === props.target)
  const from = centerAtHandle(props.sourceX, props.sourceY, start, tall, -1)
  const to = centerAtHandle(props.targetX, props.targetY, end, tall, 1)
  return routeBetween(from, to, props)
}

export function routeBetween(from, to, props) {
  const { shift, boxes } = props.data
  const dx = to.x - from.x
  const dy = to.y - from.y
  const vertical = Math.abs(dy) > 112 && (Math.abs(dx) < 260 || Math.abs(dy) > Math.abs(dx))
  const across = dx >= 0 ? ['right', 'left'] : ['left', 'right']
  const down = dy >= 0 ? ['bottom', 'top'] : ['top', 'bottom']
  let [sourcePosition, targetPosition] = vertical ? down : across
  let source = ports(from, sourcePosition, shift)
  let target = ports(to, targetPosition, shift)
  const centerX = (source.x + target.x) / 2 + shift
  const centerY = (source.y + target.y) / 2 + shift
  const turns = vertical
    ? [
        { x: source.x, y: centerY },
        { x: target.x, y: centerY },
      ]
    : [
        { x: centerX, y: source.y },
        { x: centerX, y: target.y },
      ]
  const others = boxes.filter((box) => box.id !== props.source && box.id !== props.target)
  let offset = 14
  if (blocked([source, ...turns, target], others)) {
    // Выходим в зазор между рядами, чтобы не провести длинную стрелку через
    // соседнюю карточку в исходном ряду. Входим в цель сбоку.
    offset = (props.data.detour ?? 58) + Math.abs(shift)
    const sides = vertical ? across : down
    const along = vertical ? 'y' : 'x'
    const cross = vertical ? 'x' : 'y'
    const advance = Math.sign(to[along] - from[along]) * offset
    const turn = { ...source, [along]: source[along] + advance }
    for (const side of [sides[1], sides[0]]) {
      const end = ports(to, side, shift)
      const sign = Math.sign(end[cross] - to[cross])
      const lane =
        sign * (source[cross] - end[cross]) > offset ? source[cross] : end[cross] + sign * offset
      const path = [source, turn, { ...turn, [cross]: lane }, { ...end, [cross]: lane }, end]
      if (blocked(path, others)) continue
      targetPosition = side
      target = end
      break
    }
    if (!sides.includes(targetPosition)) {
      sourcePosition = sides[1]
      targetPosition = sides[1]
      source = ports(from, sourcePosition, shift)
      target = ports(to, targetPosition, shift)
    }
  }
  const [path, x, y] = getSmoothStepPath({
    sourceX: source.x,
    sourceY: source.y,
    targetX: target.x,
    targetY: target.y,
    sourcePosition,
    targetPosition,
    centerX,
    centerY,
    offset,
    borderRadius: 9,
  })

  // Встречные вертикальные стрелки имеют общий центр подписи.
  const separate = vertical && shift !== 0
  const distance = 10 + Math.min(65, (props.label?.length || 0) * 4)
  const labelX = separate ? x + Math.sign(shift) * distance : x
  return [path, labelX, y]
}

// Заголовки защищены даже в тех разделах, куда входит сама связь.
export function headers(frames) {
  return frames.map((f) => ({
    x: f.x + f.width / 2,
    y: f.y + f.header / 2,
    w: f.width / 2 - 16,
    h: f.header / 2 - 9,
  }))
}

function sectionObstacles(frames, from, to) {
  const contains = (f, n) =>
    n.x >= f.x && n.x <= f.x + f.width && n.y >= f.y && n.y <= f.y + f.height
  return frames
    .filter((f) => !contains(f, from) && !contains(f, to))
    .map((f) => ({
      x: f.x + f.width / 2,
      y: f.y + f.height / 2,
      w: f.width / 2,
      h: f.height / 2,
    }))
}

function alongBorder(points, frames) {
  return points.some(
    (p, i) =>
      i &&
      p.x === points[i - 1].x &&
      frames.some(
        (f) =>
          Math.min(p.y, points[i - 1].y) < f.y + f.height &&
          Math.max(p.y, points[i - 1].y) > f.y &&
          (Math.abs(p.x - f.x) < 10 || Math.abs(p.x - f.x - f.width) < 10),
      ),
  )
}

// Две независимые связи могут пересекаться, но не должны идти друг по другу.
function sharesTrack(points, tracks, minimum = 0) {
  return points.some((b, i) => {
    if (!i) return false
    const a = points[i - 1]
    const [along, across] = a.x === b.x ? ['y', 'x'] : ['x', 'y']
    return tracks.some((line) =>
      line.some((d, j) => {
        if (!j) return false
        const c = line[j - 1]
        const parallel = c[across] === d[across]
        if (!parallel || Math.abs(a[across] - c[across]) >= 10) return false
        const start = Math.max(Math.min(a[along], b[along]), Math.min(c[along], d[along]))
        const end = Math.min(Math.max(a[along], b[along]), Math.max(c[along], d[along]))
        return end - start > minimum
      }),
    )
  })
}

export function routeNested(from, to, boxes, frames, tracks = []) {
  const top = Math.min(from.y - from.h, to.y - to.h) - 100,
    bottom = Math.max(from.y + from.h, to.y + to.h) + 100
  const obstacles = boxes
    .filter(
      (n) => n !== from && n !== to && (!n.overflow || (n.y + n.h > top && n.y - n.h < bottom)),
    )
    .concat(headers(frames), sectionObstacles(frames, from, to))
  const dx = to.x - from.x,
    dy = to.y - from.y
  const horizontal = Math.abs(dx) > from.w + to.w + 20
  const ax = dx >= 0 ? 'right' : 'left',
    bx = dx >= 0 ? 'left' : 'right'
  const ay = dy >= 0 ? 'bottom' : 'top',
    by = dy >= 0 ? 'top' : 'bottom'
  const start = horizontal ? ax : ay,
    end = horizontal ? bx : by
  const sides = ['left', 'right', 'top', 'bottom']
  function sockets(n, other) {
    return Object.fromEntries(
      sides.map((side) => {
        const p = ports(n, side, 0)
        const free = (p) =>
          !tracks.some((line) =>
            [line[0], line.at(-1)].some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 14),
          )
        if (free(p)) return [side, p]
        const axis = side === 'left' || side === 'right' ? 'y' : 'x'
        const shift = other[axis] < n[axis] ? -20 : 20
        const moved = ports(n, side, shift)
        return [side, free(moved) ? moved : ports(n, side, -shift)]
      }),
    )
  }
  const src = sockets(from, to),
    dst = sockets(to, from)
  const a = src[start],
    b = dst[end]
  const finish = (points) => {
    tracks.push(points)
    return roundedPath(points)
  }
  if (
    (horizontal ? a.y === b.y : a.x === b.x && Math.abs(dy) > from.h + to.h + 20) &&
    !blocked([a, b], obstacles) &&
    !sharesTrack([a, b], tracks)
  )
    return finish([a, b])

  let best,
    cost = Infinity
  function offer(source, target, turns) {
    const p = src[source],
      q = dst[target]
    const points = [p, ...turns, q].filter(
      (point, i, list) => !i || point.x !== list[i - 1].x || point.y !== list[i - 1].y,
    )
    if (points.length < 2) return
    function outward(n, p, next) {
      return (p.x - n.x) * (next.x - p.x) + (p.y - n.y) * (next.y - p.y) > 0
    }
    if (!outward(from, p, points[1]) || !outward(to, q, points.at(-2))) return
    const distance = points
      .slice(1)
      .reduce((d, v, i) => d + Math.abs(v.x - points[i].x) + Math.abs(v.y - points[i].y), 0)
    let score =
      distance +
      points.length * 20 +
      (source !== start ? 16 : 0) +
      (target !== end ? 16 : 0) +
      (alongBorder(points, frames) ? 180 : 0)
    if (score >= cost || blocked(points, obstacles)) return
    // У цели свободен только последний отрезок, у источника — первый.
    if (blocked(points.slice(0, -1), [to])) return
    if (blocked(points.slice(1), [from])) return
    if (sharesTrack(points, tracks)) {
      score += 200
      if (sharesTrack(points, tracks, 36)) score += 200
    }
    if (score >= cost) return
    best = points
    cost = score
  }
  const xs = new Set([(a.x + b.x) / 2]),
    ys = new Set([(a.y + b.y) / 2])
  for (const f of frames) {
    xs.add(f.x - 12).add(f.x + f.width + 12)
    // У независимых связей вдоль одной секции должны быть разные проходы.
    xs.add(f.x - outerLane).add(f.x + f.width + outerLane)
  }
  for (const n of [from, to, ...obstacles]) {
    xs.add(n.x - n.w - 20).add(n.x + n.w + 20)
    ys.add(n.y - n.h - 20).add(n.y + n.h + 20)
  }
  // Между соседними блоками оставляем боковые проходы, если середина уже занята.
  if (tracks.length) {
    for (const node of [from, to]) {
      xs.add(node.x - node.w - 12).add(node.x + node.w + 12)
    }
  }
  for (const s of sides)
    for (const t of sides) {
      const p = src[s],
        q = dst[t]
      const alongX = s === 'left' || s === 'right'
      if (alongX !== (t === 'left' || t === 'right')) {
        offer(s, t, [alongX ? { x: q.x, y: p.y } : { x: p.x, y: q.y }])
      } else if (alongX) {
        for (const x of xs)
          offer(s, t, [
            { x, y: p.y },
            { x, y: q.y },
          ])
      } else {
        for (const y of ys)
          offer(s, t, [
            { x: p.x, y },
            { x: q.x, y },
          ])
      }
    }
  if (!best) {
    // Два непроходимых ряда — выходим из каждого в свой зазор.
    for (const x of xs)
      for (const y of ys) {
        const s = x < from.x ? 'left' : 'right',
          t = y < to.y ? 'top' : 'bottom'
        offer(s, t, [
          { x, y: src[s].y },
          { x, y },
          { x: dst[t].x, y },
        ])
        const v = y < from.y ? 'top' : 'bottom',
          h = x < to.x ? 'left' : 'right'
        offer(v, h, [
          { x: src[v].x, y },
          { x, y },
          { x, y: dst[h].y },
        ])
      }
  }
  if (!best) {
    // При нескольких вложенных заголовках нужны два разных вертикальных
    // прохода и свободный ряд между ними.
    for (const s of [ax, bx])
      for (const t of [bx, ax]) {
        const x1 = src[s].x + (s === 'left' ? -15 : 15),
          x2 = dst[t].x + (t === 'left' ? -15 : 15)
        for (const y of ys)
          offer(s, t, [
            { x: x1, y: src[s].y },
            { x: x1, y },
            { x: x2, y },
            { x: x2, y: dst[t].y },
          ])
      }
  }
  if (!best)
    return routeBetween(from, to, { source: from.id, target: to.id, data: { boxes, shift: 0 } })
  return finish(best)
}

export function roundedPath(best) {
  let path = 'M' + best[0].x + ' ' + best[0].y
  let longest = 0,
    mid
  for (const [i, p] of best.entries()) {
    if (!i) continue
    const before = best[i - 1],
      after = best[i + 1]
    const length = Math.hypot(p.x - before.x, p.y - before.y)
    if (length > longest) {
      // После координат подписи передаём доступную ширину её прямого участка.
      mid = [(p.x + before.x) / 2, (p.y + before.y) / 2, Math.abs(p.x - before.x)]
      longest = length
    }
    if (!after) {
      path += ' L' + p.x + ' ' + p.y
      break
    }
    const radius = Math.min(12, length / 2, Math.hypot(p.x - after.x, p.y - after.y) / 2)
    const toward = (q) =>
      p.x + Math.sign(q.x - p.x) * radius + ' ' + (p.y + Math.sign(q.y - p.y) * radius)
    path += ' L' + toward(before) + ' Q' + p.x + ' ' + p.y + ' ' + toward(after)
  }
  return [path, ...mid]
}

// Общая вертикаль проходит в свободном промежутке между колонками.
// Узел на другой стороне рамки может выйти к ней через зазор между рядами.
function busTap(peer, x, obstacles, taken, frames, stagger = false) {
  const sign = Math.sign(x - peer.x)
  const side = sign > 0 ? 'right' : 'left'
  const port = ports(peer, side, 0)
  // Если рамка целиком между источником и шиной, зазор между её методами
  // не является проходом для вызовов соседнего файла.
  const between = frames
    .filter(
      (f) =>
        !(peer.kind === 'table' && f.kind === 'area') &&
        f.x > Math.min(port.x, x) &&
        f.x + f.width < Math.max(port.x, x),
    )
    .map((f) => ({
      x: f.x + f.width / 2,
      y: f.y + f.height / 2,
      w: f.width / 2,
      h: f.height / 2,
    }))
  obstacles = obstacles.concat(between)
  // У таблиц одного ряда общая горизонтальная ветвь, вход в каждую карточку сверху.
  if (!stagger && (peer.kind === 'table' || peer.kind === 'area')) {
    const y = peer.y - peer.h - 21
    const row = [ports(peer, 'top', 0), { x: peer.x, y }, { x, y }]
    if (!blocked(row, obstacles)) return row
  }
  const free = (points) =>
    !taken.some((y) => Math.abs(y - points.at(-1).y) < 20) && !blocked(points, obstacles)
  const straight = [port, { x, y: peer.y }]
  if (free(straight)) return straight
  // С противоположной стороны может быть почти совпадающий вход.
  // Разнесём точки соединения без дополнительного изгиба линии.
  if (stagger)
    for (const shift of [-12, 12, -22, 22]) {
      if (Math.abs(shift) > peer.h - 12) continue
      const branch = [ports(peer, side, shift), { x, y: peer.y + shift }]
      if (free(branch)) return branch
    }
  const blockers = obstacles.filter((b) => blocked(straight, [b]))
  const gaps = [peer, ...blockers]
    .flatMap((b) => [b.y - b.h - 22, b.y + b.h + 22])
    .sort((a, b) => Math.abs(a - peer.y) - Math.abs(b - peer.y))
  for (const y of gaps) {
    const turn = { x: port.x + sign * 32, y }
    const elbow = [port, { x: turn.x, y: peer.y }, turn, { x, y }]
    if (Math.abs(y - peer.y) >= peer.h + 14) {
      const vertical = [ports(peer, y < peer.y ? 'top' : 'bottom', 0), { x: peer.x, y }, { x, y }]
      if (free(vertical)) return vertical
    }
    if (Math.abs(y - peer.y) >= 14 && (x - turn.x) * sign > 12 && free(elbow)) return elbow
  }
}

// Две крайние ветви загибаются в ствол. Остальные входят под прямым углом.
function verticalBus(x, taps, obstacles, frames, tracks) {
  const rows = taps.toSorted((a, b) => a.y - b.y)
  const top = rows[0],
    bottom = rows.at(-1)
  const spine = [
    { x, y: top.y },
    { x, y: bottom.y },
  ]
  if (blocked(spine, obstacles) || alongBorder(spine, frames) || sharesTrack(spine, tracks)) return
  tracks.push(spine, ...rows.map((t) => t.points))
  const bend = (row, next) => {
    const d = next.y - row.y
    if (Math.abs(d) < 6) return row.y
    const y = row.y + Math.sign(d) * Math.min(24, Math.abs(d) / 2)
    row.turn = { x, y }
    return y
  }
  const start = bend(top, rows[1])
  const end = bend(bottom, rows.at(-2))
  return {
    spine: 'M' + x + ' ' + start + ' V' + end,
    dots: [...new Set(rows.filter((t) => !t.turn).map((t) => t.y))].map((y) => ({ x, y })),
  }
}

function arm(tap, reverse) {
  const path = tap.turn ? [...tap.points, tap.turn] : tap.points
  return roundedPath(reverse ? path.toReversed() : path)
}

// Если раскрыты обе стороны, группируем вызовы по границе соседних рамок.
// Ветви хранят только исходные пары, без выдуманных связей «каждый с каждым».
function frameBuses(candidates, boxes, frames, routes, tracks) {
  if (frames.length < 3) return
  const byKey = new Map(frames.map((f) => [f.key, f]))
  const groups = new Map()
  for (const { owner, peer, edge, incoming, sign } of candidates) {
    if (incoming || edge.both) continue
    let a = byKey.get(owner.frameKey)
    let b = byKey.get(peer.frameKey)
    while (a && b && a.scope !== b.scope) {
      if (a.depth >= b.depth) a = byKey.get(a.scope)
      else b = byKey.get(b.scope)
    }
    if (!a || !b || a === b) continue
    const left = sign > 0 ? a : b
    const right = sign > 0 ? b : a
    const lo = left.x + left.width
    const hi = right.x
    if (hi - lo < 36) continue
    const key = JSON.stringify([a.key, b.key, edge.label, edge.delta, edge.estimated])
    if (!groups.has(key)) groups.set(key, { a, b, lo, hi, edges: [] })
    groups.get(key).edges.push(edge)
  }
  const obstacles = [...boxes.values(), ...headers(frames)]
  for (const { a, b, lo, hi, edges } of groups.values()) {
    if (edges.length < 3) continue
    const sources = Map.groupBy(edges, (e) => e.source)
    const targets = Map.groupBy(edges, (e) => e.target)
    if (
      sources.size < 2 ||
      targets.size < 2 ||
      (edges.length === sources.size && edges.length === targets.size)
    )
      continue
    const ends = [sources, targets].flatMap((side, i) =>
      Array.from(side, ([owner, links]) => ({ owner, incoming: i === 1, edges: links })),
    )
    for (const ratio of [0.5, 0.32, 0.68]) {
      const x = lo + (hi - lo) * ratio
      const taps = new Map()
      for (const end of ends) {
        const peer = boxes.get(end.owner)
        const points = busTap(
          peer,
          x,
          obstacles.filter((box) => box !== peer),
          Array.from(taps.values(), (t) => t.y),
          frames,
          true,
        )
        if (!points) break
        taps.set(end.owner, { ...end, points, y: points.at(-1).y })
      }
      if (taps.size !== ends.length) continue
      const branches = [...taps.values()]
      const trunk = verticalBus(x, branches, obstacles, frames, tracks)
      if (!trunk) continue
      const bus = {
        ...trunk,
        edges,
        ends: branches,
        title: edges[0].label + ' · ' + a.name + ' → ' + b.name,
      }
      for (const end of branches) {
        end.path = arm(end, end.incoming)[0]
        end.traces = []
      }
      for (const edge of edges) {
        const from = taps.get(edge.source)
        const to = taps.get(edge.target)
        const trace = roundedPath([...from.points, ...to.points.toReversed()])
        from.traces.push(trace[0])
        to.traces.push(trace[0])
        routes.set(edge, { bus, trace })
      }
      break
    }
  }
}

function connectBus(group, boxes, frames, routes, tracks, offset) {
  const { owner, sign, incoming } = group[0]
  const start = owner.x + sign * owner.w
  const width = Math.min(...group.map(({ peer }) => sign * (peer.x - start) - peer.w))
  const side = sign > 0 ? 'right' : 'left'
  const port = ports(owner, side, offset)
  const obstacles = [...boxes.values(), ...headers(frames)]
  // Крайние карточки не всегда заполняют ширину раскрытого блока.
  // Сначала пробуем зазор до его границы, затем остальные свободные полосы.
  const boundaries = frames
    .map((f) => sign * ((sign > 0 ? f.x : f.x + f.width) - start))
    .filter((d) => d >= 36 && d < width)
  const gap = Math.min(width, ...boundaries)
  const inside = frames
    .filter(
      (f) => owner.x > f.x && owner.x < f.x + f.width && owner.y > f.y && owner.y < f.y + f.height,
    )
    .map((f) => sign * ((sign > 0 ? f.x + f.width : f.x) - start))
    .filter((d) => d >= 0 && d <= gap - 34)
  const corridor = (Math.max(0, ...inside) + gap) / (2 * width)
  for (const ratio of new Set([corridor, gap / width / 2, 0.5, 0.35, 0.65, 0.25, 0.75])) {
    const x = start + sign * width * ratio
    if (Math.min(width * ratio, width * (1 - ratio)) < 17) continue
    const taps = []
    for (const item of group) {
      const points = busTap(
        item.peer,
        x,
        obstacles.filter((b) => b !== item.peer),
        taps.map((t) => t.y),
        frames,
      )
      if (points) taps.push({ ...item, points, y: points.at(-1).y })
    }
    if (taps.length < 2) continue
    const joint = { x, y: port.y }
    const main = { points: [port, joint], y: port.y }
    if (
      blocked(
        [port, joint],
        obstacles.filter((b) => b !== owner),
      )
    )
      continue
    const trunk = verticalBus(x, [...taps, main], obstacles, frames, tracks)
    if (!trunk) continue
    const bus = {
      ...trunk,
      owner: owner.id,
      incoming,
      edges: taps.map((t) => t.edge),
      stem: arm(main, incoming)[0],
    }
    for (const tap of taps) {
      const path = tap.y === joint.y ? [...tap.points, port] : [...tap.points, joint, port]
      routes.set(tap.edge, {
        bus,
        arm: arm(tap, !incoming),
        trace: roundedPath(incoming ? path : path.toReversed()),
      })
    }
    return
  }
}

function routingOrder(edges, boxes, frames) {
  const components = frames.some((frame) => frame.key?.startsWith('@components:'))
  if (!components) return edges
  // Соседние компоненты занимают прямые проходы раньше дальних вызовов.
  function distance(edge) {
    const from = boxes.get(edge.source)
    const to = boxes.get(edge.target)
    if (!from || !to) return Infinity
    return Math.hypot(from.x - to.x, from.y - to.y)
  }
  return edges.toSorted((a, b) => distance(a) - distance(b))
}

// Рамка может быть концом связи, но не должна закрывать собственные внутренние пути.
export function routeEndpoint(id, boxes, frames = []) {
  if (boxes.has(id)) return boxes.get(id)
  const frame = frames.find((f) => f.id === id)
  if (!frame) return
  const w = frame.width / 2
  const h = frame.height / 2
  return { id, x: frame.x + w, y: frame.y + h, w, h }
}

export function nestedRoutes(edges, boxes, frames) {
  const routes = new Map()
  const tracks = []
  const candidates = []
  for (const edge of edges) {
    const a = boxes.get(edge.source),
      b = boxes.get(edge.target)
    if (!a || !b || Math.abs(a.x - b.x) < a.w + b.w + 36) continue
    const sign = Math.sign(b.x - a.x)
    candidates.push({ edge, owner: b, peer: a, sign: -sign, incoming: true })
    candidates.push({ edge, owner: a, peer: b, sign, incoming: false })
  }
  frameBuses(candidates, boxes, frames, routes, tracks)
  const groups = Map.groupBy(candidates, ({ edge, owner, peer, sign, incoming }) =>
    JSON.stringify([
      owner.id,
      sign,
      incoming,
      // Заголовок соседней области не должен разрывать общую линию местных ключей.
      owner.kind === 'table' && peer.kind === 'table' ? peer.frameKey : undefined,
      !incoming && (peer.kind === 'table' || peer.kind === 'area') ? 'SQL' : edge.label,
      edge.delta,
      edge.estimated,
      !incoming && !!edge.both,
    ]),
  )
  for (const rows of [...groups.values()].sort((a, b) => b.length - a.length)) {
    const group = rows.filter((t) => !routes.has(t.edge))
    if (group.length < 2) continue
    const head = group[0]
    const shift =
      head.incoming &&
      candidates.some((c) => c.owner === head.owner && c.sign === head.sign && !c.incoming)
    connectBus(group, boxes, frames, routes, tracks, shift ? -20 : 0)
  }
  const nodes = [...boxes.values()]
  for (const edge of routingOrder(edges, boxes, frames)) {
    if (routes.has(edge)) continue
    const a = routeEndpoint(edge.source, boxes, frames)
    const b = routeEndpoint(edge.target, boxes, frames)
    if (a && b) routes.set(edge, { arm: routeNested(a, b, nodes, frames, tracks) })
  }
  return routes
}
