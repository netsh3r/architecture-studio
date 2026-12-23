import { getBezierPath, getSmoothStepPath } from '@xyflow/react'

// Размеры задаются в координатах холста до масштабирования.
const halfWidth = 106
const halfHeight = 44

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

// Рамки проницаемы для связей, а их заголовки и карточки — препятствия.
// У коротких связей сохраняем плавную линию. Для длинных ищем свободный
// проход между колонками или рядами и скругляем только повороты.
export function routeNested(from, to, boxes, frames) {
  const top = Math.min(from.y - from.h, to.y - to.h) - 100,
    bottom = Math.max(from.y + from.h, to.y + to.h) + 100
  const obstacles = boxes.filter(
    (n) => n !== from && n !== to && (!n.overflow || (n.y + n.h > top && n.y - n.h < bottom)),
  )
  for (const f of frames)
    obstacles.push({
      x: f.x + f.width / 2,
      y: f.y + f.header / 2,
      w: f.width / 2 - 16,
      h: f.header / 2 - 9,
    })
  const dx = to.x - from.x,
    dy = to.y - from.y
  const horizontal = Math.abs(dx) > from.w + to.w + 20
  const ax = dx >= 0 ? 'right' : 'left',
    bx = dx >= 0 ? 'left' : 'right'
  const ay = dy >= 0 ? 'bottom' : 'top',
    by = dy >= 0 ? 'top' : 'bottom'
  const start = horizontal ? ax : ay,
    end = horizontal ? bx : by
  const a = ports(from, start, 0),
    b = ports(to, end, 0)
  const clear = !blocked([a, b], obstacles)
  if (clear && (horizontal || Math.abs(dy) > from.h + to.h + 20)) {
    return getBezierPath({
      sourceX: a.x,
      sourceY: a.y,
      sourcePosition: start,
      targetX: b.x,
      targetY: b.y,
      targetPosition: end,
    })
  }

  let best,
    cost = Infinity
  const sides = ['left', 'right', 'top', 'bottom']
  const portsAt = (n, side) => ports(n, side, 0)
  function offer(source, target, turns) {
    const p = portsAt(from, source),
      q = portsAt(to, target)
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
    const score =
      distance + points.length * 20 + (source !== start ? 16 : 0) + (target !== end ? 16 : 0)
    if (score >= cost || blocked(points, obstacles) || blocked(points.slice(1, -1), [from, to]))
      return
    best = points
    cost = score
  }
  const xs = new Set([(a.x + b.x) / 2]),
    ys = new Set([(a.y + b.y) / 2])
  for (const n of [from, to, ...obstacles]) {
    xs.add(n.x - n.w - 20).add(n.x + n.w + 20)
    ys.add(n.y - n.h - 20).add(n.y + n.h + 20)
  }
  for (const s of sides)
    for (const t of sides) {
      const p = portsAt(from, s),
        q = portsAt(to, t)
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
          { x, y: from.y },
          { x, y },
          { x: to.x, y },
        ])
        offer(y < from.y ? 'top' : 'bottom', x < to.x ? 'left' : 'right', [
          { x: from.x, y },
          { x, y },
          { x, y: to.y },
        ])
      }
  }
  if (!best)
    return routeBetween(from, to, { source: from.id, target: to.id, data: { boxes, shift: 0 } })
  let path = 'M' + best[0].x + ' ' + best[0].y
  let longest = 0,
    mid
  for (const [i, p] of best.entries()) {
    if (!i) continue
    const before = best[i - 1],
      after = best[i + 1]
    const length = Math.hypot(p.x - before.x, p.y - before.y)
    if (length > longest) {
      mid = [(p.x + before.x) / 2, (p.y + before.y) / 2]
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
