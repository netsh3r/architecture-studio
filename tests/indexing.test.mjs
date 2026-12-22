import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scan } from '../src/server/repository.mjs'
import { classView, methodView, symbolCatalog } from '../src/diagram/classes.mjs'
import { components, indexedModel } from '../src/diagram/c4.mjs'

async function project(t) {
  const directory = await mkdtemp(join(tmpdir(), 'kontur-index-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return realpath(directory)
}

test('Большой проект сохраняет последний метод, его тело и все вызовы', async (t) => {
  const root = await project(t)
  const data = 'a'.repeat(16 * 1024 * 1024 + 1)
  await writeFile(join(root, 'a.md'), data)
  for (let batch = 0; batch < 51; batch++) {
    const files = Array.from({ length: 50 }, (_, index) => {
      return writeFile(join(root, batch + '-' + index + '.md'), '# Контракт')
    })
    await Promise.all(files)
  }
  const lines = ['class Worker {']
  for (let i = 0; i <= 8000; i++) {
    lines.push('  step' + i + '() {}')
  }
  lines.push('  run() {', ...Array(401).fill('    this.step0()'))
  lines.push('    this.step8000()')
  lines.push('  }', '}')
  await writeFile(join(root, 'z.js'), lines.join('\n'))
  const index = await scan(root)
  assert.deepEqual(index.errors, [])
  assert.equal(index.files.length, 2552)
  assert.equal(index.entries.get('a.md').text.length, data.length)
  assert.equal(index.functions.length, 8002)
  const last = index.functions.at(-1)
  assert.match(last.source, /this\.step8000\(\)/)
  assert.equal(last.operations.length, 402)
  assert.equal(last.calls.at(-1), index.functions.at(-2).id)
  assert.equal(await scan(root, index), index)
})

test('Поиск C4 различает одноимённые методы и учитывает изменения без перезаписи схемы', async (t) => {
  const root = await project(t)
  await writeFile(join(root, 'Service.cs'), 'class Service(Client api) { void Run() => api.Send(); }')
  await writeFile(join(root, 'Client.cs'), 'class Client { public void Send() {} }')
  await writeFile(join(root, 'Other.cs'), 'class Empty {} class Other { public void Send() {} }')
  const index = await scan(root)
  const saved = { title: 'Вручную', nodes: [], edges: [] }
  const view = indexedModel(saved, index.sourceModel)
  assert.deepEqual(saved.nodes, [])
  const catalog = symbolCatalog(index.functions)
  assert.equal(catalog.types, 4)
  const hit = catalog.items.find((item) => item.name === 'Service.Run()')
  const part = components(hit.fn.unit, index.functions).find((p) => p.members.includes(hit.fn))
  const classes = classView(part, index.functions, view)
  const service = classes.nodes.find((node) => node.id === hit.group)
  const methods = methodView(service, part, index.functions)
  assert.deepEqual(
    methods.nodes.map((node) => node.fn.typeName),
    ['Service', 'Client'],
  )
  await writeFile(join(root, 'Client.cs'), 'class Client {}')
  const next = await scan(root, index)
  assert.deepEqual(next.functions.find((fn) => fn.name === 'Run').calls, [])
})

test('Dart, Vue, Bash и Rust сохраняют типы, номера строк и связи', async (t) => {
  const root = await project(t)
  const dart = [
    'class Store { void load() {} }',
    'class View {',
    '  final Store data;',
    '  View(this.data);',
    '  void build() { data.load(); }',
    '}',
    'extension Money on int { int sum() => this; }',
  ].join('\n')
  await writeFile(join(root, 'view.dart'), dart)
  await writeFile(join(root, 'App.vue'), '<script setup lang="ts">\nfunction show() {}\n</script>')
  await writeFile(join(root, 'dev.sh'), 'start() { echo "$HOME"; }\nstart\n')
  await writeFile(join(root, 'state.rs'), 'enum State { Done } impl State { fn done(&self) {} }')
  const index = await scan(root)
  assert.deepEqual(index.errors, [])
  const catalog = symbolCatalog(index.functions)
  const find = (name) => catalog.items.find((item) => item.name === name)
  assert.deepEqual(find('View.build()').fn.calls, [find('Store.load()').id])
  assert.ok(find('View.View()'))
  assert.ok(find('Money.sum()'))
  assert.equal(find('show()').line, 2)
  assert.ok(find('start()'))
  assert.ok(find('State.done()'))
  assert.equal(catalog.types, 4)
})
