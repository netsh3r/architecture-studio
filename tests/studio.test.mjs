import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chain, differences, arrange } from '../src/shared/graph.mjs'
import { scaffold } from '../src/shared/scaffold.mjs'
import { validate } from '../src/shared/model.mjs'
const original = { title: 'Пример', nodes: [], edges: [] }
const m = chain(original, 'Сайт → API → База\nAPI -> Redis')

test('Цепочки объединяются по имени и не меняют исходную схему', () => {
  assert.equal(original.nodes.length, 0)
  assert.equal(m.nodes.length, 4)
  assert.equal(chain(m, 'Сайт → API').edges.length, 3)
  assert.equal(differences(original, m).length, 7)
})
test('Защита ключей, связей и путей', () => {
  assert.throws(() => validate({ ...m, nodes: [...m.nodes, m.nodes[0]] }))
  assert.throws(() => validate({ ...m, nodes: m.nodes.slice(1) }))
  assert.throws(() => scaffold({ ...original, nodes: [{ ...m.nodes[0], id: '../bad' }] }))
  assert.throws(() => chain(m, 'API → '))
  assert.deepEqual(arrange(original), original)
})
test('Каркас проходит ветвления и циклы ровно один раз', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'kontur-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const graph = chain(m, 'База → Сайт')
  await mkdir(join(dir, 'components'))
  for (const [name, text] of Object.entries(scaffold(graph))) await writeFile(join(dir, name), text)
  const { run } = await import(pathToFileURL(join(dir, 'flow.mjs')))
  const steps = await run(graph.nodes[0].id, { order: 1 })
  assert.equal(steps.length, 4)
  assert.equal(new Set(steps.map((s) => s.id)).size, 4)
  assert.ok(steps.every((s) => s.message.order === 1))
})
