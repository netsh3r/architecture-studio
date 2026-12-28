// Ветка хранит диапазон в исходном варианте. Не склеиваем одинаковые действия
// посередине разных маршрутов — так нельзя случайно перейти на чужую ветку.
const rowHeight = 136
const gap = 46
const elbow = gap / 2
const conditionGap = 198
const gateway = 54
const event = 44
const taskWidth = 204
const steps = (r) => r.order.slice(r.from, r.to)
const span = (r) => r.to - r.from

function common(rows, reverse = false) {
  const limit = Math.min(...rows.map(span))
  for (let n = 0; n < limit; n++) {
    const value = (r) => r.order[reverse ? r.to - n - 1 : r.from + n]
    if (rows.some((r) => value(r) !== value(rows[0]))) return n
  }
  return limit
}

function groupRows(rows) {
  const groups = new Map()
  for (const r of rows) {
    // Если маршрут заканчивается здесь, событие тоже является возможным выходом.
    const next = span(r) ? r.order[r.from] : 'end-' + r.variant
    if (!groups.has(next)) groups.set(next, [])
    groups.get(next).push(r)
  }
  return [...groups.values()]
}

// Сначала измеряем последовательности и параллельно расположенные альтернативы.
// Каждая ветвь получает свою полосу. Линии и подписи остаются в межблочных зазорах.
export function processGraph(item) {
  const nodes = [],
    edges = []
  const step = (id) => item.steps[id - 1]
  const rows = item.paths.map(({ order }, variant) => ({
    variant,
    order,
    from: 0,
    to: order.length,
  }))
  // Короткое общее начало идёт вниз вдоль первых выходов. Так развилка
  // остаётся рядом с началом процесса, независимо от длины остальных веток.
  const depth = Math.min(3, common(rows), rows.length)
  const rise = Math.max(0, depth - 1) * rowHeight
  function connect(source, target, group, condition = '', lane) {
    edges.push({
      id: 'flow-' + edges.length,
      source: source.id,
      target: target.id,
      variants: group.map((r) => r.variant),
      condition,
      lane,
    })
  }
  function atom(kind, id, group, title) {
    const gate = kind === 'split' || kind === 'join'
    const width = gate ? gateway : kind === 'start' || kind === 'end' ? event : taskWidth
    const height = width === taskWidth ? 108 : width
    return {
      width,
      height: rowHeight,
      place(left, y) {
        const node = {
          kind,
          id,
          rows: group,
          title,
          x: left,
          y: y - height / 2,
          width,
          height,
        }
        nodes.push(node)
        return { entry: node, exit: node }
      },
    }
  }
  function series(group, ...parts) {
    const boxes = parts.filter(Boolean)
    if (!boxes.length) return null
    if (boxes.length === 1) return boxes[0]
    return {
      width: boxes.reduce((x, b) => x + b.width, 0) + gap * (boxes.length - 1),
      height: Math.max(...boxes.map((b) => b.height)),
      place(x, y) {
        let entry, exit
        for (const box of boxes) {
          const next = box.place(x, y)
          if (exit) connect(exit, next.entry, group)
          entry ??= next.entry
          exit = next.exit
          x += box.width + gap
        }
        return { entry, exit }
      },
    }
  }
  function sequence(group, id) {
    const count = span(group[0])
    if (!count) return null
    const boxes = steps(group[0]).map((n, i) =>
      atom(
        'task',
        id + '-' + i,
        group.map((r) => ({ ...r, from: r.from + i, to: r.from + i + 1 })),
        step(n).title,
      ),
    )
    if (id !== 'rootp' || depth < 2) return series(group, ...boxes)
    const tail = series(group, ...boxes.slice(depth - 1))
    return {
      width: tail.width,
      height: rise + rowHeight,
      place(x, y) {
        const first = boxes[0].place(x, y)
        let prev = first
        for (let i = 1; i < depth; i++) {
          const next = (i === depth - 1 ? tail : boxes[i]).place(x, y + i * rowHeight)
          connect(prev.exit, next.entry, group)
          prev = next
        }
        return { entry: first.entry, exit: prev.exit }
      },
    }
  }
  function ending(group, id) {
    return atom('end', id + '-end', group, 'Конец')
  }
  function fork(group, id, merge) {
    const first = group[0]
    const question = step(first.order[first.from - 1])?.question || 'Выбор пути'
    const split = atom('split', id + '-split', group, question)
    const join = merge && atom('join', id + '-join', group, 'Объединение')
    const branches = groupRows(group).map((part, i) => {
      const r = part[0]
      const target = span(r) ? step(r.order[r.from]) : null
      const label =
        target?.when ||
        (part.length === 1 ? item.paths[r.variant].name : target?.title) ||
        'Завершение'
      const box = block(part, id + 'b' + i, !merge)
      return { part, label, box, height: box?.height || rowHeight }
    })
    // Самая широкая по числу вариантов ветка растёт вниз. Иначе между
    // ближайшими выходами могло бы оказаться несколько экранов пустоты.
    branches.sort((a, b) => a.height - b.height)
    const widest = Math.max(0, ...branches.map((b) => b.box?.width || 0))
    const height = branches.reduce((a, b) => a + b.height, 0)
    const width = 36 + gateway + conditionGap + widest + (merge ? gap + gateway + 36 : 0)
    return {
      width,
      height,
      place(x, y) {
        const { entry } = split.place(x + 36, id === 'root' ? y + rise : y)
        const exit = join ? join.place(x + width - gateway - 36, y).exit : null
        let top = y
        for (const { part, label, box, height: h } of branches) {
          const lane = top
          const inside = box?.place(x + 36 + gateway + conditionGap, lane)
          connect(entry, inside?.entry || exit, part, label, lane)
          if (exit && inside) connect(inside.exit, exit, part)
          top += h
        }
        return { entry, exit }
      },
    }
  }
  function block(group, id, final) {
    const n = common(group)
    const same = group.every((r) => span(r) === n)
    const prefix = sequence(
      group.map((r) => ({ ...r, to: r.from + n })),
      id + 'p',
    )
    if (same && (!final || group.length === 1))
      return series(group, prefix, final && ending(group, id))
    const rest = group.map((r) => ({ ...r, from: r.from + n }))
    // Объединять можно только общий хвост целиком. Повторный шаг остаётся
    // отдельным вхождением, даже если у него тот же компонент и номер.
    const tail = common(rest, true)
    const middle = rest.map((r) => ({ ...r, to: r.to - tail }))
    const split = fork(middle, id, !!tail || !final)
    const suffix =
      tail &&
      sequence(
        rest.map((r) => ({ ...r, from: r.to - tail })),
        id + 's',
      )
    return series(group, prefix, split, suffix, tail && final && ending(group, id))
  }
  const diagram = series(rows, atom('start', 'start', rows, 'Начало'), block(rows, 'root', true))
  diagram.place(0, rowHeight / 2)
  return { nodes, edges, width: diagram.width, height: diagram.height }
}

