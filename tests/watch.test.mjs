import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scan } from '../src/server/repository.mjs'
import {
  configureWatch,
  hasSkips,
  schedule,
  sourceChanged,
  tick,
  watchStatus,
} from '../src/server/watch.mjs'

const start = { action: 'start', choice: '@integration', interval: 30 }

test('Пропуски распознаются отдельно от успешного завершения процесса', () => {
  assert.ok(hasSkips('Passed: 0, Skipped: 4, Total: 4'))
  assert.equal(hasSkips('# tests 3\n# skipped 0'), false)
  assert.ok(hasSkips('running 0 tests'))
  assert.equal(hasSkips('running 2 tests\nrunning 0 tests'), false)
})

test('После ошибки фоновая запись показывает шаг, а после исправления снимает ошибку', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'kontur-watch-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const file = join(root, 'checkout.integration.test.mjs')
  const service = join(root, 'price.mjs')
  await writeFile(service, 'export function price() {\n  return 19\n}\n')
  await writeFile(
    file,
    [
      "import test from 'node:test'",
      "import assert from 'node:assert/strict'",
      "import { price } from './price.mjs'",
      "test('Цена', () => {",
      '  assert.equal(price(), 20)',
      '})',
    ].join('\n'),
  )
  const project = { root, index: await scan(root), runs: [] }
  configureWatch(project, start)
  await tick(project)
  assert.equal(watchStatus(project).status, 'failed')
  assert.ok(watchStatus(project).point)
  assert.equal(project.runs[0].origin, 'watch')

  await writeFile(service, 'export function price() {\n  return 20\n}\n')
  const next = await scan(root, project.index)
  assert.ok(sourceChanged(project.index, next))
  project.index = next
  schedule(project, 'Генерация кода')
  await tick(project)
  assert.equal(watchStatus(project).status, 'passed')
  assert.equal(watchStatus(project).point, undefined)
})

test('Очередь объединяет правки и не перекрывает текущий прогон после генерации', async () => {
  const suite = { engine: 'node', level: 'Интеграционный', file: 'api.test.mjs' }
  const index = { files: [], suites: [suite] }
  const project = { index, runs: [] }
  configureWatch(project, start)
  const gate = Promise.withResolvers()
  const first = tick(project, () => gate.promise)
  const at = project.watch.started
  schedule(project, 'Правки', at + 100)
  schedule(project, 'Правки', at + 500)
  assert.equal(watchStatus(project).due, at + 3500)
  for (let delay = 1000; delay < 30000; delay += 1000) schedule(project, 'Правки', at + delay)
  assert.equal(watchStatus(project).due, at + 30000)
  schedule(project, 'Генерация кода')
  assert.equal(tick(project), undefined)
  gate.resolve({ status: 'passed' })
  await first
  assert.equal(watchStatus(project).status, 'pending')
  await tick(project, async () => ({ status: 'passed' }))
  assert.equal(watchStatus(project).status, 'passed')
  assert.equal(tick(project), undefined)
  configureWatch(project, { action: 'stop' })
  schedule(project)
  assert.equal(watchStatus(project), null)
})

test('Режим без устройства исключает E2E, ручную отладку и неизвестные команды', () => {
  const suites = [
    { file: 'device.dart', engine: 'flutter', level: 'E2E' },
    { file: 'manual.go', engine: 'debug' },
  ]
  const project = { index: { files: [], suites } }
  for (const choice of ['@all', 'device.dart', 'manual.go', 'npm test']) {
    assert.throws(() => configureWatch(project, { ...start, choice }), /Нет подходящих/)
  }
})
