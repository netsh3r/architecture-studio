import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { scan } from '../src/server/repository.mjs'
import { buildHierarchy } from '../src/server/hierarchy.mjs'
import { research } from '../src/server/architect/research.mjs'
import { simulate } from '../src/server/trial.mjs'
import { auditProject } from '../src/server/audit.mjs'
import { projectApi, refresh } from '../src/server/projects.mjs'
import { rememberRemoval } from '../src/shared/exclusions.mjs'
import { architectureView, indexedModel } from '../src/diagram/c4.mjs'
import { fileStep, readingFrame, reviewPlan, walkFrame } from '../src/diagram/walk.mjs'
import { classView, methodView } from '../src/diagram/classes.mjs'
import { traceLevels } from '../src/server/levels.mjs'
import { edgeKey, operationEvidence } from '../src/shared/graph.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))

// Сначала отдельные точки запуска, потом остальные файлы их каталогов.
const expectedUnits = [
  ['tests', /^(tests\/|bridge\/test_trace\.py$)/],
  ['recorder', /^bridge\/extension\/recorder\.js$/],
  ['extension', /^bridge\/extension\//],
  ['terminal', /^terminal\//],
  ['launcher', /\.command$/],
  // Сервер сверки и редактор используют одну проекцию архитектуры.
  ['library', /^src\/diagram\/(c4|classes|details)\.mjs$/],
  ['library', /^src\/shared\/(people|plans)\.mjs$/],
  ['web', /^(src\/(ui|styles|diagram)\/|scenario\/web\.mjs$)/],
  ['web', /^src\/shared\/reconcile\.mjs$/],
  ['order', /^(scenario\/.*\.mjs|src\/server\/pause\.mjs)$/],
  ['api', /^(server\.mjs|src\/server\/.*|src\/shared\/schema\.mjs)$/],
  [
    'library',
    /^src\/shared\/(change-meaning|graph|model|scaffold|templates|writing|exclusions)\.mjs$/,
  ],
]

const expectedRelations = [
  'web → api HTTP',
  'extension → api HTTP',
  'extension → recorder Worker',
  'api → order Worker',
  'launcher → api Запуск',
  'terminal → api Socket',
  'web → library Импорт',
  'api → library Импорт',
  'order → SQLite Чтение · SELECT',
  'order → SQLite Запись · INSERT',
  'order → AMQP Публикация',
  'AMQP → order Получение',
]

function compare(t, name, actual, expected, minimum = 0.95) {
  const reference = new Set(expected)
  const found = new Set(actual)
  const extra = actual.filter((item) => !reference.has(item))
  const missing = expected.filter((item) => !found.has(item))
  const correct = reference.size - missing.length
  const precision = correct + '/' + actual.length
  const recall = correct + '/' + reference.size
  t.diagnostic(name + ' · точность ' + precision + ', полнота ' + recall)
  if (missing.length) t.diagnostic('Пропуски · ' + missing.join(', '))
  assert.ok(correct / actual.length >= 0.95, extra.join(', '))
  assert.ok(correct / reference.size >= minimum, missing.join(', '))
}

function checkLevels({ facts, functions, model }) {
  const { c2, c3, issues } = facts.levels
  assert.deepEqual(issues, [])
  assert.equal(c2.length, model.edges.length)
  for (const link of c2) {
    assert.ok(link.components.length)
    for (const index of link.components) {
      const { code } = c3[index]
      assert.ok(code.length)
      for (const id of code) assert.equal(edgeKey(facts.edges[id].projection), edgeKey(link))
    }
  }
  const nodes = new Map(facts.nodes.map((node) => [node.id, node]))
  const boundaries = new Set(model.edges.map(edgeKey))
  for (const [unit, symbols] of Map.groupBy(functions, (fn) => fn.unit)) {
    const view = architectureView(model, functions, 3, unit)
    const parts = view.nodes.filter((part) => part.inside)
    const internal = new Set(parts.map((part) => part.id))
    for (const edge of view.edges) {
      const source = internal.has(edge.source) ? unit : edge.source
      const target = internal.has(edge.target) ? unit : edge.target
      if (source === target) continue
      const key = edgeKey({ source, target, label: edge.label })
      assert.ok(boundaries.has(key), key)
    }
    assert.equal(parts.flatMap((part) => part.members).length, symbols.length)
    const membership = new Map()
    for (const part of parts) {
      for (const fn of part.members) membership.set(fn.id, part.id)
    }
    assert.equal(membership.size, symbols.length)
    for (const fn of symbols) {
      const node = nodes.get(fn.id)
      assert.equal(membership.get(fn.id), nodes.get(node.component).origin)
      if (fn.typeName) assert.equal(nodes.get(node.ownerType)?.name, fn.typeName)
    }
  }
}

function checkAudit(index, file) {
  let text
  let report = auditProject(index, index.model, text, {})
  function run(action, key, extra) {
    report = auditProject(
      index,
      index.model,
      text,
      { token: report.token, action, key, ...extra },
      (next) => {
        text = next
      },
    )
  }
  const token = report.token
  run('approve')
  assert.throws(() => run('approve', null, { token }), /изменилась/)
  const part = report.rows.find((row) => row.files?.includes(file))
  run('confirm', part.key)
  assert.equal(report.rows.find((row) => row.key === part.key).status, 'confirmed')
  run('move', part.key, { file, title: 'Проверка' })
  assert.ok(report.rows.some((row) => row.status === 'new' && row.name === 'Проверка'))
  const call = index.facts.edges.find((edge) => edge.type === 'CALLS' && edge.file === file)
  const edges = index.facts.edges.filter(
    (edge) => edge !== call && edge.projection?.label !== 'HTTP',
  )
  index = { ...index, facts: { ...index.facts, edges } }
  run()
  const conflicts = report.rows.filter((row) => row.status === 'conflict')
  assert.ok(conflicts.some((row) => row.level === 2 && row.name.includes('HTTP')))
  assert.ok(conflicts.some((row) => row.level === 3 && row.key === part.key))
  assert.ok(
    conflicts.some(
      (row) => row.level === 4 && row.refs.includes(JSON.stringify([call.source, call.target])),
    ),
  )
  run('allow', part.key)
  assert.equal(report.rows.find((row) => row.key === part.key).status, 'allowed')
  run('reset', part.key)
  run('accept', part.key)
  assert.equal(report.revision, 2)
  assert.ok(report.rows.some((row) => row.level === 4 && row.status === 'conflict'))
}

function checkGroups(facts, groups) {
  const files = facts.nodes.filter((node) => node.type === 'FILE')
  const owners = new Map(files.map((item) => [item.file, item.component]))
  const distinct = new Set()
  for (const [first, ...others] of groups) {
    const owner = owners.get(first)
    assert.ok(owner, first)
    for (const file of others) assert.equal(owners.get(file), owner, file)
    distinct.add(owner)
  }
  assert.equal(distinct.size, groups.length)
}

function checkCall({ functions, model, facts }, from, name, to, method, type = 'CALLS') {
  const find = (path, key) => functions.find((fn) => fn.file === path && fn.name === key)
  const source = find(from, name)
  const target = find(to, method)
  assert.ok(source?.calls.includes(target?.id), name + ' → ' + method)
  const fact = facts.edges.find(
    (edge) => edge.type === type && edge.source === source.id && edge.target === target.id,
  )
  assert.equal(fact?.file, from)
  const scene = architectureView(model, functions, 3, source.unit)
  const part = scene.nodes.find((node) => node.members?.includes(source))
  const graph = classView(part, functions, model, scene)
  const owner = graph.nodes.find((node) => node.members?.includes(source))
  assert.equal(owner.outside, false)
  const view = methodView(owner, part, functions)
  assert.ok(view.edges.some((edge) => edge.source === source.id && edge.target === target.id))
  return fact
}

test('Эталон Контура · состав, взаимодействия и повторяемость', async (t) => {
  const index = await scan(root)
  const { model, facts, files, functions, errors } = index
  assert.deepEqual(errors, [])
  const owners = new Map(files.map(({ file, unit }) => [file, unit]))
  const names = new Map()
  const anchors = {
    web: 'src/ui/app.jsx',
    api: 'server.mjs',
    extension: 'bridge/extension/extension.js',
    recorder: 'bridge/extension/recorder.js',
    order: 'scenario/orders.mjs',
    library: 'src/shared/model.mjs',
    tests: 'tests/projects.test.mjs',
    terminal: 'terminal/runner.mjs',
    launcher: 'Открыть Контур.command',
  }
  for (const [name, file] of Object.entries(anchors)) {
    assert.ok(owners.get(file), file)
    names.set(owners.get(file), name)
  }
  const expected = [...Object.keys(anchors), 'SQLite', 'AMQP']
  for (const node of model.nodes) if (!names.has(node.id)) names.set(node.id, node.name)
  const blocks = model.nodes.map((node) => names.get(node.id))
  compare(t, 'Блоки', blocks, expected)
  assert.equal(model.nodes.find((node) => names.get(node.id) === 'library').kind, 'library')

  const wrong = []
  for (const { file, unit } of files) {
    const role = expectedUnits.find(([, pattern]) => pattern.test(file))?.[0]
    if (!unit && !/\.(mjs|jsx|js|py|css|sh|zsh|rb|dart|cs|rs|command)$/.test(file)) continue
    if (!role || names.get(unit) !== role) wrong.push(file)
  }
  const count = files.filter(({ unit }) => unit).length
  t.diagnostic('Владельцы файлов · ' + (count - wrong.length) + '/' + count)
  assert.deepEqual(wrong, [])

  const relations = model.edges.map(
    (edge) => names.get(edge.source) + ' → ' + names.get(edge.target) + ' ' + edge.label,
  )
  compare(t, 'Связи', relations, expectedRelations, 1)
  checkLevels(index)
  const plan = reviewPlan(model, functions)
  for (const [position, item] of plan.entries()) {
    if (item.edge?.label !== 'Импорт') continue
    const frame = walkFrame(model, index, plan, position, 'C4')
    assert.equal(frame.graph.edges[0].label, 'Импорт')
    assert.equal(frame.graph.nodes.length, 2)
    assert.deepEqual(frame.ref, item.ref)
  }
  const clientParts = architectureView(model, functions, 3, owners.get(anchors.web))
  const labels = clientParts.nodes.filter((node) => node.inside).map((node) => node.name)
  assert.equal(new Set(labels).size, labels.length)
  assert.ok(labels.every((name) => !/\.(mjs|jsx|css)$/.test(name)))
  const repository = 'src/server/repository.mjs'
  const projects = 'src/server/projects.mjs'
  checkAudit(index, projects)
  checkGroups(facts, [
    [repository, 'src/server/discovery.mjs', 'src/server/languages.mjs', 'src/server/evidence.mjs'],
    [projects, 'src/server/watch.mjs', 'src/server/terminal.mjs'],
    ['src/server/analysis.mjs', 'src/server/analysis-http.mjs', 'src/server/http-failures.mjs'],
  ])
  checkCall(index, projects, 'projectApi', projects, 'refresh')
  checkCall(index, projects, 'refresh', repository, 'scan')
  checkCall(index, repository, 'scan', repository, 'buildIndex')
  checkCall(index, repository, 'buildIndex', 'src/server/discovery.mjs', 'discover')
  const listener = 'src/server/terminal.mjs'
  const client = 'terminal/node.mjs'
  const socket = checkCall(index, client, 'attach', listener, 'watchTerminal', 'SOCKET')
  assert.equal(socket.connectionFile, 'terminal/kontur.zsh')
  const proof = operationEvidence(functions)
  for (const edge of model.edges) assert.ok(proof.has(edgeKey(edge)), edgeKey(edge))
  const ids = new Set(facts.nodes.map((node) => node.id))
  assert.equal(ids.size, facts.nodes.length)
  for (const edge of facts.edges) {
    assert.ok(ids.has(edge.source), edge.source)
    assert.ok(ids.has(edge.target), edge.target)
    assert.ok(owners.has(edge.file) && edge.line > 0)
  }
  const repeated = await scan(root)
  assert.deepEqual(repeated.model, model)
  assert.deepEqual(repeated.facts, facts)
})

async function sample(t, files) {
  const folder = await mkdtemp(join(await realpath(tmpdir()), 'kontur-facts-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  for (const [file, lines] of Object.entries(files)) {
    const path = join(folder, file)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, lines.join('\n'))
  }
  return folder
}

test('Ручной обход повторно читает очередь и разделяет импорты и пропуски', async (t) => {
  const root = await sample(t, {
    '.gitignore': ['scratch.js'],
    'scratch.js': ['ignored'],
    'credentials.json': ['private'],
    'node_modules/lib/index.js': ['package'],
    'artifacts/archive.txt': ['archive'],
    'sound.wav': ['\0'],
    'ui/main.js': ["import { save } from './storage'", 'save()'],
    'ui/storage.js': ['export function save() { return "hidden body" }'],
  })
  const file = join(await sample(t, {}), 'architecture.json')
  const project = { root, file }
  await refresh(project)
  const events = []
  const progress = (title, detail, data) => events.push({ title, detail, ...data })
  const result = await projectApi(project, '/refresh', {}, progress)
  assert.equal(result.reused, false)
  const { inventory } = events.find((item) => item.inventory)
  const records = events.flatMap((item) => item.batch || [])
  assert.deepEqual(
    records.map((row) => row.file),
    inventory.paths,
  )
  assert.equal(records.length, 3)
  assert.equal(inventory.excluded[0].path, 'artifacts')
  assert.doesNotMatch(JSON.stringify(events), /credentials|scratch\.js|hidden body|node_modules/)
  const main = records.find((row) => row.file === 'ui/main.js')
  assert.equal(main.status, 'read')
  assert.equal(readingFrame(main).edges[0].target, 'ui/storage.js')
  const binary = records.find((row) => row.file === 'sound.wav')
  assert.equal(binary.status, 'filtered')
  assert.equal(binary.reason, 'Двоичный файл')
  assert.equal(readingFrame(binary), undefined)
  const step = fileStep(result.model, project.index.functions, 'ui/storage.js')
  assert.equal(step.fn.name, 'save')
  assert.equal(fileStep(result.model, project.index.functions, 'sound.wav').fn, undefined)
})

test('Сборка C3 различает роли в одном каталоге и сообщает об использовании индекса', async (t) => {
  const folder = await sample(t, {
    'ui/main.js': ["import './storage.js'", "import './auth.js'"],
    'ui/storage.js': [
      "import { encode } from './format.js'",
      'export function put() { return encode() }',
    ],
    'ui/format.js': ['export function encode() { return 1 }'],
    'ui/auth.js': ['export function login() {}'],
  })
  const events = []
  const progress = (title, detail) => events.push({ title, detail })
  const index = await scan(folder, undefined, progress)
  assert.ok(events.some((event) => event.detail.startsWith('ui/')))
  const unit = index.files.find((item) => item.file === 'ui/storage.js').unit
  const scene = architectureView(index.model, index.functions, 3, unit)
  const storage = scene.nodes.find((item) => item.name === 'Хранение данных')
  assert.ok(storage.members.some((item) => item.file === 'ui/format.js'))
  assert.ok(scene.nodes.some((item) => item.name === 'Управление доступом'))
  assert.ok(scene.nodes.every((item) => !item.name.endsWith('.js')))
  const repeated = await scan(folder, index, progress)
  assert.equal(repeated, index)
  assert.match(events.at(-1).title, /Изменений нет/)
})

test('Swift, мост Node.js и скрипты разделены, общая SQLite одна', async (t) => {
  const folder = await sample(t, {
    'App/main.swift': [
      'import SwiftUI',
      'sqlite3_open("data/orders.sqlite", &db)',
      'sqlite3_exec(db, "SELECT id FROM orders", nil, nil, nil)',
      'URLSession.shared.dataTask(with: URL(string: "http://localhost:3000/orders")!)',
    ],
    'scripts/bridge.mjs': [
      "import { DatabaseSync } from 'node:sqlite'",
      "const db = new DatabaseSync('./data/orders.sqlite')",
      "app.get('/orders', () => {",
      "  db.exec('INSERT INTO orders VALUES (1)')",
      '})',
    ],
    'scripts/setup.sh': ['echo ready'],
  })
  const { files, model, resources } = await scan(folder)
  const owners = new Map(files.map(({ file, unit }) => [file, unit]))
  const swift = owners.get('App/main.swift')
  assert.equal(new Set(owners.values()).size, 3)
  assert.equal(resources.length, 1)
  assert.equal(resources[0].name, 'SQLite')
  const bridge = owners.get('scripts/bridge.mjs')
  assert.ok(model.edges.some((edge) => edge.source === swift && edge.target === bridge))
})

test('PostgreSQL различает базы и объединяет подключения к одной БД', async (t) => {
  const folder = await sample(t, {
    'server.js': [
      "const a = connect('postgres://account:example@storage/customers')",
      "const b = connect('postgresql://storage/orders')",
      "const c = connect('postgresql://storage:5432/customers?ssl=true')",
      "a.query('SELECT id FROM users')",
      "b.query('UPDATE orders SET status=1')",
      "c.query('INSERT INTO users VALUES (2)')",
    ],
  })
  const { resources, facts } = await scan(folder)
  assert.equal(resources.length, 2)
  const operations = facts.edges.filter((edge) => edge.type === 'READS' || edge.type === 'WRITES')
  assert.equal(operations[0].target, operations[2].target)
  assert.notEqual(operations[0].target, operations[1].target)
  assert.doesNotMatch(JSON.stringify(facts), /account|example|storage|customers/)
})

test('Ручные удаления сохраняются при обновлении, факты остаются доступными', async (t) => {
  const root = await sample(t, {
    'web.js': ["fetch('/items')"],
    'server.js': ["app.get('/items', list)"],
    'scripts/check.sh': ['echo ready'],
  })
  const file = join(await sample(t, {}), 'architecture.json')
  const project = { root, file }
  const { model } = await refresh(project)
  assert.equal(model.edges.length, 1)
  const nodes = model.nodes.filter((node) => node.kind !== 'worker')
  const draft = { ...model, nodes, edges: [] }
  draft.exclusions = rememberRemoval(draft, model, draft)
  await writeFile(file, JSON.stringify(draft))
  await writeFile(join(root, 'App.swift'), 'import SwiftUI')
  const preview = await projectApi(project, '/refresh')
  const kinds = preview.model.nodes.map((node) => node.kind).sort()
  assert.deepEqual(kinds, ['client', 'native', 'service'])
  assert.deepEqual(preview.model.edges, [])
  const visible = indexedModel(draft, project.index.sourceModel)
  assert.equal(visible.nodes.length, 3)
  assert.deepEqual(visible.edges, [])
  const facts = await projectApi(project, '/facts')
  assert.equal(facts.review.hiddenEdges, 1)
  assert.deepEqual(facts.review.missing.edges, [])
  assert.equal(facts.review.missing.units.length, 1)
  assert.ok(facts.edges.some((edge) => edge.type === 'HTTP_REQUEST'))

  project.runs = [{ id: 'run' }]
  project.observed.set('call', {
    from: { file: 'web.js', line: 1 },
    to: { file: 'server.js', line: 1 },
    run: 'run',
    index: 0,
  })
  const recording = await projectApi(project, '/facts')
  assert.equal(recording.edges.at(-1).type, 'OBSERVED_CALL')
  assert.equal(facts.edges.length + 1, recording.edges.length)

  await writeFile(file, JSON.stringify({ ...draft, exclusions: [] }))
  const restored = await projectApi(project, '/refresh')
  assert.equal(restored.model.nodes.length, 4)
  assert.deepEqual(restored.model.edges, model.edges)
})

test('Компонент C3 получает имя по origin и остаётся скрытым после удаления', async (t) => {
  const folder = await sample(t, {
    'server.js': ["import { read } from './storage/read.js'", 'read()'],
    'storage/read.js': ['export function read() {}'],
  })
  const { model, functions, facts } = await scan(folder)
  const file = facts.nodes.find((node) => node.id === 'file:storage/read.js')
  const { unit, origin } = file
  model.c4.components.push({
    unit,
    origin,
    id: 'storage',
    name: 'Чтение',
    description: 'Данные',
    links: [],
    functions: [],
  })
  const view = architectureView(model, functions, 3, unit)
  const storage = view.nodes.find((part) => part.name === 'Чтение')
  assert.ok(storage.members.some((fn) => fn.name === 'read'))
  const nodes = view.nodes.filter((part) => part !== storage)
  model.exclusions = rememberRemoval(model, view, { nodes, edges: [] }, unit)
  model.c4.components = []
  const updated = architectureView(model, functions, 3, unit)
  assert.equal(updated.nodes.length, 1)
})

test('Циклические импорты двух приложений выделяют общую библиотеку', async (t) => {
  const folder = await sample(t, {
    'one.js': ['createServer()', "import './shared/a.js'"],
    'two.js': ['createServer()', "require('./shared/a.js')"],
    'shared/a.js': ["export * from './b.js'"],
    'shared/b.js': ["import './a.js'", "import('./missing.js')"],
  })
  const { model, files, facts } = await scan(folder)
  const libraries = model.nodes.filter((node) => node.kind === 'library')
  assert.equal(libraries.length, 1)
  const common = files.filter(({ unit }) => unit === libraries[0].id)
  assert.equal(common.length, 2)
  const labels = model.edges.map((edge) => edge.label)
  assert.deepEqual(labels, ['Импорт', 'Импорт'])
  const uses = facts.edges.find((edge) => edge.type === 'USES_FILE' && edge.file === 'two.js')
  assert.equal(uses.line, 2)
  assert.deepEqual(facts.unresolved, [{ type: 'IMPORTS', file: 'shared/b.js', line: 2 }])
})

test('Импорт клиента с псевдонимом сохраняет базу и источник подключения', async (t) => {
  const folder = await sample(t, {
    'pool.js': [
      "export const db = connect('postgres://storage/orders')",
      "db.query('SELECT id FROM orders')",
    ],
    'server.js': [
      "import { db as pool } from './pool.js'",
      "pool.query('UPDATE orders SET status=1')",
    ],
  })
  const { resources, facts } = await scan(folder)
  assert.equal(resources.length, 1)
  const write = facts.edges.find((edge) => edge.type === 'WRITES')
  assert.equal(write.file, 'server.js')
  assert.equal(write.connectionFile, 'pool.js')
  assert.equal(write.connectionLine, 1)
})

test('Фильтр отличает архив и сборку от прикладного кода', async (t) => {
  const folder = await sample(t, {
    'mobile/android/build/output.js': ['createServer()'],
    'web/public/design-lab/page.js': ['createServer()'],
    'web/public/prototypes/demo.js': ['createServer()'],
    'archive/old.js': ['createServer()'],
    'experiments/demo.js': ['createServer()'],
    'web/build/build.js': ['run()'],
    'src/archive/index.js': ['export function archive() {}'],
  })
  const { facts, files } = await scan(folder)
  assert.equal(facts.excluded.length, 5)
  const included = files.map((item) => item.file)
  assert.deepEqual(included, ['src/archive/index.js', 'web/build/build.js'])
})

test('C4 различает перегрузки и не выбирает произвольную регистрацию C#', async (t) => {
  const folder = await sample(t, {
    'Program.cs': [
      'services.AddScoped<IStore, Local>();',
      'services.AddScoped<IStore, Cloud>();',
      'interface IStore { void Save(); }',
      'class Local : IStore { public void Save() {} }',
      'class Cloud : IStore { public void Save() {} }',
      'class Parent {',
      '    public void Read() {}',
      '    public void Read(int id) {}',
      '}',
      'class Child : Parent {}',
      'class Editor {',
      '    void Run(IStore store, Child child) {',
      '        store.Save();',
      '        child.Read(1);',
      '    }',
      '}',
    ],
  })
  const { functions, facts } = await scan(folder)
  const caller = functions.find((fn) => fn.name === 'Run')
  const targets = functions.filter((fn) => caller.calls.includes(fn.id))
  const resolved = targets.map((fn) => [fn.name, fn.line])
  assert.deepEqual(resolved, [['Read', 8]])
  assert.ok(facts.unresolved.some((item) => item.line === 13 && item.candidates === 2))
})

test('TypeScript учитывает псевдоним класса в типе параметра', async (t) => {
  const folder = await sample(t, {
    'main.ts': [
      "import { Store as Client } from './store'",
      "import { Other } from './other'",
      'export function run(client: Client) { client.save() }',
    ],
    'store.ts': ['export class Store { save() {} }'],
    'other.ts': ['export class Other { save() {} }'],
  })
  checkCall(await scan(folder), 'main.ts', 'run', 'store.ts', 'save')
})

test('Повреждённая проекция не подтверждает стрелку C2', async (t) => {
  const folder = await sample(t, {
    'web.js': ["fetch('/items')"],
    'server.js': ["app.get('/items', list)"],
  })
  const { model, facts, files } = await scan(folder)
  const edge = facts.edges.find((item) => item.type === 'HTTP_REQUEST')
  edge.projection.target = edge.projection.source
  delete facts.nodes.find((node) => node.id === edge.source).component
  const lines = new Map(files.map(({ file }) => [file, 1]))
  const { issues } = traceLevels(facts, model, lines)
  const reasons = issues.map((item) => item.reason)
  assert.deepEqual(reasons, ['component', 'projection', 'unsupported'])
})

const budgetRoot = process.env.KONTUR_BUDGET_ROOT
if (budgetRoot) {
  test('Эталон Budget · клиенты, сервер и восстановление доступа', async (t) => {
    const index = await scan(await realpath(budgetRoot))
    const { files, model, errors, functions, facts } = index
    assert.deepEqual(errors, [])
    const owners = new Map(files.map(({ file, unit }) => [file, unit]))
    const web = owners.get('budget-web/src/features/vault/api.ts')
    const proxy = owners.get('budget-web/nginx.conf.template')
    const mobile = owners.get('budget-mobile/lib/data/api_client.dart')
    const api = owners.get('BudgetBackend/src/Host/Program.cs')
    const broker = owners.get('services/RecoveryBroker/Program.cs')
    const apps = new Set([web, proxy, mobile, api, broker])
    assert.ok(!apps.has(undefined))
    assert.equal(apps.size, 5)

    const factory =
      'BudgetBackend/src/BudgetBackendAPI.DataAccess/Context/DatabaseContextFactory.cs'
    assert.equal(owners.get(factory), api)
    assert.equal(owners.get('budget-web/src/shared/api/apiClient.ts'), web)
    assert.equal(owners.get('budget-mobile/lib/data/local_vault_store.dart'), mobile)

    const edges = model.edges.filter((edge) => apps.has(edge.source))
    assert.equal(edges.length, 9)
    const proof = operationEvidence(functions)
    for (const edge of edges) {
      const location = proof.get(edgeKey(edge))
      assert.ok(location?.line > 0, edgeKey(edge))
    }

    function expectRequest(from, to) {
      const request = edges.find((edge) => edge.source === from && edge.target === to)
      assert.equal(request?.label, 'HTTP')
    }
    expectRequest(web, proxy)
    expectRequest(proxy, api)
    expectRequest(mobile, api)
    expectRequest(api, broker)

    const resources = edges.filter((edge) => !apps.has(edge.target))
    const targets = new Set(resources.map((edge) => edge.target))
    assert.equal(targets.size, 5)
    const names = new Map(model.nodes.map((node) => [node.id, node.name.split(' · ')[0]]))
    function expectResources(app, expected) {
      const links = resources.filter((edge) => edge.source === app)
      const actual = links.map((edge) => names.get(edge.target))
      assert.deepEqual(actual.sort(), expected)
    }
    expectResources(web, ['IndexedDB'])
    expectResources(mobile, ['SQLite', 'Защищённое хранилище'])
    expectResources(api, ['PostgreSQL'])
    expectResources(broker, ['OpenBao'])
    checkLevels(index)
    const hierarchy = buildHierarchy(index)
    const ef = hierarchy.tables.filter((table) => table.origin === 'EF Core')
    const snapshot = index.entries.get(ef[0].source.file).text
    const keys = hierarchy.links.filter(
      (link) => link.type === 'FOREIGN_KEY' && link.source.file === ef[0].source.file,
    )
    assert.equal(ef.length, snapshot.match(/\.ToTable\(/g).length)
    assert.equal(ef.flatMap((table) => table.columns).length, snapshot.match(/\.Property</g).length)
    assert.equal(keys.length, snapshot.match(/\.HasForeignKey\(/g).length)
    const account = ef.find((t) => t.name === 'accounts')
    const user = ef.find((t) => t.name === 'users')
    const reference = keys.find((link) => link.from === account.id && link.to === user.id)
    assert.deepEqual(reference.fields, ['user_id'])
    assert.deepEqual(reference.keys, ['id'])
    assert.equal(hierarchy.tables.find((t) => t.name === 'vault_records').columns.length, 5)
    const stores = hierarchy.tables.filter((t) => t.origin === 'IndexedDB')
    assert.deepEqual(
      stores.map((t) => t.name),
      ['deviceUnlockKeys', 'vaults'],
    )
    assert.equal(stores.flatMap((t) => t.columns).length, 13)
    assert.ok(!files.some(({ file }) => /\/(design-lab|android\/build)\//.test(file)))
    const host = 'BudgetBackend/src/Host/'
    const data = 'BudgetBackend/src/BudgetBackendAPI.DataAccess/'
    const dart = 'budget-mobile/lib/data/'
    const controller = host + 'Controllers/AccountsController.cs'
    const service = host + 'Services/AccountService.cs'
    // Внутренние вызовы генератора не делают его частью мобильного приложения.
    const { catalog } = research(index, hierarchy)
    const candidates = catalog.supportCandidates.flatMap((i) => hierarchy.components[i].files)
    assert.ok(!candidates.includes(controller))
    assert.ok(!candidates.some((path) => path.startsWith(data + 'Calculations/')))
    const generator = 'budget-mobile/tool/generate_lofi.py'
    if (owners.has(generator)) assert.ok(candidates.includes(generator))

    checkAudit(index, service)
    const repository = data + 'Repositories/AccountRepository.cs'
    const vault = host + 'Controllers/FinancialVaultController.cs'
    const storage = host + 'FinancialVault/VaultService.cs'
    const client = dart + 'api_client.dart'
    checkGroups(facts, [
      [controller, service, repository],
      [vault, storage],
      [dart + 'vault_repository.dart', dart + 'vault_sync_service.dart'],
      [client],
      ['budget-web/src/features/vault/api.ts', 'budget-web/src/features/vault/storage.ts'],
      ['budget-web/src/shared/api/apiClient.ts'],
    ])
    const call = checkCall(index, controller, 'GetAccountsAsync', service, 'GetAccountsAsync')
    assert.equal(call.registrationSource.file, host + 'Program.cs')
    checkCall(index, service, 'GetAccountsAsync', repository, 'GetAccountsByUserIdAsync')
    const accounts = functions.find(
      (fn) => fn.file === controller && fn.name === 'GetAccountsAsync',
    )
    function listAccounts(userId) {
      const input = { userId, withArchived: true }
      return simulate(index, { version: index.version, entry: accounts.id, input })
    }
    const denied = await listAccounts('00000000-0000-0000-0000-000000000000')
    assert.match(denied.steps.at(-1).title, /Unauthorized/)
    assert.ok(!denied.steps.some((step) => step.target))
    const allowed = await listAccounts('11111111-1111-1111-1111-111111111111')
    const read = allowed.steps.find((step) => step.title === 'Вход · GetAccountsByUserIdAsync')
    assert.equal(read.values.includeArchived, true)
    assert.equal(read.stack.length, 2)
    assert.match(allowed.steps.at(-1).title, /accountIds.Count/)
    checkCall(index, dart + 'vault_sync_service.dart', '_mergeAndUpload', client, 'replaceDocument')
    checkCall(index, client, 'replaceDocument', vault, 'Replace', 'HTTP_REQUEST')
    checkCall(index, vault, 'Replace', storage, 'ReplaceAsync')
    const context = data + 'Context/DatabaseContext.cs'
    checkCall(index, storage, 'ReplaceAsync', context, 'SaveChangesAsync')

    const vaultApi = 'budget-web/src/features/vault/api.ts'
    const nginx = 'budget-web/nginx.conf.template'
    const requests = facts.edges.filter((edge) => edge.type === 'HTTP_REQUEST')
    const symbols = new Map(functions.map((fn) => [fn.id, fn]))
    const operations = {
      get: 'Get',
      initialize: 'Initialize',
      migrationStatus: 'MigrationStatus',
      startMigration: 'Start',
      commitMigration: 'Commit',
      abortMigration: 'Abort',
    }
    for (const [name, handler] of Object.entries(operations)) {
      const request = requests.find((edge) => {
        const fn = symbols.get(edge.source)
        return edge.file === vaultApi && fn.typeName === 'vaultApi' && fn.name === name
      })
      assert.equal(symbols.get(request?.target)?.file, nginx, name)
      const forwarded = requests.filter((edge) => {
        if (edge.source !== request.target || edge.connectionFile !== vaultApi) return false
        return edge.connectionLine === request.line
      })
      assert.equal(forwarded.length, 1)
      const target = symbols.get(forwarded[0].target)
      assert.equal(target.file, vault)
      assert.equal(target.name, handler)
    }
    t.diagnostic('Основная схема Budget · 10 блоков, 9 связей с источниками')
  })
}

test('MCP SDK клиента не захватывает смешанный проект и независимые точки запуска', async (t) => {
  const folder = await sample(t, {
    'package.json': ['{"dependencies":{"@modelcontextprotocol/sdk":"1.0.0"}}'],
    'ARCHITECTURE.md': ['# Рабочее место', 'password: must-not-leak'],
    'src/main.js': ["import {createApp} from 'vue'", 'createApp({})', "fetch('/api/' + path)"],
    'src/Editor.vue': ['<template>План</template>'],
    'macos/Desk/main.swift': ['import AppKit', 'app.run()'],
    'macos/Desk/Window.swift': ['import AppKit'],
    'macos/Agent/main.swift': ['import AppKit', 'app.run()'],
    'backend/Cargo.toml': ['[package]', 'name = "api"'],
    'backend/src/main.rs': ['fn main() {}'],
    'backend/src/lib.rs': [
      'fn router() -> axum::Router {',
      ' axum::Router::new().fallback(handle)',
      '}',
      'async fn handle(req: Request) { dispatch(req).await }',
      'async fn dispatch(req: Request) {',
      ' if path.starts_with("/api/") { relay("/bridge/state"); }',
      '}',
    ],
    'backend/src/bin/tracker.rs': ['fn main() {}'],
    'server/bridge.mjs': [
      "import { createServer } from 'node:http'",
      "import { query } from './meetings.mjs'",
      'const http = createServer(handler)',
      'function handler(request) {',
      " if (!request.path.startsWith('/api/')) throw Error()",
      " if (request.url === '/bridge/state') return query()",
      '}',
    ],
    'server/meetings.mjs': [
      "import {Client} from '@modelcontextprotocol/sdk/client/index.js'",
      'const client = new Client()',
      'export function query(){ return client.connect(transport) }',
      "const password = fetch('must-not-leak')",
    ],
    'scripts/dev.js': ["import { query } from '../server/meetings.mjs'", 'query()'],
    'test/a.test.js': ['createServer()'],
  })
  const index = await scan(folder)
  const map = buildHierarchy(index)
  const owner = (file) => map.files.find((f) => f.file === file).unit
  const web = owner('src/main.js')
  const rust = owner('backend/src/main.rs')
  const bridge = owner('server/bridge.mjs')
  assert.equal(owner('src/Editor.vue'), web)
  assert.equal(owner('server/meetings.mjs'), bridge)
  assert.equal(owner('macos/Desk/Window.swift'), owner('macos/Desk/main.swift'))
  const processes = [
    web,
    rust,
    bridge,
    owner('macos/Desk/main.swift'),
    owner('macos/Agent/main.swift'),
    owner('backend/src/bin/tracker.rs'),
  ]
  assert.equal(new Set(processes).size, 6)
  assert.ok(!map.units.some((n) => n.role === 'mcp'))
  assert.ok(!map.overview.nodes.some((n) => n.id === owner('test/a.test.js')))
  assert.ok(map.context.nodes.some((n) => n.kind === 'person'))
  assert.deepEqual(
    map.overview.links.filter((l) => l.from === web && l.type === 'HTTP_REQUEST').map((l) => l.to),
    [rust],
  )
  const session = research(index, map)
  assert.ok(session.starts.some((r) => r.file === 'server/bridge.mjs' && r.line === 3))
  assert.ok(session.starts.some((r) => r.file === 'backend/src/bin/tracker.rs'))
  assert.match(JSON.stringify(session.catalog.hints), /Рабочее место/)
  assert.doesNotMatch(JSON.stringify(session.catalog), /must-not-leak/)
  assert.ok(session.catalog.boundaries.some(([, code]) => code.includes('client.connect')))
  assert.equal(
    session.catalog.boundaries.filter(([, code]) => code.includes('/bridge/state')).length,
    2,
  )
  assert.ok([...session.seen.values()].every((s) => s.file !== 'ARCHITECTURE.md'))
})

test('Выделяет сервер MCP по созданию сервера, оставляя клиент самостоятельным', async (t) => {
  const folder = await sample(t, {
    'package.json': ['{"dependencies":{"@modelcontextprotocol/sdk":"1.0.0","react-scripts":"5"}}'],
    'src/index.jsx': ['createRoot(node)'],
    'server/main.ts': [
      "import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'",
      'const server = new McpServer({ name: "tasks" })',
    ],
    'server/index.ts': [
      "import {Client} from '@modelcontextprotocol/sdk/client/index.js'",
      'const client = new Client()',
      'createServer()',
    ],
  })
  const map = buildHierarchy(await scan(folder))
  const roles = new Map(map.units.map((n) => [n.id, n.role]))
  const role = (path) => roles.get(map.files.find((f) => f.file === path).unit)
  assert.equal(role('src/index.jsx'), 'web')
  assert.equal(role('server/main.ts'), 'mcp')
  assert.equal(role('server/index.ts'), 'api')
})
