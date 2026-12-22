import test from 'node:test'
import assert from 'node:assert/strict'
import { schemaCatalog } from '../src/shared/schema.mjs'
import { matchingNotes } from '../src/server/follow.mjs'
import { extendPlan, planDraft, planScope, savePlan, withPlan } from '../src/shared/plans.mjs'
import { changedRange, methodAt, writingBlock } from '../src/shared/writing.mjs'
import { reconcile } from '../src/shared/reconcile.mjs'
import { syntaxTokens } from '../src/server/syntax.mjs'
import {
  componentDetail,
  databaseDetail,
  neighborhood,
  resourceDetail,
} from '../src/diagram/details.mjs'
import { tableDiagram, tableOverview } from '../src/diagram/table-layout.mjs'
import { connectionBuses } from '../src/diagram/buses.mjs'

test('Обзор БД группирует соседей, поднимает ключи и не теряет отдельные таблицы', () => {
  const nodes = Array.from({ length: 16 }, (_, index) => {
    const id = 'table' + index
    return { id, name: id, fields: ['a', 'b', 'c', 'id · INT · PK'] }
  })
  const edges = nodes.slice(1, 11).map((node) => ({
    source: node.id,
    target: 'table0',
    label: 'parent → id',
  }))
  const view = { nodes, edges }
  assert.equal(tableOverview(view).nodes.length, 11)
  assert.deepEqual(tableOverview(view, 'table15').nodes, [nodes[15]])
  const all = tableOverview(view, '*')
  const grid = tableDiagram(all, connectionBuses(all), 1440)
  assert.equal(new Set(grid.nodes.map((node) => node.x)).size, 4)
  assert.equal(new Set(grid.nodes.map((node) => node.y)).size, 4)
  assert.deepEqual(grid.nodes[0].preview[0].keys, ['PK'])
  assert.equal(nodes[0].fields[0], 'a')
  const focus = tableOverview(view, 'table5')
  assert.deepEqual(focus.nodes, [nodes[0], nodes[5]])
  const mobile = tableDiagram(focus, connectionBuses(focus), 375)
  assert.match(mobile.links[0].path, /^M/)
  assert.equal(mobile.nodes[0].id, 'table5')
})

test('Правка выбирает один вложенный метод, компонент и контейнер', () => {
  const where = { file: 'service/index.js', unit: 'api' }
  const outer = { ...where, id: 'api.mod', line: 1, end: 30, module: true }
  const inner = { ...where, id: 'api.save', line: 2, end: 8 }
  const other = { ...inner, file: 'client/index.js', id: 'api.other' }
  const { line } = changedRange('start\r\nold', 'start\nnew')
  assert.deepEqual(changedRange('a\nb', 'a\nx\nb'), { line: 2, end: 2 })
  const fn = methodAt([other, outer, inner], { ...where, line })
  assert.equal(fn, inner)
  assert.equal(writingBlock([{ id: 'api' }], fn), 'api')
  assert.equal(writingBlock([{ id: 'logic', members: [inner] }], fn), 'logic')
  assert.equal(writingBlock([{ id: 'save', fn }], fn), 'save')
  assert.equal(writingBlock([{ id: 'wrong', members: [other] }], fn), undefined)
})

test('Изменение поля привязано ко второй таблице в одном файле', () => {
  const file = 'init.sql'
  const text = 'CREATE TABLE a(id INT);\nCREATE TABLE b(\n  amount INT\n);'
  const { tables } = schemaCatalog([{ file, text }])
  const nodes = tables.map((table) => ({ ...table, id: table.name }))
  assert.equal(writingBlock(nodes, { file, id: 'init', atLine: 3 }), 'b')
})

test('План C4 сохраняет ссылку при сдвиге метода и не копирует исходник', () => {
  const fn = { id: 'api.1', name: 'save', file: 'api.js', calls: [], source: 'return secret' }
  const part = { id: 'store', name: 'Запись', kind: 'part', members: [fn] }
  const scope = planScope(part, 'api')
  const graph = componentDetail(part, [fn])
  const draft = planDraft(part, graph)
  assert.doesNotMatch(JSON.stringify(draft.model), /secret/)
  const block = { ...draft.model.nodes[0], id: 'audit', name: 'Аудит' }
  const edge = { source: 'item_0', target: 'audit', label: 'Событие' }
  const response = { ...draft.model, nodes: [...draft.model.nodes, block], edges: [edge] }
  const proposal = extendPlan(scope, undefined, draft, response)
  const model = { title: 'Тест', nodes: [], edges: [] }
  const saved = savePlan(model, proposal)
  assert.equal(model.plans, undefined)
  assert.doesNotMatch(JSON.stringify(saved), /secret/)
  const moved = { ...fn, id: 'api.2', line: 30 }
  const view = withPlan(componentDetail({ ...part, members: [moved] }, [moved]), saved.plans[0])
  assert.equal(view.edges[0].source, moved.id)
  assert.equal(view.edges[0].target, view.nodes[1].id)
  assert.throws(() => savePlan(saved, proposal), /уже изменился/)
  const renamed = { ...model, title: 'Обновление' }
  assert.deepEqual(reconcile(model, saved, renamed).plans, saved.plans)
})

