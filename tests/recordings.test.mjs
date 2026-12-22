import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { scan } from '../src/server/repository.mjs'
import { overview, readFrames, record, testManifest } from '../src/server/recordings.mjs'
import { observedGraph } from '../src/diagram/observed.mjs'
import { projectApi } from '../src/server/projects.mjs'
import { debugPlan } from '../src/server/suites.mjs'
import { ownsStop } from '../bridge/extension/automatic.js'
import { traceProcess } from '../bridge/extension/processes.js'

const root = fileURLToPath(new URL('..', import.meta.url)).slice(0, -1)
const file = 'tests/notification.test.mjs'

async function capture(files) {
  const frames = []
  const preload = new URL('../bridge/extension/prepare.mjs', import.meta.url)
  const child = fork(file, [], {
    cwd: root,
    execArgv: ['--import', preload.href],
    timeout: 15000,
    silent: true,
  })
  child.stdout.resume()
  child.stderr.pipe(process.stderr)
  child.on('message', (message) => {
    if (message === 'files') child.send(files)
    else frames.push(message)
  })
  const [code] = await once(child, 'close')
  assert.equal(code, 0)
  return frames
}

test('Реальный запуск связывает динамический обработчик и сохраняет изменение суммы', async () => {
  const index = await scan(root)
  const manifest = testManifest(index)
  assert.ok(manifest.tests.includes(file))
  const frames = await capture(manifest.files)
  const project = { index }
  const id = 'node-run'
  record(project, { id, version: index.version, start: file, kind: 'test', frames, status: 'passed' })
  const steps = readFrames(project, { id, offset: 0 }).frames
  const discount = steps.find((step) => step.values['event.total'] === 1050)
  assert.equal(steps[discount.previous].values['event.total'], 1200)
  const { observed } = overview(project)
  const graph = observedGraph(index.model, index.functions, observed)
  const edge = graph.model.edges.find((item) => item.proof?.from.file === file)
  assert.equal(edge.proof.from.line, 11)
  assert.equal(edge.proof.to.file, 'scenario/notify.mjs')
  assert.ok(!index.model.edges.some((item) => item.proof))
})

test('Соседние остановки без стека не создают связь и не смешивают потоки', () => {
  const files = [
    { file, unit: 'tests' },
    { file: 'service.js', unit: 'api' },
  ]
  const project = { index: { files, version: 'v2' } }
  const run = { id: 'debug', version: 'v2', start: 'Отладка', kind: 'debug' }
  const first = { file, thread: 1, line: 4, values: { total: 40, accessToken: 'hidden' } }
  const frames = [
    first,
    { ...first, thread: 2 },
    { file: 'service.js', line: 5 },
    { ...first, line: 9, values: { total: 39 } },
  ]
  record(project, { ...run, frames })
  record(project, { ...run, version: 'v1', frames })
  const steps = readFrames(project, { id: run.id, offset: 0 }).frames
  assert.equal(steps.length, 4)
  assert.equal(steps[0].values.accessToken, undefined)
  assert.equal(steps[1].previous, undefined)
  assert.equal(steps[3].previous, 0)
  assert.deepEqual(overview(project).observed, [])
  assert.ok(!JSON.stringify(overview(project)).includes('total'))
})

test('Просмотр шага передаёт только строку записи и уступает живой отладке', async () => {
  const text = 'let count = 0\ncount++'
  const frame = { file, line: 2, values: { count: 0 } }
  const messages = []
  const project = {
    index: { entries: new Map([[file, { text }]]) },
    runs: [{ id: 'one', frames: [frame] }],
    peer: { write: (message) => messages.push(JSON.parse(message)) },
  }
  const position = { id: 'one', index: 0 }
  await projectApi(project, '/reveal', position)
  assert.deepEqual(messages, [{ reveal: { file, line: 2, text: 'count++' } }])
  await projectApi(project, '/reveal', { ...position, index: 1 })
  project.frame = { token: 'paused' }
  await projectApi(project, '/reveal', position)
  assert.equal(messages.length, 1)
})

test('Смешанный проект определяет среду каждого теста по коду и ближайшему пакету', () => {
  const examples = [
    ['test_sum.py', 'Python', 'def test_sum(): pass', 'pytest'],
    ['test_tax.py', 'Python', 'import unittest', 'unittest'],
    ['web/form.test.ts', 'TypeScript', 'test("form", submit)', 'Vitest'],
    ['api/cart.spec.js', 'JavaScript', 'describe("cart", verify)', 'Jest'],
    ['orders_test.go', 'Go', 'package shop', 'go test'],
    ['Payment.cs', 'C#', '[Fact]', 'xUnit'],
    ['Price.java', 'Java', '@Test', 'JUnit'],
    ['lib.rs', 'Rust', '#[test]', 'Cargo test'],
    ['price_spec.rb', 'Ruby', 'RSpec.describe Price', 'RSpec'],
  ]
  const files = examples.map(([file, language]) => ({ file, language, unit: 'tests' }))
  const entries = new Map(examples.map(([file, , text]) => [file, { text }]))
  entries.set('web/package.json', { text: '{"devDependencies":{"vitest":"*"}}' })
  entries.set('api/package.json', { text: '{"devDependencies":{"jest":"*"}}' })
  const { suites, tests } = testManifest({ files, entries })
  const detected = suites.map((item) => item.framework)
  const expected = examples.map((row) => row[3])
  assert.deepEqual(detected, expected)
  assert.equal(suites[3].directory, 'api')
  assert.equal(suites[5].engine, 'debug')
  assert.ok(!tests.includes('orders_test.go'))
})

test('Автоматическая отладка не продолжает исключения, ручные и чужие остановки', () => {
  const location = { line: 12 }
  const points = [{ ...location, id: 8, verified: true }]
  const stop = { reason: 'breakpoint', hitBreakpointIds: [8] }
  assert.ok(ownsStop(stop, location, points))
  assert.ok(!ownsStop({ ...stop, hitBreakpointIds: [9] }, location, points))
  assert.ok(!ownsStop({ reason: 'exception' }, location, points))
  assert.ok(!ownsStop({ reason: 'pause' }, location, points))
})

test('Python записывает настоящий вызов из unittest и изменение суммы', async () => {
  const index = await scan(root)
  const manifest = testManifest(index)
  const suite = manifest.suites.find((item) => item.file === 'bridge/test_trace.py')
  assert.equal(suite.framework, 'unittest')
  const plan = debugPlan(index, suite.file)
  assert.ok(plan.some((item) => item.file === 'bridge/extension/trace.py'))
  const frames = []
  const child = traceProcess(root, suite, manifest.files, (frame) => frames.push(frame))
  child.stdout.resume()
  child.stderr.pipe(process.stderr)
  const [code] = await once(child, 'close')
  assert.equal(code, 0)
  const amounts = frames.map((frame) => frame.values?.['event.total'])
  assert.ok(amounts.includes(1200))
  assert.ok(amounts.includes(1050))
  assert.ok(frames.some((frame) => frame.file !== suite.file && frame.caller?.file === suite.file))
})
