import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, publicEncrypt } from 'node:crypto'
import { debug } from '../src/server/debug.mjs'
import { codeIndex } from '../src/server/index-code.mjs'
import { debugRows, debugFrame, outcome } from '../src/ui/flow/lab.mjs'
import { follow, confirmLine, editorState } from '../src/server/editor-link.mjs'
import { callEdges } from '../src/shared/graph.mjs'
import { architectureView, components } from '../src/diagram/c4.mjs'
import { architecturePeople } from '../src/shared/people.mjs'
import { validate } from '../src/shared/model.mjs'
const functions = codeIndex().functions,
  m = validate({
    title: 'Доставка',
    nodes: ['web', 'orders', 'db', 'events', 'outside'].map((id, i) => ({
      id,
      kind: ['client', 'service', 'database', 'queue', 'external'][i],
      tech: '',
      name: id,
      description: '',
      x: 0,
      y: 0,
    })),
    edges: [
      ['web', 'orders'],
      ['orders', 'db'],
      ['orders', 'events'],
      ['orders', 'outside'],
    ].map(([source, target]) => ({ source, target, label: 'Обмен' })),
  })
test('Уровни C4 разделяют контекст, контейнеры, компоненты и реализацию', () => {
  const [a, b, c] = [1, 2, 3].map((n) => architectureView(m, functions, n, 'orders'))
  assert.deepEqual(
    a.nodes.map((n) => n.kind),
    ['person', 'system', 'external'],
  )
  assert.equal(b.nodes.filter((n) => n.inside).length, 4)
  assert.equal(c.boundary, 'orders')
  assert.ok(c.edges.some((e) => e.label === 'findProduct()' && e.target === 'db'))
  const part = components('orders', functions).find((p) => p.name === 'Входной контракт')
  assert.equal(part.members.find((f) => f.id === 'orders.toDTO').params, '{ sku, qty }')
})
test('Сценарий уточняет общую роль и связывает её с первым интерфейсом', () => {
  const analysis = {
    id: 'review',
    name: 'Проверить схему',
    initiator: 'Пользователь редактора',
    trigger: 'Открывает карту',
    steps: [{ source: '@initiator', target: 'web', action: 'Открывает анализ', evidence: null }],
    outcome: { result: 'Показана схема', evidence: null },
    exceptions: [],
  }
  const background = {
    ...analysis,
    id: 'background',
    name: 'Фоновая запись',
    initiator: 'Процесс заказов',
    trigger: 'Поступило задание',
    steps: [{ source: 'orders', target: 'db', action: 'Пишет запись', evidence: null }],
  }
  const model = validate({
    ...m,
    scenarios: [analysis, background],
    c4: {
      description: 'Редактор',
      people: [
        {
          name: 'Пользователь',
          description: 'Работает через веб-клиент',
          action: 'Использует систему',
          uses: ['web'],
        },
      ],
      components: [],
    },
  })

  const people = architecturePeople(model)
  assert.equal(people.length, 1)
  assert.equal(people[0].name, analysis.initiator)
  assert.equal(people[0].entries[0].target.id, 'web')
  assert.deepEqual(people[0].entries[0].scenarios, [analysis])
  assert.equal(model.c4.people[0].name, 'Пользователь')
  const entry = architectureView(model, functions, 2).edges.find((edge) => edge.source === '@person0')
  assert.equal(entry.target, 'web')
  assert.equal(entry.label, 'Открывает анализ')
})
test('Внешний вызов API без роли в C4 не создаёт человека', () => {
  const model = validate({
    ...m,
    nodes: m.nodes.filter((node) => node.id === 'orders'),
    edges: [],
    scenarios: [
      {
        id: 'webhook',
        name: 'Принять событие',
        initiator: 'Внешняя система',
        trigger: 'Отправлен вебхук',
        steps: [{ source: '@initiator', target: 'orders', action: 'Передаёт событие', evidence: null }],
        outcome: { result: 'Событие принято', evidence: null },
        exceptions: [],
      },
    ],
  })

  assert.deepEqual(architecturePeople(model), [])
})
test('Проект с ролями и ещё не написанными компонентами', () => {
  const planned = validate({
    ...m,
    c4: {
      description: 'Касса',
      people: [
        { name: 'Кассир', description: 'Принимает оплату', action: 'Пробивает чек', uses: ['web'] },
      ],
      components: ['a', 'b'].map((id) => ({
        id,
        unit: 'orders',
        name: id,
        functions: [],
        description: 'Проект',
        links: id === 'a' ? [{ to: 'b', label: 'Формирует чек' }] : [],
      })),
    },
  })
  assert.equal(architectureView(planned, [], 1).nodes[0].name, 'Кассир')
  const view = architectureView(planned, [], 3, 'orders')
  assert.ok(view.edges.some((e) => e.label === 'Формирует чек'))
  assert.ok(view.nodes.filter((n) => n.inside).every((n) => n.open === 4))
  planned.c4.components.pop()
  assert.throws(() => validate(planned))
})
test('Параллельные операции различимы и в модели, и в исходнике', () => {
  const edge = m.edges[1]
  assert.throws(() => validate({ ...m, edges: [...m.edges, edge] }))
  validate({ ...m, edges: [...m.edges, { ...edge, label: 'Другая операция' }] })
  assert.deepEqual(
    callEdges(m, functions)
      .filter((e) => e.target === 'db')
      .map((e) => e.label)
      .sort(),
    ['findProduct()', 'saveEvent()'],
  )
})
test('Ожидания сравниваются с реальными полями и номером заказа', () => {
  const steps = [
    { fn: 'receive', after: { orderId: 2, sourceEvent: 'OrderCreated' } },
    { after: { orderId: 1, total: 900, status: 201 } },
  ]
  assert.ok(outcome(steps, { status: 201, total: 900 }).pass)
  assert.ok(!outcome(steps, { total: 901 }).pass)
  assert.ok(!outcome(steps, { received: true }).pass)
})
test(
  'Живой процесс останавливается перед командой и отказывает без записи',
  { timeout: 10000 },
  async (t) => {
    const rows = debugRows(functions)
    assert.equal(rows.length, 11)
    assert.match(rows[4].code, /enrich\(/)
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 }),
      box = publicEncrypt(
        { key: publicKey, oaepHash: 'sha256' },
        Buffer.from(JSON.stringify({ sku: 'coffee', qty: '4' })),
      ).toString('base64')
    const { id, point, locals } = await debug({ action: 'start', box }, privateKey)
    t.after(() => {
      try {
        debug({ id, action: 'stop' })
      } catch {}
    })
    assert.equal(point, 1)
    assert.deepEqual(Object.keys(locals).sort(), ['bytes', 'client'])
    assert.equal((await debug({ id, action: 'next' })).locals.fields.qty, '4')
    const hit = await debug({ id, action: 'continue', points: [4] })
    assert.equal(hit.point, 4)
    assert.equal(hit.locals.dto.qty, 4)
    assert.equal(hit.locals.product.stock, 3)
    assert.equal((await debug({ id, action: 'continue', points: [6, 7] })).point, 6)
    const done = await debug({ id, action: 'continue' })
    assert.equal(done.answer.status, 422)
    assert.equal(done.delivery, undefined)
  },
)
test('Один шаг связывает блок, строку и преобразование DTO, следующий читает БД', () => {
  const rows = debugRows(functions),
    fields = { sku: 'tea', qty: '2' },
    dto = { sku: 'TEA', qty: 2 },
    product = { price: 450, stock: 8 }
  const raw = { point: 2, locals: { fields } },
    converted = { point: 3, locals: { dto } },
    read = { point: 4, locals: { dto, product } }
  const first = debugFrame(rows, raw, converted, 'next')
  assert.equal(first.node, 'orders')
  assert.match(first.code, /toDTO/)
  assert.equal(first.before.qty, '2')
  assert.equal(first.after.qty, 2)
  const second = debugFrame(rows, converted, read, 'next')
  assert.equal(second.node, 'db')
  assert.match(second.code, /SELECT/)
  assert.deepEqual(second.paths, [['orders', 'db']])
  assert.deepEqual(second.after, product)
  const pause = debugFrame(rows, raw, converted, 'continue')
  assert.equal(pause.node, 'db')
  assert.deepEqual(pause.before, dto)
  assert.deepEqual(pause.after, {})
})
test('VS Code принимает только действующую строку и её последнее подтверждение', () => {
  const row = debugRows(functions)[3],
    data = { trace: 'test', sequence: 1, id: row.fn.id, line: row.line, text: row.code }
  const first = follow(data)
  assert.throws(() => follow({ ...data, sequence: 2, text: 'старый код' }))
  const last = follow({ ...data, sequence: 3 })
  follow({ ...data, sequence: 2 })
  confirmLine({ token: last.token, status: 'shown' })
  confirmLine({ token: first.token, status: 'changed' })
  assert.equal(editorState().status, 'shown')
  assert.equal(editorState().token, last.token)
  follow({ trace: 'test', sequence: 4 })
  assert.equal(editorState().status, undefined)
})
