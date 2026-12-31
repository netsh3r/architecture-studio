import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, rm, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { digest, scan } from '../src/server/repository.mjs'
import { architectureView, components } from '../src/diagram/c4.mjs'
import { classView, methodView } from '../src/diagram/classes.mjs'
import { codeRoutes, codeSteps } from '../src/diagram/routes.mjs'
import { pretty } from '../src/shared/scaffold.mjs'
import { chain } from '../src/shared/graph.mjs'
import { identify, readSymbols } from '../src/server/languages.mjs'
import { componentFile, formats, generateFiles } from '../src/shared/templates.mjs'
import { readLocals } from '../bridge/extension/locals.js'

test('Языки определяются по файлу и по интерпретатору скрипта', () => {
  assert.equal(identify('Orders.cs'), 'C#')
  assert.equal(identify('Checkout.tsx'), 'TSX')
  assert.equal(identify('worker', '#!/usr/bin/env python3'), 'Python')
})

test('Разбор Python и TypeScript сохраняет имя, номер строки и вызов', async () => {
  const examples = [
    ['order.py', 'def submit():\n    save()'],
    ['order.ts', 'function submit() {\n  save()\n}'],
  ]

  for (const [file, text] of examples) {
    const [handler] = await readSymbols(file, identify(file), text)
    assert.equal(handler.name, 'submit', file)
    assert.equal(handler.line, 1, file)
    assert.deepEqual([...handler.refs], ['save'], file)
  }
})

test('Метод Ruby сохраняет границы при вложенном условии', async () => {
  const text = 'def discount(order)\n  if order\n    order[:total] -= 50\n  end\nend'
  const [method] = await readSymbols('shop.rb', 'Ruby', text)
  assert.equal(method.name, 'discount')
  assert.equal(method.line, 1)
  assert.equal(method.end, 5)
})

test('Каркас каждого языка сохраняет компоненты и исходящую связь', () => {
  const model = chain({ title: 'Покупка', nodes: [], edges: [] }, 'Витрина → Заказы')
  const [{ source, target }] = model.edges

  for (const language of Object.keys(formats)) {
    const files = generateFiles(model, language)
    const handler = files[componentFile(source, language)]
    assert.ok(handler.includes(JSON.stringify(target)), language)
    assert.ok(files[componentFile(target, language)], language)
    assert.deepEqual(JSON.parse(files['architecture.json']), model)
  }
})

test('Отладчик показывает поля заказа и пропускает чувствительные имена', async () => {
  const groups = {
    1: [{ name: 'order', variablesReference: 2 }],
    2: [
      { name: 'qty', value: '2' },
      { name: 'accessToken', value: 'скрыто' },
      { name: 'customer', variablesReference: 3 },
    ],
  }
  const session = {
    async customRequest(command, options) {
      if (command === 'scopes') {
        return { scopes: [{ presentationHint: 'locals', variablesReference: 1 }] }
      }
      assert.equal(command, 'variables')
      return { variables: groups[options.variablesReference] }
    },
  }

  const values = await readLocals(session, 10)
  assert.deepEqual({ ...values }, { 'order.qty': '2' })
})

test('Открытие самого Контура заменяет только неизменённый импорт демо', async (t) => {
  const root = await realpath(fileURLToPath(new URL('..', import.meta.url)))
  const store = await mkdtemp(join(tmpdir(), 'kontur-profile-'))
  t.after(() => rm(store, { recursive: true, force: true }))
  const previous = process.env.STUDIO_PROJECTS
  process.env.STUDIO_PROJECTS = store
  t.after(() => {
    if (previous === undefined) delete process.env.STUDIO_PROJECTS
    else process.env.STUDIO_PROJECTS = previous
  })

  const { byId, openProject, projectApi } = await import('../src/server/projects.mjs?isolated')
  const id = digest(root)
  const folder = join(store, id)
  const demo = pretty(JSON.parse(await readFile(join(root, 'architecture.json'), 'utf8')))
  await mkdir(folder)
  await writeFile(join(folder, 'root.json'), JSON.stringify(root))
  await writeFile(join(folder, 'architecture.json'), demo)

  const [project, second] = await Promise.all([byId(id), byId(id)])
  assert.equal(project, second)
  const model = JSON.parse(await readFile(project.file, 'utf8'))
  assert.equal(model.title, root.split('/').at(-1))
  const editor = project.index.files.find((entry) => entry.file === 'src/ui/app.jsx')
  const server = project.index.files.find((entry) => entry.file === 'server.mjs')
  const kind = (file) => model.nodes.find((node) => node.id === file.unit).kind
  assert.equal(kind(editor), 'client')
  assert.equal(kind(server), 'service')
  assert.ok(!model.nodes.some((node) => node.kind === 'mobile'))
  const connections = model.edges.filter(
    (edge) => edge.source === editor.unit && edge.target === server.unit,
  )
  assert.ok(connections.some((edge) => edge.label === 'HTTP'))
  assert.equal(await readFile(join(folder, 'before-profile.json'), 'utf8'), demo)

  const changed = pretty({ ...model, title: 'Моя версия' })
  await writeFile(project.file, changed)
  await openProject(root)
  assert.equal(await readFile(project.file, 'utf8'), changed)
  const preview = await projectApi(project, '/refresh')
  assert.deepEqual(preview.model, model)
  assert.equal(await readFile(project.file, 'utf8'), changed)
})

