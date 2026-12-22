import test from 'node:test'
import assert from 'node:assert/strict'
import { compactLayout } from '../src/diagram/component-layout.mjs'
import { withNeighbors } from '../src/diagram/context.mjs'

test('C3 распределяет 404 компонента без вызовов по сетке без потерь', () => {
  const ids = Array.from({ length: 404 }, (_, index) => 'part-' + index)
  const parts = ids.map((id) => ({ id }))
  const nodes = compactLayout(parts, [])
  const columns = new Set(nodes.map((node) => node.x))
  const rows = new Set(nodes.map((node) => node.y))
  const actual = nodes.map((node) => node.id)
  assert.deepEqual(actual, ids)
  assert.ok(columns.size >= 15 && columns.size <= 25)
  assert.ok(rows.size <= 25)
  assert.equal(new Set(nodes.map(({ x, y }) => x + ',' + y)).size, ids.length)
})

test('Внешний вызов и цикл остаются над сеткой при раскрытии всех блоков', () => {
  const client = { id: 'web', kind: 'client' }
  const calls = [{ source: client.id, target: 'api' }]
  const edges = [
    { source: 'a', target: 'b' },
    { source: 'b', target: 'a' },
  ]
  const loose = Array.from({ length: 40 }, (_, index) => 'helper-' + index)
  const parts = [...loose, 'api', 'a', 'b'].map((id) => ({ id }))
  const nodes = compactLayout(parts, [...calls, ...edges])
  const linked = nodes.slice(loose.length)
  const bottom = Math.max(...linked.map((node) => node.y))
  assert.ok(nodes.slice(0, loose.length).every((node) => node.y > bottom))

  const model = { nodes: [client], edges: [] }
  function clientHeight(visible) {
    const graph = withNeighbors(model, { id: 'server' }, { nodes: visible, edges, calls })
    return graph.nodes.find((node) => node.context).y
  }
  assert.equal(clientHeight(linked), clientHeight(nodes))
})

test('Ручная позиция сохраняется, а остальные компоненты её обходят', () => {
  const fixed = { id: 'saved', x: 32, y: 62 }
  const others = Array.from({ length: 12 }, (_, index) => ({ id: 'auto-' + index }))
  const nodes = compactLayout([...others, fixed], [])
  assert.deepEqual(nodes.at(-1), fixed)
  for (const { x, y } of nodes.slice(0, -1)) {
    assert.ok(Math.abs(x - fixed.x) >= 212 || Math.abs(y - fixed.y) >= 88)
  }
})
