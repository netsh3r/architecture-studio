import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  analysisContext,
  analysisModel,
  attachSources,
  mergeAnalysis,
  projectAnalysis,
  verifyScenarioSources,
} from '../src/server/analysis.mjs'
import { differences, edgeKey, operationEvidence } from '../src/shared/graph.mjs'
import { retainScenarios, validate } from '../src/shared/model.mjs'
import { reconcile } from '../src/shared/reconcile.mjs'
import { attachHttpFailures } from '../src/server/analysis-http.mjs'
import { scan } from '../src/server/repository.mjs'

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
    'server.js': [
      "app.get('/tasks', list)",
      '',
      '',
      '',
      '',
      'function list(request, response) {',
      "  if (!request.ready) return response.status(503).send('Storage unavailable')",
      '  return response.status(200).json([])',
      '}',
    ].join('\n'),
    'main.py': [
      'def main():',
      '    if not sys.argv[1:]:',
      "        print('Введите имя файла')",
      '        return 2',
      '    return 0',
      '',
      '',
      '',
      '',
      "if __name__ == '__main__':",
      '    sys.exit(main())',
    ].join('\n'),
    'consumer.js': [
      "import { connect } from 'amqplib'",
      'function receive(message) {',
      '  if (message) channel.ack(message)',
      '  else channel.nack(message)',
      '}',
      "channel.consume('tasks', receive)",
    ].join('\n'),
  }
  for (const [file, text] of Object.entries(files)) await writeFile(join(root, file), text)
  const index = await scan(root)
  const report = projectAnalysis(index)
  assert.equal(report.tables, 1)
  const compose = report.samples.find((sample) => sample.file === 'compose.yaml')
  assert.deepEqual(compose.lines[3], [4, '- storage'])
  assert.doesNotMatch(JSON.stringify(compose), /LOCAL/)
  assert.equal(new Set(report.samples.map((item) => item.kind)).size, 4)
  const sqlSamples = report.samples.filter((item) => item.file === 'schema.sql')
  assert.deepEqual(sqlSamples.map((sample) => sample.kind), ['database'])
  const http = report.links.find((edge) => edge.label === 'HTTP')
  assert.deepEqual(http.location, { file: 'web.js', line: 2 })
  const endpoint = report.samples.find((sample) => sample.file === 'server.js')
  assert.ok(endpoint.lines.some(([line]) => line === 1))
  assert.ok(endpoint.lines.some(([, text]) => text.includes('503')))
  assert.ok(endpoint.lines.some(([, text]) => text.includes('200')))
  const command = report.samples.find((sample) => sample.file === 'main.py')
  assert.ok(command.lines.some(([, text]) => text === 'sys.exit(main())'))
  assert.ok(command.lines.some(([, text]) => text.includes('Введите имя файла')))
  assert.ok(command.lines.some(([, text]) => text === 'if not sys.argv[1:]:'))
  const worker = report.samples.find((sample) => sample.file === 'consumer.js')
  assert.ok(worker.lines.some(([, text]) => text.includes("channel.consume('tasks'")))
  assert.ok(worker.lines.some(([, text]) => text.includes('channel.ack(message)')))
  assert.ok(worker.lines.some(([, text]) => text.includes('channel.nack(message)')))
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

test('Параметр отмены C# не скрывает вызов и не открывает строки с токенами', async (t) => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'kontur-csharp-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = [
    'class AccountsController {',
    '    public async Task<int> GetAccountsAsync(CancellationToken cancellationToken)',
    '    {',
    '        var list = await service.List(userId, cancellationToken);',
    '        var other = await service.List(accessToken, cancellationToken);',
    '        var literal = await service.List("example", cancellationToken);',
    '        return list.Count;',
    '    }',
    '}',
  ].join('\n')
  await writeFile(join(root, 'AccountsController.cs'), source)
  const report = projectAnalysis(await scan(root), 'AccountsController.GetAccountsAsync')
  const visible = JSON.stringify(report.samples)
  assert.match(visible, /List\(userId, cancellationToken\)/)
  assert.doesNotMatch(visible, /accessToken|example/)
})

test('Направление и операция важны при проверке связи', () => {
  const op = { line: 5, to: 'queue', label: 'Получение', reverse: true }
  const map = operationEvidence([{ file: 'job.js', unit: 'worker', operations: [op] }])
  const edge = { source: 'queue', target: 'worker', label: 'Получение' }
  assert.equal(map.get(edgeKey(edge)).line, 5)
  assert.equal(map.has(edgeKey({ ...edge, label: 'Вызов' })), false)
  assert.equal(map.has(edgeKey({ ...edge, source: 'worker', target: 'queue' })), false)
})

test('Целевой отчёт показывает позднюю ветку сохранения и воспроизводит выборку', async (t) => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'kontur-focus-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const server = [
    'export function setup() { return true }',
    ...Array(24).fill(''),
    'export function handler(req, response) {',
    "  if (req.url !== '/save') return response.status(404).send('Unknown')",
    "  if (req.version !== 'current') return response.status(409).send('Conflict')",
    "  return response.status(200).send('Saved')",
    '}',
  ].join('\n')
  await writeFile(join(root, 'server.js'), server)
  await writeFile(
    join(root, 'client.js'),
    "export const save = () => fetch('/save', { method: 'POST' })",
  )
  const index = await scan(root)
  const focus = 'Покажи сохранение через POST /save и ошибку конфликта 409.'
  const report = projectAnalysis(index, focus)
  const sample = report.samples.find(({ file, kind }) => file === 'server.js' && kind === 'code')
  assert.ok(sample.lines.some(([, text]) => text.includes('409')))
  const selection = { version: report.version, focus: report.focus, files: ['server.js'] }
  assert.deepEqual(analysisContext(index, selection).samples, [sample])
})