async function sampleProject(t, files) {
  const root = await mkdtemp(join(tmpdir(), 'kontur-code-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const [file, lines] of Object.entries(files)) {
    await writeFile(join(root, file), lines.join('\n'))
  }
  return realpath(root)
}

test('Выбор папки читает готовую схему и восстанавливает сравнение после перезапуска', async (t) => {
  const root = await sampleProject(t, { 'index.js': ['export const count = 1'] })
  const store = await sampleProject(t, {})
  const previous = process.env.STUDIO_PROJECTS
  process.env.STUDIO_PROJECTS = store
  t.after(() => {
    if (previous === undefined) delete process.env.STUDIO_PROJECTS
    else process.env.STUDIO_PROJECTS = previous
  })

  const api = await import('../src/server/projects.mjs?library')
  const first = await api.projectLibrary(root)
  assert.equal(first.directory, join(store, digest(root)))
  assert.equal(first.analysis, undefined)
  await assert.rejects(realpath(first.directory), { code: 'ENOENT' })

  const { id } = await api.openProject(root)
  const p = await api.byId(id)
  const build = { action: 'refresh', snapshot: 'accepted', builder: 'local', depth: 3 }
  const initial = await api.hierarchyRequest(p, build)
  const { analysis } = await api.projectLibrary(root)
  assert.equal(analysis.builder, 'local')
  assert.equal(analysis.depth, 3)
  assert.ok(Date.parse(analysis.at))
  const folder = await api.projectLibrary(root + '/')
  assert.deepEqual(folder.analysis, analysis)
  assert.deepEqual((await api.projectLibrary())[0].analysis, analysis)

  await writeFile(join(root, 'index.js'), 'export const count = 2')
  const preview = await api.hierarchyRequest(p, { ...build, depth: 4 })
  assert.ok(preview.preview)
  const waiting = await api.projectLibrary(root)
  assert.deepEqual(waiting.analysis, analysis)
  assert.equal(waiting.pending.depth, 4)

  const cold = await import('../src/server/projects.mjs?reopened')
  const reopened = await cold.byId(id, true)
  const saved = await cold.hierarchyRequest(reopened, { action: 'restore' })
  assert.equal(saved.signature, initial.signature)
  assert.equal(reopened.index, undefined)
  const review = await cold.hierarchyRequest(reopened, { action: 'view', snapshot: 'preview' })
  assert.equal(review.depth, 4)
  assert.equal(review.review.token, preview.review.token)
  await cold.hierarchyRequest(reopened, {
    action: 'accept',
    snapshot: 'accepted',
    token: review.review.token,
  })
  const updated = await cold.projectLibrary(root)
  assert.deepEqual(updated.analysis, waiting.pending)
  assert.equal(updated.pending, undefined)
})

test('C4 разделяет классы с одноимёнными методами и показывает базу', async (t) => {
  const root = await sampleProject(t, {
    'orders.js': [
      'class Checkout {',
      '  save(order) {',
      '    return new Store().save(order)',
      '  }',
      '}',
      'class Store {',
      '  save(record) {',
      '    return db.query("INSERT INTO orders VALUES (?)", record)',
      '  }',
      '}',
      'class Receipt {}',
    ],
  })
  const { model, functions } = await scan(root)
  const [part] = components(functions[0].unit, functions)
  const graph = classView(part, functions, model)
  const find = (name) => graph.nodes.find((node) => node.name === name)
  const checkout = find('Checkout')
  const store = find('Store')
  assert.ok(graph.edges.some((edge) => edge.source === checkout.id && edge.target === store.id))
  assert.ok(graph.edges.some((edge) => edge.source === store.id && edge.target === find('SQL').id))
  const methods = methodView(checkout, part)
  const params = methods.nodes.map((node) => node.fn.params)
  assert.deepEqual(params, ['order'])
  assert.deepEqual(methodView(find('Receipt'), part).nodes, [])
})

test('C4 распознаёт владельца метода в смешанном проекте', async () => {
  const samples = {
    'entry.dart': 'class Entry { int value() => 3; }',
    'entry.cs': 'class Entry { public int value() => 3; }',
    'entry.py': 'class Entry:\n    def value(self):\n        return 3',
    'entry.rs': 'impl Entry { fn value(&self) -> i32 { 3 } }',
  }
  for (const [file, text] of Object.entries(samples)) {
    const [method] = await readSymbols(file, identify(file), text)
    assert.equal(method.name, 'value', file)
    assert.equal(method.typeName, 'Entry', file)
  }
})

test('TypeScript → Python → PostgreSQL и очередь без профиля проекта', async (t) => {
  const root = await sampleProject(t, {
    'form.ts': [
      'function submit(data: string) {',
      '  const body = JSON.stringify(data)',
      "  return fetch('/tasks', { method: 'POST', body })",
      '}',
    ],
    'main.py': [
      'import psycopg, pika',
      'app = FastAPI()',
      '@app.post("/tasks")',
      'def accept(task):',
      '    save(task)',
      '    channel.basic_publish(body=task)',
      'def save(task):',
      '    db.execute("INSERT INTO jobs VALUES (%s)", (task,))',
    ],
  })
  const { model, functions } = await scan(root)
  const api = model.nodes.find((node) => node.kind === 'service')
  const context = architectureView(model, functions, 1)
  assert.ok(context.nodes.some((node) => node.kind === 'person'))
  const containers = architectureView(model, functions, 2)
  assert.equal(containers.edges.length, 4)
  const parts = architectureView(model, functions, 3, api.id)
  assert.ok(parts.edges.some((edge) => edge.label === 'Запись · INSERT'))
  const code = components(api.id, functions, model.c4).flatMap((part) => part.members)
  assert.ok(code.some((fn) => fn.name === 'accept' && fn.line === 4))
  const route = codeRoutes(functions).find((fn) => fn.name === 'submit')
  const steps = codeSteps(route, functions)
  assert.equal(steps[1].label, 'stringify()')
  assert.equal(steps.find((step) => step.label === 'HTTP').line, 3)
  assert.equal(steps.find((step) => step.label === 'Запись · INSERT').line, 8)
  assert.equal(steps.at(-1).label, 'Публикация')
})

test('После правки Go обновляется автоматическая карта и сохраняется ручная версия', async (t) => {
  const lines = [
    'package main',
    'func process(data []byte) {',
    '    json.Unmarshal(data, &task)',
    '}',
  ]
  const root = await sampleProject(t, { 'service.go': lines })
  const store = await sampleProject(t, {})
  const previous = process.env.STUDIO_PROJECTS
  process.env.STUDIO_PROJECTS = store
  const { openProject, byId, refresh } = await import('../src/server/projects.mjs?go')
  if (previous === undefined) delete process.env.STUDIO_PROJECTS
  else process.env.STUDIO_PROJECTS = previous

  const { id } = await openProject(root)
  const project = await byId(id)
  const current = async () => JSON.parse(await readFile(project.file, 'utf8'))
  const changed = lines.toSpliced(3, 0, '    db.Exec("INSERT INTO jobs VALUES (?)", task)')
  await writeFile(join(root, 'service.go'), changed.join('\n'))
  await refresh(project, true)
  assert.ok((await current()).nodes.some((node) => node.kind === 'database'))

  const manual = { ...(await current()), title: 'Пользовательское название' }
  await writeFile(project.file, pretty(manual))
  await writeFile(join(root, 'service.go'), lines.join('\n'))
  const index = await refresh(project, true)
  assert.deepEqual(await current(), manual)
  assert.equal(index.sourceModel.edges.length, 0)
})

test('Два обработчика одного пути не создают случайную связь с клиентом', async (t) => {
  const root = await sampleProject(t, {
    'client.js': [
      "fetch('/tasks')",
      "fetch('https://api.example.test/users?filter=hidden')",
    ],
    'api.js': ["app.get('/tasks', list)"],
    'server.js': ["app.get('/tasks', second)"],
  })
  const { model } = await scan(root)
  assert.equal(model.edges.length, 1)
  assert.ok(model.nodes.some((node) => node.name === 'api.example.test'))
  assert.ok(!JSON.stringify(model).includes('hidden'))
})

test('Обработка продолжается в подписчике только для совпадающего имени очереди', async (t) => {
  const root = await sampleProject(t, {
    'server.js': [
      'function dispatch(body) {',
      "  channel.sendToQueue('tasks', body)",
      '}',
    ],
    'worker.js': [
      "import amqp from 'amqplib'",
      'function handle(message) {',
      '  return JSON.parse(message.content)',
      '}',
      "channel.consume('tasks', handle)",
      "channel.consume('audit', anotherHandler)",
    ],
  })
  const { functions } = await scan(root)
  const start = functions.find((fn) => fn.name === 'dispatch')
  const steps = codeSteps(start, functions)
  assert.equal(steps[2].reverse, true)
  assert.equal(steps[2].fn.file, 'worker.js')
  assert.equal(steps.at(-1).label, 'parse()')
})

test('Импорт под другим именем указывает на нужный модуль', async (t) => {
  const root = await sampleProject(t, {
    'index.ts': [
      "import { convert as prepare } from './first'",
      "import { read } from './second'",
      'prepare(read())',
    ],
    'first.ts': ['export function convert(input: string) {', '  return input.trim()', '}'],
    'second.ts': ['export function convert() {}', 'export function read() {}'],
  })
  const { functions } = await scan(root)
  const entry = functions.find((fn) => fn.file === 'index.ts')
  const steps = codeSteps(entry, functions)
  assert.equal(steps.find((step) => step.fn.name === 'convert').fn.file, 'first.ts')
})
