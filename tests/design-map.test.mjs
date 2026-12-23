import test from 'node:test'
import assert from 'node:assert/strict'
import {
  newDesign,
  designView,
  addFlow,
  designModel,
  commitLevel,
  undoLevel,
} from '../src/ui/design.mjs'
import { buildSequence, latestRequest } from '../src/ui/hierarchy.mjs'

const add = (doc, text) =>
  commitLevel(doc, doc.scope, { model: addFlow(designModel(doc, doc.scope), text) }, text)
function enter(doc, name) {
  const node = designView(doc).nodes.find((n) => n.name === name)
  assert.ok(node.expandable)
  return { ...doc, scope: node.child }
}

test('Новый проект из текста раскладывается в C1–C4 с сохранением родительских связей, изоляцией веток и возвратом', () => {
  const root = add(newDesign('Магазин'), 'Покупатель → Магазин → Банк')
  const view = designView(root)
  assert.deepEqual(
    view.nodes.map((n) => n.kind),
    ['person', 'system', 'external'],
  )
  assert.equal(view.level, 'C1')
  assert.equal(buildSequence(view).steps.length, 2)
  const system = add(enter(root, 'Магазин'), 'Сайт → API → PostgreSQL')
  const api = add(enter(system, 'API'), 'Корзина → Заказы → Оплата')
  const classes = add(enter(api, 'Заказы'), 'OrderService → Store')
  const methods = add(enter(classes, 'OrderService'), 'get → list')
  const current = designView(JSON.parse(JSON.stringify(methods)))
  assert.deepEqual(
    current.nodes.map((n) => n.kind),
    ['method', 'method'],
  )
  assert.deepEqual(
    current.parents.map((p) => p.level),
    ['C4', 'C3', 'C2', 'C1'],
  )
  assert.deepEqual(
    current.trail.map((n) => n.name),
    ['Магазин', 'Магазин', 'API', 'Заказы', 'OrderService'],
  )
  const other = enter({ ...methods, scope: api.scope }, 'Оплата')
  assert.equal(designView(other).nodes.length, 0)
  const expanded = add(other, 'Payment')
  assert.equal(designView({ ...expanded, scope: methods.scope }).nodes.length, 2)
  assert.deepEqual(designView({ ...expanded, scope: 'root' }).links, view.links)
})
test('Отмена восстанавливает описание, ответ без существующего блока или пустая цепочка не стирает план', () => {
  const doc = add(newDesign('Библиотека'), 'Читатель → Библиотека')
  const next = add(doc, 'Библиотека → Почта')
  const undone = undoLevel(next)
  assert.equal(undone.levels.root.draft, 'Библиотека → Почта')
  assert.deepEqual(undone.levels.root.model, doc.levels.root.model)
  assert.throws(
    () => commitLevel(next, 'root', { model: doc.levels.root.model }, 'удаление'),
    /пропал/,
  )
  assert.throws(() => add(doc, 'Автор → '), /путь/)
  assert.equal(doc.levels.root.model.nodes.length, 2)
})
test('При отмене генерации в одном блоке запоздалый ответ не может изменить другой блок', async () => {
  const task = latestRequest()
  const wait = Promise.withResolvers()
  const root = add(newDesign('Магазин'), 'Магазин')
  let doc = enter(root, 'Магазин')
  const late = task.start(
    () => wait.promise,
    (result) => {
      doc = add(doc, result)
    },
    assert.fail,
  )
  task.cancel()
  doc = { ...doc, scope: 'root' }
  wait.resolve('База данных')
  await late
  assert.deepEqual(
    designView(doc).nodes.map((n) => n.name),
    ['Магазин'],
  )
})