test('Одинаковые HTTP-статусы привязаны к разным запросам и реакциям клиента', async (t) => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'kontur-http-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const server = [
    'function handle(req) {',
    "  if (req.method !== 'POST') return send({ error: 'Method' }, 405)",
    "  if (req.url === '/write') {",
    "    if (version !== incoming) return send({ error: 'Версия устарела' }, 409)",
    '    return send({ ok: true })',
    '  }',
    "  if (req.url !== '/review' || busy) return send({ error: 'Обработчик занят' }, 409)",
    "  if (req.url !== '/ignored') return send({ error: 'Другой путь' }, 409)",
    '}',
  ].join('\n')
  await writeFile(join(root, 'server.js'), server)
  const client = [
    "function request(path, body) { return fetch(path, { method: body ? 'POST' : 'GET' }) }",
    "async function review() { try { await request('/review', {}) } catch (e) { warn(e.message) } }",
    'async function flush() {',
    '  let retried = false',
    '  while (dirty) {',
    "    try { await request('/write', { version }); break } catch (error) {",
    '      if (error.status !== 409 || retried) throw error',
    '      retried = true',
    "      const latest = await request('/state')",
    '      model = reconcile(model, latest)',
    '    }',
    '  }',
    '}',
  ].join('\n')
  await writeFile(join(root, 'client.js'), client)
  const index = await scan(root)
  const focus = 'Покажи HTTP 409 при /review и /write.'
  const report = projectAnalysis(index, focus)
  const selection = { version: report.version, focus, files: ['server.js', 'client.js'] }
  const { httpFailures } = analysisContext(index, selection)
  const [{ exceptions }] = attachHttpFailures(
    [
      {
        steps: [
          { action: 'POST /review.', evidence: { file: 'client.js', line: 2 } },
          { action: 'POST /write.', evidence: { file: 'client.js', line: 6 } },
        ],
        exceptions: [
          { condition: '409 — запись при занятости', result: 'Другой исход', evidence: null },
        ],
      },
    ],
    httpFailures,
  )
  assert.equal(httpFailures.length, 2)
  assert.match(exceptions[0].condition, /POST \/review · HTTP 409 · busy/)
  assert.match(exceptions[0].result, /Обработчик занят.*warn/)
  assert.match(exceptions[1].condition, /POST \/write · HTTP 409 · version !== incoming/)
  assert.match(exceptions[1].result, /Версия устарела.*GET \/state.*повторяет запрос один раз/)
  const withoutCode = projectAnalysis(index, 'Покажи отказы при анализе и сохранении.')
  assert.deepEqual(
    withoutCode.httpFailures.map(({ status }) => status),
    [409, 409],
  )
  const approved = analysisContext(index, { ...selection, files: ['server.js'] })
  assert.ok(approved.httpFailures.every(({ clients }) => clients.length === 0))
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

test('Обзор большого проекта отдаёт приоритет выбранным контейнерам', () => {
  const nodes = Array.from({ length: 270 }, (_, index) => ({ id: 'unit' + index }))
  const samples = [{ unit: 'unit269' }]
  const focus = analysisModel(
    { title: 'Монорепозиторий', nodes, edges: [] },
    { samples, links: [] },
  )
  assert.equal(focus.nodes.length, 64)
  assert.equal(focus.nodes[0].id, 'unit269')
  assert.equal(nodes.length, 270)
})

test('Путь проверяется по текущей карте и отправленным строкам', async () => {
  const base = JSON.parse(await readFile(new URL('../architecture.json', import.meta.url), 'utf8'))
  const draft = structuredClone(base)
  const [route] = draft.scenarios
  const selected = route.steps[0].evidence
  route.outcome.evidence = { file: 'missing.js', line: 17 }
  verifyScenarioSources([route], [{ file: selected.file, lines: [[selected.line, 'Ввод заказа']] }])
  assert.deepEqual(route.steps[0].evidence, selected)
  assert.equal(route.outcome.evidence, null)

  const disconnected = structuredClone(route)
  disconnected.steps[1].source = 'notify'
  assert.throws(() => validate({ ...base, scenarios: [disconnected] }), /участников сценария/)

  const concurrent = { ...base, title: 'Заказы' }
  const saved = reconcile(base, draft, concurrent)
  assert.equal(saved.title, 'Заказы')
  assert.equal(saved.scenarios[0].outcome.evidence, null)
  assert.ok(differences(base, saved).includes('Изменён сценарий · Оформление заказа'))

  const nodes = saved.nodes.filter(({ id }) => id !== 'notify')
  const reduced = retainScenarios({ ...saved, nodes })
  assert.deepEqual(
    reduced.scenarios.map(({ id }) => id),
    ['place-order'],
  )
})
