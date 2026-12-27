import assert from 'node:assert/strict'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { layoutStage } from '../src/ui/hierarchy.mjs'
import { inspectCode, inspectPaths, publishFiles } from '../src/server/generation/files.mjs'
import { architectureOf, buildStages } from '../src/server/generation/plan.mjs'
import { codeAction } from '../src/server/generation/session.mjs'
import { readRows } from '../src/server/generation/rows.mjs'
import { inspectFile } from '../src/server/generation/verify.mjs'

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kontur-steps-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const doc = { file: 'plan.md', text: 'Node.js 22' }
  const index = { entries: new Map([[doc.file, doc]]) }
  const project = { root, file: join(root, 'model.json'), index }
  const model = { nodes: [{ id: 'db', kind: 'database' }], edges: [] }
  const controller = new AbortController()
  const phases = []
  const job = {
    signal: controller.signal,
    emit: (event) => phases.push(event.phase),
    current: () => ({ model, version: 'v1' }),
    refresh: async () => {},
  }
  const plan = {
    rationale: 'Фиксируем версию Node.js',
    files: [{ path: 'package.json', reason: 'Настройка окружения', target: '' }],
    verify: 'Проверьте версию Node.js',
  }
  const source = { text: '{"private":true}', explanation: 'Закрытый проект' }
  const verdict = { passed: true, summary: 'Настройки приняты', issues: [] }
  function run(schema, input, signal, settings, delta) {
    if (schema.properties.files) return plan
    if (schema.properties.passed) return verdict
    const lines = [{ code: source.text, why: 'Запрещает публикацию пакета' }]
    const result = { lines, explanation: source.explanation }
    for (const char of JSON.stringify(result)) delta(char)
    return result
  }
  const base = { version: 'v1', step: 'base', file: doc.file, revision: '' }
  const act = (action, data) => codeAction(project, { ...base, action, ...data }, job, run)
  return { root, doc, act, job, phases, source, controller, verdict }
}

test('stage approval is explicit and preserves the reviewed snapshot', async (t) => {
  const { root, act, phases, source } = fixture(t)
  const output = join(root, 'kontur-generated')
  await assert.rejects(act('prepare', { step: 'storage' }), /очередь/)
  const { draft, revision } = await act('prepare')
  assert.deepEqual(phases, ['plan', 'writing', 'line', 'checked', 'verifying'])
  assert.deepEqual(draft.files[0].notes, ['Запрещает публикацию пакета'])
  assert.equal(draft.report.passed, true)
  assert.equal(existsSync(output), false)
  assert.deepEqual((await act('status')).draft, draft)
  await assert.rejects(act('apply'), /Ход работ/)
  const result = await act('apply', { revision, files: [{ path: 'other' }] })
  assert.equal(result.accepted.length, 1)
  assert.equal(result.draft, undefined)
  assert.equal(readFileSync(join(output, 'package.json'), 'utf8'), source.text)
  writeFileSync(join(output, 'package.json'), '{}')
  const snapshot = await act('review')
  assert.equal(snapshot.files[0].text, source.text)
})

test('a stale draft cannot overwrite newer requirements or architecture', async (t) => {
  const { act, doc, job, root } = fixture(t)
  const { revision } = await act('prepare')
  doc.text = 'Node.js 24'
  await assert.rejects(act('apply', { revision }), /Требования изменились/)
  doc.text = 'Node.js 22'
  job.current = () => ({ version: 'v2', model: { nodes: [], edges: [] } })
  await assert.rejects(act('apply', { revision, version: 'v2' }), /Проект изменился/)
  assert.equal(existsSync(join(root, 'kontur-generated')), false)
  assert.equal((await act('discard', { revision })).draft, undefined)
})

test('abort during writing leaves no partial draft', async (t) => {
  const { act, job, controller } = fixture(t)
  job.emit = ({ phase }) => phase === 'writing' && controller.abort()
  await assert.rejects(act('prepare'), { name: 'AbortError' })
  assert.equal((await act('status')).draft, undefined)
})

test('publication rolls back on conflict and refuses symlink parents', (t) => {
  const { root } = fixture(t)
  const output = join(root, 'kontur-generated')
  const files = (...paths) => paths.map((path) => ({ path, text: 'initial' }))
  const publish = (...paths) =>
    publishFiles(root, { id: 'storage', files: files(...paths) }, () => {})
  publish('existing.ts')
  assert.throws(() => publish('first.ts', 'existing.ts'), /уже существует/)
  assert.equal(existsSync(join(output, 'first.ts')), false)
  assert.equal(readFileSync(join(output, 'existing.ts'), 'utf8'), 'initial')
  symlinkSync(root, join(output, 'outside'), 'dir')
  assert.throws(() => publish('outside/file.ts'), /без ссылок/)
})

test('foundation rejects application code, unsafe paths and earlier files', () => {
  for (const path of ['main.ts', '../package.json', '/etc/test.json', '.git/config', '.env']) {
    assert.throws(() => inspectPaths('base', [{ path }]))
  }
  inspectPaths('base', [{ path: 'web/tsconfig.base.json' }, { path: '.env.example' }])
  assert.throws(() => inspectPaths('storage', [{ path: 'DB.yml' }], ['db.yml']))
  assert.throws(() => inspectCode('invalid.ts', 'const = 1'))
})

