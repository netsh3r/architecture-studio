import test from 'node:test'
import assert from 'node:assert/strict'
import {
  busPaths,
  busRoute,
  connectionBuses,
  directionOf,
  neighborhood,
  traceFrame,
} from '../src/diagram/buses.mjs'
import { classView } from '../src/diagram/classes.mjs'

const nodes = ['api', 'client', 'db', 'worker', 'queue'].map((id) => ({ id }))
const edges = [
  { source: 'client', target: 'api', label: 'Запрос' },
  { source: 'api', target: 'db', label: 'Чтение' },
  { source: 'api', target: 'db', label: 'Запись' },
  { source: 'api', target: 'client', label: 'Ответ' },
  { source: 'worker', target: 'queue', label: 'Публикация' },
]

test('Три связи у блока остаются отдельными, четвёртая объединяет только его связи', () => {
  const sparse = edges.filter((edge) => edge.label !== 'Ответ')
  const plain = connectionBuses({ nodes, edges: sparse })
  assert.equal(plain.buses.size, 0)
  assert.deepEqual(plain.single, sparse)

  const grouped = connectionBuses({ nodes, edges })
  assert.equal(grouped.buses.size, 1)
  assert.deepEqual(grouped.buses.get('api').links, edges.slice(0, 4))
  assert.equal(grouped.branches.length, 2)
  assert.deepEqual(grouped.single, [edges[4]])
  assert.deepEqual(connectionBuses({ nodes, edges: sparse }), plain)
})

test('Подсветка учитывает все операции и только прямых соседей блока', () => {
  const focus = neighborhood({ nodes, edges }, 'api')
  assert.equal(focus.incoming, 1)
  assert.equal(focus.outgoing, 3)
  assert.deepEqual([...focus.sources], ['client'])
  assert.deepEqual([...focus.targets], ['db', 'client'])
  assert.equal(focus.roles.get('api'), 'center')
  assert.equal(focus.roles.get('client'), 'both')
  assert.equal(focus.roles.get('db'), 'outgoing')
  assert.equal(focus.roles.has('worker'), false)
  assert.equal(directionOf(edges[0], focus), 'incoming')
  assert.equal(directionOf(edges[3], focus), 'outgoing')
  assert.equal(directionOf(edges[4], focus), undefined)
  assert.equal(neighborhood({ nodes, edges }, 'missing'), null)
})

test('Встречные вызовы на одной стрелке подсвечивают оба направления с каждого конца', () => {
  const view = { nodes, edges: [{ source: 'client', target: 'api', both: true }] }
  for (const [id, peer] of [['api', 'client'], ['client', 'api']]) {
    const focus = neighborhood(view, id)
    assert.equal(focus.incoming, 1)
    assert.equal(focus.outgoing, 1)
    assert.equal(focus.roles.get(peer), 'both')
    assert.equal(focus.roles.get(id), 'center')
  }
})

test('Две шины делят одну ветку, а запрос и ответ движутся навстречу друг другу', () => {
  const calls = Array.from({ length: 4 }, (_, i) => ({
    source: i % 2 ? 'api' : 'db',
    target: i % 2 ? 'db' : 'api',
    label: 'Операция ' + i,
  }))
  const groups = connectionBuses({ nodes, edges: calls })
  assert.equal(groups.branches.length, 1)
  assert.deepEqual(groups.buses.get('api').links, calls)
  assert.deepEqual(groups.buses.get('db').links, calls)
  const boxes = new Map([
    ['api', { x: 100, y: 50, w: 100, h: 44 }],
    ['db', { x: 100, y: 250, w: 100, h: 44 }],
  ])
  const [request] = busRoute(groups.buses, boxes, 'api', 'db')
  const [reply] = busRoute(groups.buses, boxes, 'db', 'api')
  const points = (path) => path.slice(1).split('L')
  assert.deepEqual(points(request), points(reply).reverse())
  const [outgoing] = busRoute(groups.buses, boxes, 'api', 'db', 6)
  const [incoming] = busRoute(groups.buses, boxes, 'db', 'api', -6)
  assert.equal(points(outgoing)[0], '106,94')
  assert.equal(points(incoming).at(-1), '94,94')

  const paths = busPaths(groups, boxes)
  assert.equal(paths.length, 2)
  assert.ok(paths.every(({ path }) => !/NaN|undefined/.test(path)))
  assert.deepEqual(busPaths(groups, new Map()), [])
})

test('Предпросмотр использует размер холста рядом с панелью связей и над ней', () => {
  const view = { left: 0, top: 50, right: 900, bottom: 700 }
  const current = { left: 0, top: 0, scale: 1 }
  const a = { x: 150, y: 120, w: 100, h: 44 }
  const b = { x: 740, y: 580, w: 100, h: 44 }
  assert.equal(traceFrame(view, a, b, current), undefined)
  const overview = { ...current, scale: 0.5 }
  assert.equal(traceFrame(view, a, b, overview).scale, 1)

  const split = { ...view, left: 8, right: 570 }
  const frame = traceFrame(split, a, b, current)
  assert.ok(frame.x + (a.x - a.w) * frame.scale > split.left)
  assert.ok(frame.x + (b.x + b.w) * frame.scale < split.right)
  assert.deepEqual(traceFrame(split, b, a, current), frame)

  const stacked = { ...view, right: 375, bottom: 330 }
  const phone = traceFrame(stacked, a, b, current)
  assert.ok(phone.y + (a.y - a.h) * phone.scale > view.top)
  assert.ok(phone.y + (b.y + b.h + 24) * phone.scale < stacked.bottom)
  assert.equal(traceFrame({ ...view, bottom: 50 }, a, b, current), undefined)
})

test('C4 сохраняет разные операции пары классов и исключает повтор одного вызова', () => {
  const file = { unit: 'app', file: 'service.js', calls: [] }
  const target = { ...file, id: 'store', typeName: 'Store' }
  const labels = ['list()', 'get()', 'save()', 'remove()']
  const caller = {
    ...file,
    id: 'api',
    typeName: 'Api',
    calls: [target.id],
    operations: [...labels, labels[0]].map((label) => ({ label, next: target.id })),
  }
  const members = [caller, target]
  const graph = classView({ members }, members, { nodes: [] })
  assert.deepEqual(
    graph.edges.map((edge) => edge.label),
    labels,
  )
  assert.equal(connectionBuses(graph).branches.length, 1)
})