test('Печать сохраняет текст и цвета обеих тем для разных языков', async () => {
  const examples = {
    'view.jsx': 'function View() {\n  return <p>Привет</p>\n}',
    'api.cs': 'public int Read() => 5;',
    'form.dart': 'String name() => "Анна";',
    'lib.rs': 'fn total() -> i32 { 3 }',
  }
  for (const [file, source] of Object.entries(examples)) {
    const tokens = await syntaxTokens({ file, source })
    const rows = tokens.map((line) => line.map((part) => part.content).join(''))
    assert.equal(rows.join('\n'), source)
    assert.ok(
      tokens.flat().every(({ htmlStyle }) => htmlStyle['--shiki-dark'] && htmlStyle['--shiki-light']),
    )
  }
})

test('Пояснение привязано к уникальной строке и сохраняет цель', () => {
  const source = 'return x\n  show(true)\nreturn x'
  const note = { title: 'Окно', what: 'Показывает окно', why: 'По нажатию', goal: 'Прочитать справку' }
  const patch = { ...note, hunks: [['+show(true)', '+return x']] }
  assert.deepEqual(matchingNotes(source, [patch]), { 2: note })
})

test('C4 открывает только таблицы выбранного хранилища и сохраняет ключи', () => {
  const db = { id: 'local', kind: 'database' }
  const remote = { id: 'remote', kind: 'database' }
  const model = { nodes: [db, remote] }
  const text = `
    -- CREATE TABLE ignored (id int);
    CREATE TABLE "account" (id INTEGER PRIMARY KEY);
    CREATE TABLE payment (
      debit INTEGER REFERENCES account(id),
      credit INTEGER, total NUMERIC(10, 2),
      PRIMARY KEY (debit, credit),
      CONSTRAINT fk FOREIGN KEY (credit) REFERENCES account(id)
    );`
  const other = { file: 'remote.sql', text: 'CREATE TABLE private_data(id INT)' }
  const resource = { ...db, files: new Set(['init.sql']) }
  const catalog = schemaCatalog([{ file: 'init.sql', text }, other], [], [resource])
  const view = databaseDetail(catalog, db, model)
  assert.deepEqual(
    view.nodes.map((node) => node.id),
    ['account', 'payment'],
  )
  assert.ok(view.nodes[1].fields.includes('total · NUMERIC(10, 2)'))
  assert.deepEqual(
    view.edges.map((edge) => edge.label),
    ['debit → id', 'credit → id'],
  )
  assert.equal(view.nodes[1].line, 4)
})

test('C4 отличает методы плана от исходников и не записывает примеры в модель', () => {
  const fn = { id: 'api.save', name: 'save', params: 'dto', calls: ['db.insert'] }
  const target = { id: 'db.insert', name: 'insert', calls: [] }
  const part = { members: [fn], functions: ['save', 'find(id) → Record'] }
  const view = componentDetail(part, [fn, target])
  assert.deepEqual(view.edges, [{ source: fn.id, target: target.id, label: 'Вызов' }])
  assert.deepEqual(view.nodes[0].fields, ['Вход · dto'])
  assert.ok(view.nodes[2].fields.includes('Выход · Record'))
  const empty = { name: 'Репозиторий', members: [], functions: [] }
  assert.match(componentDetail(empty, []).note, /Пример/)
  assert.deepEqual(empty.functions, [])
})

test('Направление операций очереди учитывает отправителя и подписчика', () => {
  const queue = { id: 'events', kind: 'queue', name: 'События' }
  const op = { to: queue.id, label: 'Доставка' }
  const producer = { id: 'send', operations: [op] }
  const consumer = { id: 'receive', operations: [{ ...op, reverse: true }] }
  const view = resourceDetail(queue, [producer, consumer])
  assert.deepEqual(view.edges, [
    { source: 'send', target: 'events', label: 'Доставка' },
    { source: 'events', target: 'receive', label: 'Доставка' },
  ])
  assert.match(resourceDetail(queue, []).note, /Пример/)
})

test('Фокус сохраняет доступ к отдельным объектам и ко всей схеме', () => {
  const nodes = Array.from({ length: 10 }, (_, index) => ({ id: String(index) }))
  const edges = [{ source: '1', target: '2' }]
  const view = { nodes, edges }
  assert.deepEqual(neighborhood(view, '2').nodes, [nodes[1], nodes[2]])
  assert.deepEqual(neighborhood(view, '7').nodes, [nodes[7]])
  assert.equal(neighborhood(view, '*'), view)
})

test('Описание из документа уступает место SQL после появления миграции', () => {
  const text = '### Клиент (Client)\n\nИмя, код, город.\n\n### Заказ (Order)\n\nКлиент, сумма, дата.'
  const doc = { file: 'docs/domain.md', text }
  const database = { id: 'store', kind: 'database' }
  const model = { nodes: [database] }
  const draft = databaseDetail(schemaCatalog([doc]), database, model)
  assert.match(draft.note, /условные/)
  assert.equal(draft.edges[0].target, 'Client')
  const migration = { file: 'init.sql', text: 'CREATE TABLE customers(id INT)' }
  const actual = databaseDetail(schemaCatalog([doc, migration]), database, model)
  assert.deepEqual(
    actual.nodes.map((node) => node.id),
    ['customers'],
  )
})