test('canvas keeps matching C3 component names scoped to their C2 system', () => {
  const ids = ['web', 'mobile']
  const nodes = ids.map((id) => ({ id, name: id, kind: 'service' }))
  const edges = [{ source: '@plan:web', target: '@plan:mobile', label: 'Sync' }]
  const parts = [{ id: 'sync', name: 'Sync', kind: 'component' }]
  const people = [{ id: 'owner', kind: 'person', name: 'Владелец' }]
  const incoming = [{ source: '@plan:owner', target: '@plan:sync', label: 'Обновляет' }]
  const plans = [
    { scope: '@canvas:@context', nodes: people, edges },
    { scope: '@canvas:', nodes, edges },
    ...ids.map((id) => ({
      scope: '@canvas:@components:@plan:' + id,
      nodes: parts,
      edges: incoming,
    })),
  ]
  const model = { nodes: [{ id: 'old' }], edges: [], plans }
  const stages = buildStages(architectureOf(model))
  assert.deepEqual(
    stages.map((step) => step.id),
    [
      'base',
      'contracts',
      'app/@plan:web',
      'app/@plan:mobile',
      'part/@plan:web/@plan:sync',
      'part/@plan:mobile/@plan:sync',
      'flows',
    ],
  )
  assert.equal(stages[1].scope.routes[0].to, 'mobile')
  assert.equal(stages[4].scope.routes[0].from, 'Владелец')
})

test('saved components keep incoming routes without a separate canvas layer', () => {
  const nodes = [{ id: 'api', name: 'API', kind: 'service' }]
  const links = [{ to: 'store', label: 'Save' }]
  const components = [
    { id: 'form', name: 'Form', unit: 'api', links },
    { id: 'store', name: 'Store', unit: 'api', links: [] },
  ]
  const stages = buildStages(architectureOf({ nodes, edges: [], c4: { components } }))
  const store = stages.find((stage) => stage.id === 'part/api/store')
  assert.deepEqual(store.scope.routes, [
    { source: 'form', target: 'store', from: 'Form', to: 'Store', label: 'Save' },
  ])
  assert.deepEqual(
    store.scope.diagram.map((node) => node.id),
    ['form', 'store'],
  )
})

test('failed review blocks even an explicit apply with a forged report', async (t) => {
  const { root, act, verdict } = fixture(t)
  verdict.issues.push('Не зафиксирована версия Node.js')
  const { draft, revision } = await act('prepare')
  assert.equal(draft.report.passed, false)
  await assert.rejects(act('apply', { revision, report: { passed: true } }), /проверк/)
  assert.equal(existsSync(join(root, 'kontur-generated')), false)
})

test('retries a missing verdict without writing or regenerating the draft', async (t) => {
  const { root, act, verdict, source, phases } = fixture(t)
  delete verdict.summary
  const { draft, revision } = await act('prepare')
  assert.equal(draft.report.retryable, true)
  await assert.rejects(act('apply', { revision }), /проверк/)
  assert.equal(existsSync(join(root, 'kontur-generated')), false)

  verdict.summary = 'Сверка завершена'
  source.text = 'Код не должен измениться'
  const result = await act('verify', { revision })
  assert.equal(result.draft.report.passed, true)
  assert.deepEqual(result.draft.files, draft.files)
  assert.equal(phases.filter((phase) => phase === 'writing').length, 1)
  assert.equal(phases.filter((phase) => phase === 'verifying').length, 2)
})

test('line chunks preserve quoted braces, blank lines and indentation', () => {
  const lines = [
    { code: '  return { msg: "}" }', why: 'Строка "}"' },
    { code: '', why: 'Отступ' },
  ]
  const actual = []
  const receive = readRows((row) => actual.push(row))
  for (const char of JSON.stringify({ lines, explanation: '{ }' })) receive(char)
  assert.deepEqual(actual, lines)
})

test('stage layout retains every dependency in a dense graph', () => {
  const nodes = Array.from({ length: 10 }, (_, index) => ({
    id: String(index),
    name: 'Компонент ' + index,
  }))
  const links = nodes.slice(1).map((node) => ({
    from: nodes[0].id,
    to: node.id,
    action: 'Читает',
  }))
  const model = layoutStage(nodes, links)
  assert.equal(model.nodes.length, nodes.length)
  assert.equal(model.edges.length, links.length)
  const positions = model.nodes.map((node) => [node.x, node.y].join(','))
  assert.equal(new Set(positions).size, nodes.length)
})

test('static checks cover Dart, Go and infrastructure YAML', async () => {
  const files = [
    { path: 'main.dart', text: 'void main() {}' },
    { path: 'main.go', text: 'package main\nfunc main() {}\n' },
    { path: 'pubspec.yaml', text: 'name: client\n' },
  ]
  for (const file of files) {
    const result = await inspectFile(file)
    assert.equal(result.check, 'Синтаксис проверен', result.problem)
  }
  const invalid = await inspectFile({ path: 'wrong.go', text: 'func main( {' })
  assert.ok(invalid.problem)
})
