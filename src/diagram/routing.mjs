import { getSmoothStepPath } from '@xyflow/react'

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