export function routeFlow(edge, from, to) {
  const x = from.x + from.width,
    y = from.y + from.height / 2
  const x2 = to.x,
    y2 = to.y + to.height / 2
  if (from.x === to.x) {
    return { d: 'M' + (from.x + from.width / 2) + ' ' + (from.y + from.height) + ' V' + to.y }
  }
  const mid = edge.lane ?? y
  const bend = x + elbow
  const d =
    'M' +
    x +
    ' ' +
    y +
    (y !== mid ? ' H' + bend + ' V' + mid : '') +
    (mid !== y2 ? ' H' + (x2 - elbow) + ' V' + y2 : '') +
    ' H' +
    x2
  return { d, labelX: x + conditionGap / 2 + 8, labelY: mid }
}

export function processCursor(node, variant) {
  const r = node.rows.find((r) => r.variant === variant) || node.rows[0]
  const first =
    node.kind === 'end'
      ? r.order.length - 1
      : node.kind === 'split'
        ? Math.max(0, r.from - 1)
        : node.kind === 'join'
          ? Math.min(r.order.length - 1, r.to)
          : r.from
  return { variant: r.variant, position: first }
}

// Поверх совпадающих отрезков размещаем общую область нажатия.
// Иначе нажатие всегда выбирало бы последнюю нарисованную ветку.
function gatewayTrunk(node, flows) {
  const out = node.kind === 'split'
  const x = out ? node.x + node.width : node.x
  const y = node.y + node.height / 2
  const turn = x + (out ? elbow : -elbow)
  const ys = [
    y,
    ...flows.filter((f) => (out ? f.source : f.target) === node.id).map((f) => f.labelY),
  ]
  return {
    node,
    d:
      'M' +
      x +
      ' ' +
      y +
      ' H' +
      turn +
      ' M' +
      turn +
      ' ' +
      Math.min(...ys) +
      ' V' +
      Math.max(...ys),
  }
}

// Все сценарии существуют в одной системе координат, даже когда активен один.
export function processBoard(items) {
  let top = 0,
    width = 0
  const lanes = items.map((item, index) => {
    const diagram = processGraph(item)
    const lookup = new Map(diagram.nodes.map((n) => [n.id, n]))
    const flows = diagram.edges.map((edge) => ({
      ...edge,
      ...routeFlow(edge, lookup.get(edge.source), lookup.get(edge.target)),
    }))
    const lane = {
      item,
      index,
      top,
      width: Math.max(620, diagram.width + 116),
      height: diagram.height + 100,
      lookup,
      flows,
      nodes: diagram.nodes,
      trunks: diagram.nodes
        .filter((n) => n.kind === 'split' || n.kind === 'join')
        .map((n) => gatewayTrunk(n, flows)),
    }
    top += lane.height + 40
    width = Math.max(width, lane.width)
    return lane
  })
  return { lanes, width, height: Math.max(0, top - 40) }
}
