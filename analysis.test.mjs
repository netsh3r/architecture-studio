import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { analysisContext, attachSources, mergeAnalysis, projectAnalysis } from './analysis.mjs'
import { edgeKey, operationEvidence } from './graph.mjs'
import { validate } from './model.mjs'
import { scan } from './repository.mjs'

test('Индекс, окружение, выбор файлов и ссылки на строки проверяются до применения', async (t) => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'kontur-analysis-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const files = {
    'architecture.md': 'password = hidden\nКлиент читает список задач.',
    Dockerfile: 'FROM node\nEXPOSE 3000',
    'compose.yaml':
      'services:\n  api:\n    depends_on:\n      - storage\n    environment:\n      - LOCAL',
    'nginx.conf': 'location /tasks { proxy_pass http://app; }',
    'schema.sql': 'CREATE TABLE tasks (id int primary key);',
    'web.js': "function load() {\n  return fetch('/tasks')\n}",
    'server.js': "app.get('/tasks', list)\nfunction list() {\n  return []\n}",
  }
  for (const [file, text] of Object.entries(files)) await writeFile(join(root, file), text)
  const index = await scan(root)
  const report = projectAnalysis(index)
  assert.equal(report.tables, 1)
  const compose = report.samples.find((sample) => sample.file === 'compose.yaml')
  assert.deepEqual(compose.lines[3], [4, '- storage'])
  assert.doesNotMatch(JSON.stringify(compose), /LOCAL/)
  assert.equal(new Set(report.samples.map((item) => item.kind)).size, 4)
  const http = report.links.find((edge) => edge.label === 'HTTP')
  assert.deepEqual(http.location, { file: 'web.js', line: 2 })
  const selection = { version: index.version, files: ['architecture.md'] }
  const context = analysisContext(index, selection)
  assert.doesNotMatch(JSON.stringify(context), /hidden|web\.js|nginx|Dockerfile/)
  assert.throws(() => analysisContext(index, { ...selection, version: 'old' }), /изменился/)
  const node = index.model.nodes[0].id
  const ref = { node, file: 'architecture.md', line: 2 }
  attachSources(index.model, [ref], context.samples)
  const saved = validate(index.model)
  assert.deepEqual(saved.nodes[0].sources, [{ file: ref.file, line: 2 }])
  const invalid = { ...ref, line: 1 }
  assert.throws(() => attachSources(index.model, [invalid], context.samples), /строку/)
})

test('Направление и операция важны при проверке связи', () => {
  const op = { line: 5, to: 'queue', label: 'Получение', reverse: true }
  const map = operationEvidence([{ file: 'job.js', unit: 'worker', operations: [op] }])
  const edge = { source: 'queue', target: 'worker', label: 'Получение' }
  assert.equal(map.get(edgeKey(edge)).line, 5)
  assert.equal(map.has(edgeKey({ ...edge, label: 'Вызов' })), false)
  assert.equal(map.has(edgeKey({ ...edge, source: 'worker', target: 'queue' })), false)
})

test('Повторный анализ дополняет блоки и сохраняет ручные изменения', () => {
  const nodes = [{ id: 'api', name: 'API' }, { id: 'client' }]
  const edge = { source: 'client', target: 'api', label: 'HTTP' }
  const base = { nodes, edges: [edge] }
  const current = structuredClone(base)
  current.nodes[0].name = 'Мой сервер'
  current.edges = []
  current.nodes.push({ id: 'store' })
  const draft = structuredClone(base)
  draft.nodes[0].description = 'Список задач'
  draft.nodes.push({ id: 'store', sources: [{ file: 'README.md', line: 4 }] })
  const result = mergeAnalysis(current, draft, base)
  assert.equal(result.nodes[0].name, 'Мой сервер')
  assert.equal(result.nodes[0].description, 'Список задач')
  assert.equal(result.nodes[2].sources[0].line, 4)
  assert.deepEqual(result.edges, [])
})
