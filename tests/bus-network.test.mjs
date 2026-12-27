import assert from 'node:assert/strict'
import test from 'node:test'
import { busLabels, busNetwork } from '../src/diagram/busNetwork.mjs'
import { headers, routeNested } from '../src/diagram/routing.mjs'

const box = (id, x, y) => ({ id, x, y, w: 100, h: 56 })
const nodes = [
  box('read', 180, 150),
  box('write', 180, 330),
  box('api', 180, 510),
  box('store', 520, 240),
  box('batch', 520, 420),
  box('nginx', 460, 860),
  box('standalone', 180, 860),
]
const frames = [
  { x: 0, y: 0, width: 700, height: 610, header: 76 },
  { x: 0, y: 680, width: 700, height: 270, header: 86 },
]
const boxes = new Map(nodes.map((n) => [n.id, n]))
const edges = [
  { source: 'nginx', target: 'api' },
  { source: 'nginx', target: 'read' },
  { source: 'nginx', target: 'write' },
  { source: 'api', target: 'store' },
  { source: 'batch', target: 'api', both: true },
  { source: 'write', target: 'api' },
  { source: 'read', target: 'api' },
]

function crosses(a, b, r) {
  return (
    Math.min(a.x, b.x) < r.x + r.w &&
    Math.max(a.x, b.x) > r.x - r.w &&
    Math.min(a.y, b.y) < r.y + r.h &&
    Math.max(a.y, b.y) > r.y - r.h
  )
}

function checkPath(path, obstacles) {
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1],
      b = path[i]
    assert.notEqual(a.x === b.x, a.y === b.y, 'Участок должен быть прямым и ненулевой длины')
    assert.ok(!obstacles.some((r) => crosses(a, b, r)), 'Линия пересекает карточку или заголовок')
  }
}

test('Шина обходит заголовки и карточки и ведёт к обоим концам каждой связи', () => {
  const { paths, sections, junctions } = busNetwork(edges, boxes, frames)
  const obstacles = [...nodes, ...headers(frames)]
  assert.deepEqual([...paths.keys()], edges)
  for (const e of edges) {
    const path = paths.get(e)
    assert.equal(path[0].id, e.source)
    assert.equal(path.at(-1).id, e.target)
    checkPath(path, obstacles)
  }
  assert.ok(junctions.length)
  for (const { a, b } of sections) checkPath([a, b], obstacles)
  const ends = sections.flatMap((s) => [s.a, s.b]).filter((p) => p.terminal)
  assert.deepEqual(
    ends.map((p) => p.id).sort(),
    nodes
      .slice(0, -1)
      .map((n) => n.id)
      .sort(),
  )
})

test('Участок открывает только проходящие через него пары, включая встречную связь один раз', () => {
  const { paths, sections } = busNetwork(edges, boxes, frames)
  for (const { a, b, edges: members } of sections) {
    const expected = edges.filter((edge) => {
      const points = paths.get(edge)
      return points.slice(1).some((q, i) => {
        const p = points[i]
        return [a, b].every(
          ({ x, y }) =>
            x >= Math.min(p.x, q.x) &&
            x <= Math.max(p.x, q.x) &&
            y >= Math.min(p.y, q.y) &&
            y <= Math.max(p.y, q.y),
        )
      })
    })
    assert.ok(expected.length)
    assert.deepEqual(members, expected)
  }
  const outlet = (id) => sections.find(({ a, b }) => a.id === id || b.id === id)
  assert.deepEqual(outlet('nginx').edges, edges.slice(0, 3))
  assert.deepEqual(outlet('batch').edges, [edges[4]])
  assert.deepEqual(outlet('api').edges, [edges[0], ...edges.slice(3)])
})

test('Счётчики не закрывают карточки, заголовки и другие метки при смене масштаба', () => {
  const network = busNetwork(edges, boxes, frames)
  assert.ok(busLabels(network, 1).length)
  for (const zoom of [0.25, 0.5, 1, 2]) {
    const labels = busLabels(network, zoom)
    for (const [i, p] of labels.entries()) {
      assert.ok(p.edges.length > 1)
      assert.ok(network.sections.some((s) => s.edges === p.edges))
      assert.ok(
        network.obstacles.every(
          (r) => Math.abs(p.x - r.x) >= r.w + 20 / zoom || Math.abs(p.y - r.y) >= r.h + 13 / zoom,
        ),
      )
      assert.ok(labels.slice(i + 1).every((q) => Math.hypot(p.x - q.x, p.y - q.y) * zoom > 46))
    }
  }
})

test('Полная схема сохраняет каждую пару при объединении сотен вызовов', () => {
  const many = Array.from({ length: 24 }, (_, i) =>
    box('n' + i, (i % 4) * 304, Math.floor(i / 4) * 168),
  )
  const all = many.flatMap((a, i) => many.slice(i + 1).map((b) => ({ source: a.id, target: b.id })))
  const network = busNetwork(all, new Map(many.map((n) => [n.id, n])), [])
  assert.equal(network.paths.size, 276)
  for (const e of all) checkPath(network.paths.get(e), many)
  assert.ok(network.sections.length < all.length)
})

test('Невозможность объединить все связи оставляет доступной обычную прокладку линий', () => {
  for (const list of [
    [],
    [...edges, { source: 'read', target: 'read' }],
    [...edges, { source: 'missing', target: 'read' }],
  ])
    assert.equal(busNetwork(list, boxes, frames), undefined)
  const large = new Map(boxes)
  for (let i = 0; i < 100; i++) large.set('r' + i, box('r' + i, i * 347, i * 207))
  assert.equal(busNetwork(edges, large, frames), undefined)
})

test('Боковое ответвление соединяется с шиной без крюка до центра и обратно', () => {
  const nodes = [
    box('one', 300, 100),
    box('two', 300, 260),
    box('three', 300, 420),
    box('four', 600, 370),
    box('entry', 0, 250),
    box('api', 390, 800),
    box('db', 1080, 1050),
  ]
  const edges = nodes.filter((n) => n.id !== 'api').map((n) => ({ source: 'api', target: n.id }))
  const network = busNetwork(edges, new Map(nodes.map((n) => [n.id, n])), [])
  const path = network.paths.get(edges.at(-1))
  checkPath(path, nodes)
  assert.equal(path.length, 4)
  assert.equal(path[1].y, path[2].y)
  assert.ok(
    network.sections.every(
      (s) => !s.edges.includes(edges.at(-1)) || Math.min(s.a.y, s.b.y) >= path[1].y,
    ),
  )
})

test('Отдельная линия при занятом входе не разворачивается через соседнюю карточку', () => {
  const first = { id: 'a', x: 508, y: 367, w: 118, h: 63 }
  const middle = { ...first, id: 'b', y: 535 }
  const target = { ...first, id: 'c', y: 703 }
  const nodes = [first, middle, target]
  const tracks = [
    [
      { x: 508, y: 603 },
      { x: 508, y: 635 },
    ],
  ]
  for (const from of [first, middle]) {
    routeNested(
      from,
      target,
      nodes,
      [{ x: 366, y: 212, width: 563, height: 578, header: 92 }],
      tracks,
    )
    checkPath(tracks.at(-1), nodes)
  }
  assert.equal(tracks.length, 3)
})
