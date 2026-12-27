import test from 'node:test'
import assert from 'node:assert/strict'
import { fileLayout, fileViewport } from '../src/ui/fileLayout.mjs'

const call = (source, target) => ({ source, target, items: [{ type: 'CALLS' }] })
const method = (id, line) => ({
  id,
  frameKey: 'file',
  kind: 'method',
  source: { line },
  x: 80,
  y: 70,
})

function example() {
  const activeFrame = {
    key: 'file',
    scope: 'parent',
    kind: 'file',
    name: 'price.js',
    x: 150,
    y: 80,
  }
  return {
    activeFrame,
    frames: [{ key: 'parent', name: 'Заказы' }, activeFrame],
    nodes: [
      method('total', 30),
      method('sum', 10),
      method('price', 20),
      { id: 'form', kind: 'file' },
      { id: 'list', kind: 'file' },
      { id: 'rates', kind: 'component' },
      { id: 'other', kind: 'component' },
    ],
    allEdges: [
      call('form', 'price'),
      call('list', 'price'),
      call('price', 'rates'),
      call('sum', 'other'),
    ],
  }
}

test('Фокус собирает объявления по строкам и сохраняет связи и расположение исходного плана', () => {
  const model = example()
  const original = structuredClone(model)
  const view = fileLayout(model, 'price', 1060, 820)
  assert.deepEqual(model, original)
  assert.equal(view.activeFrame.parentName, 'Заказы')
  assert.deepEqual(
    view.nodes.map((n) => n.id),
    ['sum', 'price', 'total', 'form', 'list', 'rates'],
  )
  assert.deepEqual(view.edges, model.allEdges.slice(0, 3))
  for (const e of model.allEdges.slice(0, 3)) {
    const [path, x, y] = view.fileWiring.get(e).arm
    assert.match(path, /^M/)
    assert.doesNotMatch(path, /NaN|undefined/)
    assert.ok(Number.isFinite(x) && Number.isFinite(y))
  }
  const [a, b, out] = view.nodes.filter((n) => n.filePeer)
  assert.ok(a.x + a.w < 0 && b.x + b.w < 0 && out.x > view.activeFrame.w)
  assert.ok(a.y + a.h < b.y)
})

test('В узком окне входы идут сверху, выходы снизу, остаётся место для управления', () => {
  for (const [width, height] of [
    [520, 950],
    [398, 820],
    [365, 610],
    [365, 306],
  ]) {
    const view = fileLayout(example(), 'price', width, height)
    const [a, b, out] = view.nodes.filter((n) => n.filePeer)
    assert.ok(a.x + a.w < b.x)
    assert.ok(a.y + a.h < 0 && b.y + b.h < 0 && out.y > view.activeFrame.h)
    const host = { clientWidth: width, clientHeight: height }
    const { x, y, zoom } = fileViewport(view, host, true)
    for (const n of [...view.nodes, view.activeFrame]) {
      assert.ok(x + n.x * zoom >= 8 && x + (n.x + n.w) * zoom <= width - 8)
      assert.ok(y + n.y * zoom >= 48 && y + (n.y + n.h) * zoom <= height - 48)
    }
  }
  const rows = (all) => fileLayout(example(), 'price', 365, 306, all).nodes.filter((n) => n.fileRow)
  assert.deepEqual(
    rows(false).map((n) => n.id),
    ['price'],
  )
  assert.equal(rows(true).length, 3)
  const full = fileLayout(example(), 'price', 365, 306, true)
  assert.equal(full.activeFrame.shown, 3)
  const host = { clientWidth: 365, clientHeight: 306 }
  const { y, zoom } = fileViewport(full, host, true)
  for (const n of full.nodes) {
    assert.ok(y + n.y * zoom >= 48 && y + (n.y + n.h) * zoom <= host.clientHeight - 48)
  }
})

test('Дуги между строками проходят снаружи, внешние вызовы остаются над файлом', () => {
  const model = example()
  const first = call('price', 'sum'),
    last = call('total', 'sum')
  model.allEdges.push(first, last, call('form', 'sum'))
  const view = fileLayout(model, 'sum', 1100, 850)
  const peer = view.nodes.find((n) => n.id === 'form')
  assert.ok(peer.y + peer.h < 0)
  const [near, far] = [first, last].map((e) => view.fileWiring.get(e).arm[0])
  assert.match(near, /Q-/)
  assert.match(far, /Q-/)
  assert.ok(Number(near.split(' ').at(-1)) > Number(far.split(' ').at(-1)))
  assert.equal(view.fileWiring.size, 4)
})

test('Планы, сравнения, сложные ветки и встречные вызовы сохраняют полную схему', () => {
  for (const change of [
    (m) => (m.nodes[0].planned = true),
    (m) => (m.allEdges[0].delta = 'removed'),
    (m) => (m.allEdges[0].items[0].planned = true),
    (m) => m.allEdges.push(call('price', 'form')),
    (m) => m.allEdges.push(call('price', 'price')),
    (m) => m.allEdges.push(call('other', 'price')),
    (m) => m.nodes.push(...Array.from({ length: 8 }, (_, i) => method('new' + i, i + 40))),
  ]) {
    const model = example()
    change(model)
    assert.equal(fileLayout(model, 'price', 520, 800), undefined)
  }
  assert.equal(fileLayout(example(), 'rates', 1200, 800), undefined)
})
