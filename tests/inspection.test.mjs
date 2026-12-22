import test from 'node:test'
import assert from 'node:assert/strict'
import { inspectionSources, verifiedReadings } from '../src/server/inspection.mjs'
import { inspectionGraph } from '../src/diagram/inspection.mjs'

const projection = { source: 'web', target: 'api', label: 'HTTP' }
const model = {
  nodes: [
    { id: 'web', name: 'Клиент' },
    { id: 'api', name: 'Сервер' },
  ],
  edges: [projection],
}
const from = { id: 'load', file: 'web.js', name: 'load', unit: 'web' }
const to = { id: 'list', file: 'api.js', name: 'list', unit: 'api' }
const edge = { file: from.file, line: 9, projection, source: from.id, target: to.id }
const index = {
  facts: {
    nodes: [from, to, { id: 'file:web.js', unit: 'web' }],
    edges: [edge, { ...edge, line: 12 }],
  },
}
const samples = [{ file: from.file, lines: [[9, 'fetch("/list")']] }]
const item = {
  file: from.file,
  component: 'Загрузка',
  line: 9,
  detail: 'Получает список',
  operations: [0],
}

test('Разбор принимает только видимые строки и операции', () => {
  const sources = inspectionSources(index, model, samples)
  assert.equal(sources.get(from.file).operations.size, 1)
  for (const change of [{ file: to.file }, { line: 12 }, { operations: [1] }]) {
    assert.throws(() => verifiedReadings(sources, { files: [{ ...item, ...change }] }))
  }
  assert.throws(() => verifiedReadings(sources, { files: [] }))
  assert.throws(() => verifiedReadings(sources, { files: [item, item] }))
  const hidden = inspectionSources(index, { ...model, edges: [] }, samples)
  assert.equal(hidden.get(from.file).operations.size, 0)
})

test('Карта пуста до первого ответа и строится из проверенных выводов на C2–C4', () => {
  const sources = inspectionSources(index, model, samples)
  const readings = verifiedReadings(sources, { files: [item] })
  for (const level of ['C2', 'C3', 'C4']) {
    assert.equal(inspectionGraph(model, [], level).graph.nodes.length, 0)
    const { graph, citations } = inspectionGraph(model, readings, level)
    assert.equal(graph.nodes.length, 2)
    assert.equal(graph.edges.length, 1)
    assert.deepEqual([...citations.values()], [{ file: from.file, line: 9 }])
  }
  const components = inspectionGraph(model, readings, 'C3')
  assert.equal(components.graph.nodes[0].name, item.component)
  const code = inspectionGraph(model, readings, 'C4')
  assert.equal(code.graph.nodes[0].name, from.name)
})
