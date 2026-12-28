import test from 'node:test'
import { processBoard, processGraph, processCursor } from '../src/ui/processGraph.mjs'
import assert from 'node:assert/strict'
function check(item) {
  const { nodes, edges } = processGraph(item)
  const byId = new Map(nodes.map((n) => [n.id, n]))
  assert.equal(byId.size, nodes.length)
  const seen = new Set()
  for (let [v, p] of item.paths.entries()) {
    const order = []
    let cur = nodes[0]
    assert.equal(cur.kind, 'start')
    const visited = new Set()
    while (cur.kind !== 'end') {
      assert(!visited.has(cur.id))
      visited.add(cur.id)
      if (cur.kind === 'task') {
        const r = cur.rows.find((r) => r.variant === v)
        assert.equal(r.from, order.length)
        assert.equal(r.from + 1, r.to)
        assert.deepEqual(processCursor(cur, v), { variant: v, position: order.length })
        order.push(r.order[r.from])
      }
      const links = edges.filter((e) => e.source === cur.id && e.variants.includes(v))
      assert.equal(links.length, 1)
      seen.add(links[0].id)
      cur = byId.get(links[0].target)
    }
    assert.deepEqual(order, p.order)
    assert.deepEqual(processCursor(cur, v), { variant: v, position: order.length - 1 })
  }
  assert.equal(seen.size, edges.length)
  for (let n of nodes) {
    const incoming = edges.filter((e) => e.target === n.id)
    const outgoing = edges.filter((e) => e.source === n.id)
    if (n.kind === 'split') assert(outgoing.length > 1 && outgoing.every((e) => e.condition))
    else assert.equal(outgoing.length, n.kind === 'end' ? 0 : 1)
    if (n.kind === 'join') assert(incoming.length > 1)
    else assert.equal(incoming.length, n.kind === 'start' ? 0 : 1)
    for (const m of nodes)
      if (m !== n)
        assert(
          n.x + n.width <= m.x ||
            m.x + m.width <= n.x ||
            n.y + n.height <= m.y ||
            m.y + m.height <= n.y,
        )
  }
  return { nodes, edges }
}

function sample(...orders) {
  return {
    steps: Array.from({ length: Math.max(...orders.flat()) }, (_, i) => ({
      title: 'Шаг ' + (i + 1),
    })),
    paths: orders.map((order, i) => ({
      name: 'Вариант ' + (i + 1),
      order,
      outcome: 'Результат ' + (i + 1),
    })),
  }
}

test('BPMN сохраняет каждый шаг, общий вход, условия и разные конечные события', () => {
  const item = sample([1, 2, 3, 4], [1, 2, 5], [1, 2, 6, 7], [1, 2, 6, 8])
  item.steps[1].question = 'Как продолжить?'
  item.steps[2].when = 'Сохранить'
  item.steps[5].when = 'Изменить'
  const { nodes, edges } = check(item)
  assert.equal(nodes.filter((n) => n.kind === 'task').length, 8)
  assert.equal(nodes.filter((n) => n.kind === 'end').length, 4)
  const fork = nodes.find((n) => n.kind === 'split')
  assert.equal(fork.title, 'Как продолжить?')
  assert.deepEqual(
    edges.filter((f) => f.source === fork.id).map((f) => f.condition),
    ['Сохранить', 'Вариант 2', 'Изменить'],
  )
  assert.deepEqual(processCursor(fork, 1), { variant: 1, position: 1 })
  assert.deepEqual(
    processCursor(
      nodes.find((n) => n.title === 'Шаг 5'),
      0,
    ),
    { variant: 1, position: 2 },
  )
})

test('BPMN соединяет общий хвост, оставляет прямой обход, не создаёт лишних маршрутов в середине', () => {
  const item = sample([1, 2, 3, 4, 7], [1, 5, 3, 6, 7], [1, 7])
  const { nodes, edges } = check(item)
  assert.equal(nodes.filter((n) => n.title === 'Шаг 3').length, 2)
  assert.equal(nodes.filter((n) => n.title === 'Шаг 7').length, 1)
  const join = nodes.find((n) => n.kind === 'join')
  assert.deepEqual(processCursor(join, 2), { variant: 2, position: 1 })
  const bypass = edges.find(
    (e) => e.source === nodes.find((n) => n.kind === 'split').id && e.target === join.id,
  )
  assert.deepEqual(bypass.variants, [2])
  assert.equal(typeof bypass.lane, 'number')
  check(sample([1, 2, 3, 5, 8], [1, 2, 4, 5, 8], [1, 6, 7, 8]))
})

test('BPMN различает повторы, раннее завершение, одинаковые шаги с разными результатами и разные входы', () => {
  check(sample([1]))
  check(sample([1], [1, 2, 1, 2], [1, 2, 1, 3], [1, 2], [4, 2]))
  const { nodes } = check(sample([1, 2], [1, 2]))
  assert.equal(nodes.filter((n) => n.kind === 'end').length, 2)
  check(sample([1, 2], [2], [3, 2]))
})

test('На общем холсте видны все процессы, связи и развилки, даже у длинного сценария', () => {
  const big = sample(...Array.from({ length: 24 }, (_, i) => [1, 2, 3, i + 4, 28, 29]))
  check(big)
  const board = processBoard([big, sample([1], [1, 2]), sample([1, 2, 3])])
  assert.equal(board.lanes.length, 3)
  assert.equal(board.lanes[0].nodes.filter((n) => n.kind === 'task').length, 29)
  for (const [i, l] of board.lanes.entries()) {
    if (i) assert(l.top > board.lanes[i - 1].top + board.lanes[i - 1].height)
    assert(l.top + l.height <= board.height)
    assert(l.width <= board.width)
    assert.equal(
      l.trunks.length,
      l.nodes.filter((n) => n.kind === 'split' || n.kind === 'join').length,
    )
    for (const t of l.trunks) assert.match(t.d, /^M[\d.]+ [\d.]+ H[\d.]+ M[\d.]+ [\d.]+ V[\d.]+$/)
    for (const f of l.flows) {
      const from = l.lookup.get(f.source),
        to = l.lookup.get(f.target)
      assert(from && to)
      assert.match(f.d, /^M[\d.]+ [\d.]+ [HV]/)
      if (f.condition) {
        assert(f.labelX > from.x + from.width && f.labelX < to.x)
        assert.equal(f.labelY, f.lane)
      }
    }
  }
  assert(board.lanes[0].flows.some((f) => !f.d.includes('H')))
  assert.deepEqual(processBoard([]), { lanes: [], width: 0, height: 0 })
})
