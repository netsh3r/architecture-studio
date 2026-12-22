import test from 'node:test'
import assert from 'node:assert/strict'
import { modelArgs } from '../src/server/assistant.mjs'
import { chain } from '../src/shared/graph.mjs'
import { applyComponents, componentDraft, insideGraph, saveInside } from '../src/diagram/inside.mjs'
import { mockFlow, mockStreams } from '../src/diagram/mock.mjs'
import { withNeighbors } from '../src/diagram/context.mjs'
import { validate } from '../src/shared/model.mjs'
import { reconcile } from '../src/shared/reconcile.mjs'

const original = chain({ title: 'Проверка', nodes: [], edges: [] }, 'Сайт → API')

test('Соседи C2 и мок-ответ базы не записываются в план C3', () => {
  const model = chain(original, 'API → База')
  model.edges[1].label = 'Чтение'
  const [, api, database] = model.nodes
  const graph = insideGraph(model, api, [])
  const scene = withNeighbors(model, api, graph)
  assert.equal(scene.nodes.filter((node) => node.context).length, 2)
  const query = scene.edges.find((edge) => edge.target === database.id)
  const reply = scene.edges.find((edge) => edge.source === database.id)
  assert.equal(reply.basis, 'Мок-ответ')
  assert.equal(reply.target, query.source)
  const saved = validate(saveInside(model, api.id, scene))
  assert.deepEqual(saved.edges, model.edges)
  assert.equal(saved.c4.components.length, graph.nodes.length)
})

test('Вызов из кода имеет приоритет над предположением по названию', () => {
  const [site, api] = original.nodes
  const graph = insideGraph(original, api, [])
  const target = graph.nodes[1].id
  graph.calls = [{ source: site.id, target, label: 'validate()' }]
  const scene = withNeighbors(original, api, graph)
  const incoming = scene.edges.filter((edge) => edge.source === site.id)
  assert.equal(incoming.length, 1)
  assert.equal(incoming[0].target, target)
})

test('Три мок-потока передают данные независимо', () => {
  const streams = mockStreams(chain(original, 'API → База'))
  assert.equal(new Set(streams.map(([frame]) => frame.input.id)).size, 3)
  assert.equal(new Set(streams.map(([frame]) => frame.input.amount)).size, 3)
  for (const [first, second] of streams) {
    assert.deepEqual(second.input, first.output)
  }
})

test('Параллельное перемещение не мешает переименованию, а два разных имени конфликтуют', () => {
  const draft = structuredClone(original)
  const latest = structuredClone(original)
  draft.nodes[1].name = 'Сервер'
  latest.nodes[1].x += 40
  const result = reconcile(original, draft, latest)
  assert.equal(result.nodes[1].name, 'Сервер')
  assert.equal(result.nodes[1].x, latest.nodes[1].x)
  latest.nodes[1].name = 'Другой сервер'
  assert.throws(() => reconcile(original, draft, latest), /Конфликт/)
})

test('Внутренняя структура сохраняет связи и передаёт результат следующему компоненту', () => {
  const unit = original.nodes[1]
  const plan = insideGraph(original, unit, [])
  assert.equal(plan.example, true)
  const saved = validate(saveInside(original, unit.id, plan))
  const graph = insideGraph(saved, unit, [])
  assert.equal(graph.example, false)
  assert.deepEqual(graph.edges, plan.edges)
  const [api, rules, storage] = mockFlow(graph)
  assert.deepEqual(rules.input, api.output)
  assert.equal(storage.input.valid, true)
  assert.equal(storage.output.record.id, api.input.id)
})

test('Генерация C3 не захватывает пример, не меняет C2 и не создаёт методы', () => {
  const unit = original.nodes[1]
  const example = insideGraph(original, unit, [])
  assert.equal(componentDraft(unit, example).model.nodes.length, 0)
  const model = saveInside(original, unit.id, example)
  const graph = insideGraph(model, unit, [])
  const draft = componentDraft(unit, graph)
  assert.ok(draft.model.nodes.every((node) => !('functions' in node)))
  const next = chain(draft.model, 'Репозиторий → Архив')
  const updated = applyComponents(model, unit, graph, draft.originals, next)
  validate(updated)
  assert.deepEqual(updated.nodes, original.nodes)
  assert.deepEqual(updated.edges, original.edges)
  assert.deepEqual(updated.c4.components[0].functions, ['parseRequest'])
  assert.deepEqual(updated.c4.components.at(-1).functions, [])
  assert.equal(updated.c4.components.length, 4)
})

test('Встречные связи дают один конечный проход с ответом', () => {
  const cycle = chain(original, 'API → Сайт')
  const frames = mockFlow(cycle)
  assert.equal(frames.length, 3)
  assert.equal(frames.at(-1).node.id, frames[0].node.id)
})

test('Глубина рассуждения проверяется по каталогу выбранной модели', () => {
  const catalog = [{ id: 'test', levels: ['high'] }]
  const args = modelArgs(catalog, { engine: 'test', effort: 'high' })
  assert.deepEqual(args.slice(0, 2), ['--model', 'test'])
  assert.equal(args.at(-1), 'model_reasoning_effort="high"')
  assert.throws(() => modelArgs(catalog, { engine: 'test', effort: 'low' }))
})
